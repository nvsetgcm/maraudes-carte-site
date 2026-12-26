// « 📝 Compte rendu » (administrateurs) : remplit le tableau Google Sheets des fins de maraude, avec les
// questions du formulaire Google. Tout passe par la fonction Supabase « compte-rendu-maraude », qui
// n'ajoute que des lignes neuves et ne change que celles ajoutées ici par le même compte.
// Aucune réponse n'est gardée dans la base : seulement, sur l'appareil, la saisie en cours (24 h).
// Chargé par admin.js avec import() au clic.
import {
  sb, el, vider, toast, messageErreur, jourLisible, dateComplete, CLE_COMPTE_RENDU, DONS, CATEGORIES_BESOIN, ROLES_ACTIFS, nb,
} from './commun.js';
import { jourLocal, heureLocale, lireFormulaire, compteur } from './ui.js';
import { fileAttente } from './hors-ligne.js';
import { choixOnglet, dejaRelie } from './feuille-google.js';

const FONCTION = 'compte-rendu-maraude';
const DUREE_BROUILLON = 24 * 3600e3;
const AUTRE = 'autre';

// Ordre et textes du formulaire Google
const QUESTIONS = [
  { cle: 'date', titre: 'Date', genre: 'date', obligatoire: true },
  { cle: 'heure_fin', titre: 'Heure de fin de maraude', genre: 'time', obligatoire: true },
  { cle: 'suivi', titre: 'Nb de demandes de Suivi', choix: ['0', '1', '2', '3', '4', '5'] },
  { cle: 'chef', titre: 'Chef d\'équipe', genre: 'text', obligatoire: true, max: 100 },
  { cle: 'vehicule', titre: 'Véhicule', choix: ['Expert', 'Partner'], plusieurs: true, autre: true, obligatoire: true, max: 60 },
  { cle: 'absente', titre: 'Personne de la maraude absente', genre: 'text', max: 200 },
  { cle: 'compteur', titre: 'Compteur en fin de maraude', genre: 'text', clavier: 'numeric', obligatoire: true, max: 30 },
  { cle: 'arrondissements', titre: 'Arrondissements visités', genre: 'text', obligatoire: true, max: 200 },
  { cle: 'alimentees', titre: 'Nb de Personnes Alimentées', genre: 'text', clavier: 'numeric', compteur: true, obligatoire: true, max: 30 },
  { cle: 'centre', titre: 'Nb de Personnes Amenées en Centre', choix: ['1', '2'], autre: true, max: 30 },
  { cle: 'fiches', titre: 'Nb Fiches remplies sur le Formulaire SAMU Social', aide: 'Secourisme', choix: ['1', '2'], autre: true, max: 30 },
  { cle: 'commentaires', titre: 'Commentaires', genre: 'long', obligatoire: true, max: 5000 },
  { cle: 'synthese', titre: 'Synthèse et suggestions - Mission', genre: 'long', max: 5000 },
];

/** Appel de la fonction ; renvoie sa réponse, ou lance une erreur au texte lisible. */
async function demander(corps) {
  if (navigator.onLine === false) throw new Error('Pas de réseau : réessayez quand il sera revenu. Votre saisie est gardée.');
  const { data, error } = await sb.functions.invoke(FONCTION, { body: corps });
  if (error) {
    throw new Error('Le robot des comptes rendus ne répond pas. Vérifiez le réseau ; sinon, est-il installé dans Supabase ? '
      + '(guide d\'installation, étape 11)');
  }
  if (data?.erreur) throw new Error(data.erreur);
  return data;
}

// ---------------------------------------------------------------------
// Saisie en cours, gardée sur l'appareil avec le numéro de l'ajout : si la réponse se perd
// (réseau coupé), un second envoi ne crée pas une deuxième ligne.
// ---------------------------------------------------------------------
function lireBrouillon() {
  try {
    const b = JSON.parse(localStorage.getItem(CLE_COMPTE_RENDU) || 'null');
    if (b?.id && Date.now() - b.quand < DUREE_BROUILLON) return b;
  } catch { /* illisible */ }
  effacerBrouillon();
  return null;
}
function garderBrouillon(id, reponses, saisies) {
  try { localStorage.setItem(CLE_COMPTE_RENDU, JSON.stringify({ id, reponses, saisies, quand: Date.now() })); } catch { /* navigation privée */ }
}
function effacerBrouillon() {
  try { localStorage.removeItem(CLE_COMPTE_RENDU); } catch { /* navigation privée */ }
}

/** Date de la soirée : avant midi, c'est celle de la veille. */
function dateDeLaSoiree(d = new Date()) {
  const j = new Date(d);
  if (j.getHours() < 12) j.setDate(j.getDate() - 1);
  return jourLocal(j);
}

// ---------------------------------------------------------------------
// Mes saisies des dernières 24 heures : de quoi préremplir le compte rendu. Lues dans la base (rien
// n'y est ajouté) et dans la file d'attente du téléphone (saisies pas encore envoyées).
// ---------------------------------------------------------------------
const DUREE_SAISIES = 24 * 3600e3;
const NOURRITURE = ['repas', 'boisson'];

/** {suivi, alimentees, chef, arrondissements, rencontres} : une ligne à cocher par signalement, et par personne ou groupe rencontré. */
async function mesSaisies() {
  const depuis = Date.now() - DUREE_SAISIES;
  const { data: { session } } = await sb.auth.getSession();
  const moi = session?.user?.id;
  if (!moi) return null;
  const [rSaisies, rProfil] = await Promise.all([
    sb.from('propositions').select('id, type, statut, point_id, signalement_id, propose_par, propose_le, donnees, points(surnom, nombre, arrondissement)')
      .eq('propose_par', moi).gte('propose_le', new Date(depuis).toISOString()),
    sb.from('profils').select('nom_affiche, role').eq('id', moi).maybeSingle()]);
  if (rSaisies.error) throw rSaisies.error;
  const envoyees = rSaisies.data.filter((p) => p.statut !== 'refusee');
  const locales = fileAttente().filter((p) => (!p.propose_par || p.propose_par === moi) && !envoyees.some((x) => x.id === p.id));
  const toutes = [...envoyees, ...locales].filter((p) => ['nouveau_point', 'passage', 'besoin'].includes(p.type) && p.donnees)
    .map((p) => ({ ...p, quand: new Date(p.donnees.fait_le || p.propose_le || Date.now()) })).sort((a, b) => a.quand - b.quand);
  const parId = new Map(toutes.map((p) => [p.id, p]));
  const cle = (p) => p.point_id || parId.get(p.signalement_id)?.point_id || p.signalement_id || p.id;
  const nom = (p) => p.points?.surnom || p.donnees.surnom || parId.get(p.signalement_id)?.donnees.surnom || 'Sans surnom';
  const nombre = (p) => p.donnees.nombre || p.points?.nombre || parId.get(p.signalement_id)?.donnees.nombre || 1;
  const arrondissement = (p) => {
    const code = p.donnees.arrondissement || p.points?.arrondissement || parId.get(p.signalement_id)?.donnees.arrondissement || '';
    return /^750/.test(code) ? `${Number(code.slice(3))}${code === '75001' ? 'er' : 'e'}` : code;
  };
  const recente = (p) => p.quand.getTime() >= depuis; // une rencontre plus ancienne, notée aujourd'hui : pas cochée d'office
  const quandTexte = (p) => (recente(p) ? heureLocale(p.quand).replace(':', ' h ') : `le ${jourLisible(p.quand)}`);

  const suivi = toutes.filter((p) => (p.donnees.besoins_nouveaux || []).length).map((p) => ({
    id: p.id, nom: nom(p), coche: recente(p), vaut: 1,
    detail: [p.donnees.besoins_nouveaux.map((b) => `${CATEGORIES_BESOIN[b.categorie] || b.categorie}${b.urgent ? ' (urgent)' : ''}`).join(', '),
      quandTexte(p), arrondissement(p), p.donnees.hors_maraude && 'hors maraude'].filter(Boolean).join(' · ') }));

  // une personne vue deux fois ne compte qu'une fois ; un groupe compte pour son nombre
  const personnes = new Map();
  const rencontres = toutes.filter((p) => ['visite', 'apercu'].includes(p.donnees.passage_type));
  for (const p of rencontres) {
    const x = personnes.get(cle(p)) || { id: cle(p), dons: new Set(), vaut: 0, coche: false };
    const repas = p.donnees.passage_type === 'visite' && (p.donnees.dons || []).some((d) => NOURRITURE.includes(d));
    (p.donnees.dons || []).forEach((d) => x.dons.add(d));
    // le nombre à compter : celui des rencontres où un repas a été donné, s'il y en a
    if (repas && !x.repas) x.vaut = 0;
    if (repas || !x.repas) x.vaut = Math.max(x.vaut, nombre(p));
    Object.assign(x, { repas: x.repas || repas, coche: x.coche || (repas && recente(p)), nom: nom(p), quand: quandTexte(p) });
    personnes.set(x.id, x);
  }
  const alimentees = [...personnes.values()].sort((a, b) => Number(b.repas) - Number(a.repas)).map((x) => ({ ...x,
    detail: [[...x.dons].filter((d) => x.repas ? NOURRITURE.includes(d) : true).map((d) => DONS[d] || d).join(', ') || 'Aucun don noté',
      x.quand].join(' · ') }));
  const lieux = [...new Set(toutes.filter(recente).filter((p) => !p.donnees.hors_maraude).map(arrondissement).filter(Boolean))]
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  return { suivi, alimentees, rencontres: personnes.size, arrondissements: lieux.join(', '),
    chef: ROLES_ACTIFS.includes(rProfil.data?.role) ? rProfil.data.nom_affiche || '' : '' };
}

// ---------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------
function champ(q, valeur) {
  const id = `cr-${q.cle}`;
  const titre = [q.titre, q.obligatoire && el('span', { class: 'etoile', 'aria-hidden': 'true', text: ' *' })];
  if (!q.choix) {
    const commun = { id, name: q.cle, required: !!q.obligatoire, maxlength: q.max && String(q.max), autocomplete: 'off' };
    const saisie = q.genre === 'long' ? el('textarea', { ...commun, rows: '3' })
      : el('input', { ...commun, type: q.genre, inputmode: q.clavier });
    saisie.value = valeur || '';
    return el('div', { class: 'question-cr' }, el('label', { for: id }, ...titre), q.compteur ? compteur(saisie, 0, 999, el('small', { class: 'calcul-cr' })) : saisie);
  }
  // choix proposés + « Autre » (texte libre), comme dans le formulaire Google
  const dits = (q.plusieurs ? String(valeur || '').split(/,\s*/) : [String(valeur ?? '')]).filter(Boolean);
  const libres = dits.filter((d) => !q.choix.includes(d));
  const texte = q.autre && el('input', { type: 'text', name: `${q.cle}_autre`, id: `${id}-autre`, maxlength: String(q.max || 30),
    'aria-label': `${q.titre} : autre`, placeholder: 'Précisez', autocomplete: 'off', value: libres.join(', '), hidden: !libres.length });
  // un nombre au-delà des choix proposés (6 demandes de suivi…) a sa propre case
  const enPlus = q.autre ? [] : libres;
  const options = [...[...q.choix, ...enPlus].map((c) => [c, c]), ...(q.autre ? [[AUTRE, 'Autre']] : [])].map(([v, libelle]) => el('label', { class: 'pastille-cr' },
    el('input', { type: q.plusieurs ? 'checkbox' : 'radio', name: q.cle, value: v,
      checked: v === AUTRE ? libres.length > 0 : dits.includes(v) }), libelle));
  const bloc = el('fieldset', { class: 'question-cr', id }, el('legend', {}, ...titre),
    q.aide && el('p', { class: 'aide', text: q.aide }), el('div', { class: 'pastilles-cr' }, options), texte);
  if (!q.plusieurs) { // toucher une seconde fois le choix le retire
    let choisi = bloc.querySelector('input:checked');
    bloc.addEventListener('click', (ev) => {
      if (ev.target.type !== 'radio') return;
      if (choisi === ev.target) {
        ev.target.checked = false;
        choisi = null;
        ev.target.dispatchEvent(new Event('change', { bubbles: true }));
      } else choisi = ev.target;
    });
  }
  if (texte) {
    bloc.addEventListener('change', (ev) => {
      if (ev.target.name !== q.cle) return;
      const ouvert = !!bloc.querySelector(`input[value="${AUTRE}"]:checked`);
      if (ouvert && texte.hidden) { texte.hidden = false; texte.focus(); }
      if (!ouvert) texte.hidden = true;
    });
  }
  return bloc;
}

/** Réponses du formulaire (textes) ; « Autre » est remplacé par ce qui est écrit à côté. */
function lireReponses(form) {
  const v = lireFormulaire(form);
  const r = {};
  for (const q of QUESTIONS) {
    const autre = q.autre ? (v[`${q.cle}_autre`] || '').trim() : '';
    if (q.plusieurs) r[q.cle] = (v[q.cle] || []).map((c) => (c === AUTRE ? autre : c)).filter(Boolean).join(', ');
    else r[q.cle] = v[q.cle] === AUTRE ? autre : (v[q.cle] || '');
  }
  return r;
}

/** Première question à corriger : {q, texte}, ou null. */
function manque(form, reponses) {
  for (const q of QUESTIONS) {
    if (q.autre && form.querySelector(`[name="${q.cle}"][value="${AUTRE}"]:checked`) && !form.elements[`${q.cle}_autre`].value.trim()) {
      return { q, texte: `« ${q.titre} » : précisez « Autre ».` };
    }
    if (q.obligatoire && !reponses[q.cle]) return { q, texte: `Il manque : « ${q.titre} ».` };
  }
  return null;
}

// ---------------------------------------------------------------------
// Écran
// ---------------------------------------------------------------------
/** Écran plein « Compte rendu ». `lienFeuille(id)` : adresse d'une feuille Google ; `ouvrirReglages` : onglet Sauvegarde ; `fermer` : ✕. */
export async function ecranCompteRendu({ lienFeuille, ouvrirReglages, fermer }) {
  const { data, error } = await sb.from('reglages').select('valeur').eq('cle', 'compte_rendu').maybeSingle();
  if (error) throw new Error(messageErreur(error));
  const reglage = data?.valeur || {};
  const pret = !!(reglage.feuille && reglage.onglet);

  const corps = el('div', { class: 'corps-cr' });
  const ecran = el('section', { id: 'ecran-compte-rendu', class: 'ecran-planning', role: 'dialog', 'aria-label': 'Compte rendu de maraude' });
  const vues = [['remplir', 'Remplir'], ['ajouts', 'Mes ajouts']].map(([v, texte]) =>
    el('button', { type: 'button', text: texte, 'data-vue': v, 'aria-pressed': 'false', onclick: () => montrer(v) }));
  const barreVues = el('div', { class: 'vues-cr' }, el('div', { class: 'choix-vue', role: 'group', 'aria-label': 'Page' }, vues));
  const lien = el('a', { class: 'icone', target: '_blank', rel: 'noopener noreferrer', text: '↗',
    'aria-label': 'Ouvrir la feuille Google (nouvel onglet)', title: 'Ouvrir la feuille Google' });
  ecran.append(el('div', { class: 'barre-planning' }, el('h2', { text: '📝 Compte rendu' }), lien,
    el('button', { type: 'button', class: 'icone reglages-cr', text: '⚙', 'aria-label': 'Réglage de la feuille Google (onglet Sauvegarde)', title: 'Réglage de la feuille Google',
      onclick: ouvrirReglages }),
    el('button', { type: 'button', class: 'icone fermer-planning', text: '✕', 'aria-label': 'Fermer', title: 'Fermer',
      onclick: fermer })), barreVues, corps);
  // iPhone : une liste exactement en butée laisserait filer le geste vers la page cachée derrière
  corps.addEventListener('touchstart', () => {
    const reste = corps.scrollHeight - corps.clientHeight;
    if (reste < 3) return;
    if (corps.scrollTop <= 0) corps.scrollTop = 1;
    else if (corps.scrollTop >= reste) corps.scrollTop = reste - 1;
  }, { passive: true });

  let page = 0; // une réponse arrivée après un changement de page est ignorée
  function montrer(vue, option) {
    page += 1;
    barreVues.hidden = !pret;
    lien.hidden = !pret;
    if (pret) lien.href = lienFeuille(reglage.feuille);
    vues.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vue === vue)));
    vider(corps).append(!pret ? pageARelier() : vue === 'ajouts' ? pageAjouts() : pageRemplir(option));
    corps.scrollTop = 0;
  }

  // ---- Remplir (ou modifier un ajout : `ajout`) ----
  function pageRemplir(ajout = null) {
    const brouillon = ajout ? null : lireBrouillon();
    const id = ajout?.id || brouillon?.id || crypto.randomUUID();
    const valeurs = ajout?.reponses || brouillon?.reponses || { date: dateDeLaSoiree() };
    const message = el('p', { class: 'message erreur', role: 'alert', hidden: true });
    const envoyer = el('button', { type: 'submit', text: ajout ? 'Enregistrer la modification' : 'Envoyer' });
    const form = el('form', { class: 'formulaire-cr', novalidate: true },
      ajout ? el('p', { class: 'message info', text: `Vous modifiez la ligne ${ajout.ligne}, ajoutée le ${dateComplete(ajout.le)}.` })
        : brouillon && el('p', { class: 'doux', text: 'Votre saisie en cours a été retrouvée.' }),
      el('p', { class: 'aide', text: 'N\'inclure aucun élément personnel ou confidentiel.' }),
      el('div', { class: 'deux-cr' }, QUESTIONS.slice(0, 2).map((q) => champ(q, valeurs[q.cle]))),
      QUESTIONS.slice(2).map((q) => champ(q, valeurs[q.cle])),
      message,
      el('div', { class: 'rangee-boutons barre-cr' }, envoyer,
        el('button', { type: 'button', class: 'secondaire', text: ajout ? 'Retour' : 'Tout effacer', onclick: () => {
          if (ajout) { montrer('ajouts'); return; }
          if (!confirm('Effacer votre saisie en cours ?\n(La feuille Google n\'est pas touchée.)')) return;
          effacerBrouillon();
          montrer('remplir');
        } })));
    if (!ajout) {
      const memoire = brouillon?.saisies || {}; // ce qui était coché, et ce que cela faisait
      const garder = () => garderBrouillon(id, lireReponses(form), memoire);
      form.addEventListener('input', garder);
      form.addEventListener('change', garder);
      mesSaisies().then((s) => { if (s && form.isConnected) preremplir(form, s, memoire, garder, !!brouillon); })
        .catch(() => { /* sans réseau : le questionnaire se remplit à la main, comme avant */ });
    }
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const reponses = lireReponses(form);
      const m = manque(form, reponses);
      message.hidden = !m;
      if (m) {
        message.textContent = m.texte;
        const zone = form.querySelector(`#cr-${m.q.cle}`);
        zone.scrollIntoView({ block: 'center' });
        (zone.matches('fieldset') ? zone.querySelector('input[type=text]:not([hidden]), input') : zone).focus({ preventScroll: true });
        toast(m.texte, 'erreur');
        return;
      }
      envoyer.disabled = true;
      const texte = envoyer.textContent;
      envoyer.textContent = 'Envoi…';
      const maPage = page;
      try {
        const r = await demander({ action: ajout ? 'modifier' : 'ajouter', id, reponses });
        if (!ajout) effacerBrouillon();
        if (maPage !== page) { toast('Compte rendu enregistré.', 'ok'); return; }
        page += 1;
        vider(corps).append(pageFaite({ id, ligne: r.ligne, le: ajout?.le || new Date().toISOString(), reponses }, !!ajout));
        corps.scrollTop = 0;
      } catch (e) {
        message.textContent = e.message;
        message.hidden = false;
        message.scrollIntoView({ block: 'center' });
      } finally {
        envoyer.disabled = false;
        envoyer.textContent = texte;
      }
    });
    return form;
  }

  /**
   * Mes saisies des dernières 24 heures dans le questionnaire : nombre de demandes de suivi et de
   * personnes alimentées (une liste à cocher sous chacun), chef et arrondissements. Rien de ce qui a
   * déjà été écrit n'est remplacé ; ce qui a été ajouté à la main au nombre est gardé.
   */
  function preremplir(form, s, memoire, garder, repris) {
    if (!s.suivi.length && !s.rencontres) return;
    form.querySelector('.aide').after(el('div', { class: 'repris-cr', role: 'status' },
      el('strong', { text: 'Prérempli avec vos saisies des dernières 24 h' }), el('br'),
      `${nb(s.rencontres, 'rencontre')} et ${nb(s.suivi.length, 'signalement')} de besoin. Vérifiez : tout se corrige.`));
    if (!repris) {
      for (const cle of ['chef', 'arrondissements']) if (!form.elements[cle].value.trim()) form.elements[cle].value = s[cle];
    }
    const lireSuivi = () => { const v = form.querySelector('#cr-suivi input[name=suivi]:checked')?.value; return v === undefined ? null : Number(v); };
    const mettreSuivi = (n) => {
      const zone = form.querySelector('#cr-suivi .pastilles-cr');
      if (!zone.querySelector(`input[value="${n}"]`)) {
        zone.append(el('label', { class: 'pastille-cr' }, el('input', { type: 'radio', name: 'suivi', value: String(n) }), String(n)));
      }
      zone.querySelectorAll('input').forEach((i) => { i.checked = i.value === String(n); });
    };
    const alim = form.elements.alimentees;
    const lireAlim = () => (/^\d+$/.test(alim.value.trim()) ? Number(alim.value) : null);
    listeSaisies('suivi', s.suivi, 'Besoins que vous avez signalés', lireSuivi, mettreSuivi);
    listeSaisies('alimentees', s.alimentees, 'Personnes à qui vous avez donné un repas ou une boisson', lireAlim, (n) => { alim.value = String(n); });

    function listeSaisies(cle, lignes, titre, lire, mettre) {
      if (!lignes.length) return;
      const m = memoire[cle] ||= { coches: {}, somme: null };
      const compte = el('strong');
      const calcul = form.querySelector(`#cr-${cle}`).closest('.question-cr').querySelector('.calcul-cr');
      const cases = lignes.map((l) => ({ l, c: el('input', { type: 'checkbox', 'data-saisie-cr': l.id, checked: m.coches[l.id] ?? l.coche }) }));
      const somme = () => cases.filter((x) => x.c.checked).reduce((t, x) => t + x.l.vaut, 0);
      const dire = () => {
        compte.textContent = `${cases.filter((x) => x.c.checked).length} sur ${cases.length}`;
        if (!calcul) return;
        const ecart = (lire() ?? m.somme) - m.somme;
        calcul.textContent = `${m.somme} dans la liste${ecart ? `, ${ecart > 0 ? `+ ${ecart}` : `− ${-ecart}`} à la main` : ''}`;
      };
      // le nombre suit les cases ; ce qui a été ajouté ou retiré à la main reste
      const suivre = () => {
        const avant = lire();
        const total = somme();
        if (avant === null) { if (total || cle === 'suivi') mettre(total); } else if (m.somme !== null) mettre(Math.max(0, avant + total - m.somme));
        m.somme = total;
        cases.forEach((x) => { m.coches[x.l.id] = x.c.checked; });
        dire();
      };
      cases.forEach((x) => x.c.addEventListener('change', (ev) => { ev.stopPropagation(); suivre(); garder(); }));
      form.querySelector(`#cr-${cle}`).closest('.question-cr').append(el('div', { class: 'saisies-cr' },
        el('p', {}, titre, compte),
        cases.map(({ l, c }) => el('label', {}, c, el('span', { class: 'texte' }, el('strong', { text: l.nom }), el('small', { text: l.detail })),
          cle === 'alimentees' && el('span', { class: 'nombre', text: l.vaut > 1 ? `👥 ${l.vaut}` : '1' })))));
      suivre();
      form.addEventListener('input', dire);
    }
  }

  function pageFaite(ajout, modifie) {
    return el('div', { class: 'faite-cr', role: 'status' },
      el('p', { class: 'coche-cr', 'aria-hidden': 'true', text: '✓' }),
      el('h3', { text: modifie ? `Ligne ${ajout.ligne} modifiée` : `Compte rendu ajouté, ligne ${ajout.ligne}` }),
      el('p', { class: 'doux', text: 'Les autres lignes de la feuille n\'ont pas été touchées.' }),
      el('div', { class: 'pile-boutons' },
        el('button', { type: 'button', class: 'secondaire', text: '✎ Modifier', onclick: () => montrer('remplir', ajout) }),
        boutonAnnuler(ajout, () => montrer('ajouts')),
        el('button', { type: 'button', text: 'Nouveau compte rendu', onclick: () => montrer('remplir') })));
  }

  function boutonAnnuler(ajout, apres) {
    return el('button', { type: 'button', class: 'secondaire', text: '↶ Annuler cet ajout', onclick: async (ev) => {
      const bouton = ev.currentTarget;
      if (!confirm(`Annuler le compte rendu du ${jourLisible(`${ajout.reponses.date}T12:00:00`)} ?\n`
        + `La ligne ${ajout.ligne} sera vidée. Les autres lignes ne changent pas.`)) return;
      bouton.disabled = true;
      try {
        await demander({ action: 'annuler', id: ajout.id });
        toast('Ajout annulé : la ligne est vidée.', 'ok');
        apres();
      } catch (e) { toast(e.message, 'erreur'); bouton.disabled = false; }
    } });
  }

  // ---- Mes ajouts ----
  function pageAjouts() {
    const zone = el('div', { class: 'ajouts-cr' }, el('p', { class: 'vide', role: 'status', text: 'Lecture de la feuille…' }));
    const maPage = page;
    demander({ action: 'liste' }).then(({ ajouts }) => {
      if (maPage !== page) return;
      vider(zone).append(...(ajouts.length ? [el('p', { class: 'doux', text: 'Les comptes rendus ajoutés ici avec votre compte.' }),
        ...ajouts.map(carteAjout)] : [el('p', { class: 'vide', text: 'Aucun compte rendu ajouté avec votre compte.' })]));
    }).catch((e) => {
      if (maPage !== page) return;
      vider(zone).append(el('p', { class: 'message erreur', role: 'alert', text: e.message }),
        el('button', { type: 'button', class: 'secondaire', text: 'Réessayer', onclick: () => montrer('ajouts') }));
    });
    return zone;
  }

  function carteAjout(a) {
    const r = a.reponses;
    const details = QUESTIONS.filter((q) => q.cle !== 'date' && r[q.cle]);
    return el('article', { class: 'carte-item ajout-cr' },
      el('h3', { text: /^\d{4}-/.test(r.date) ? `Maraude du ${jourLisible(`${r.date}T12:00:00`)}` : 'Maraude (date illisible)' }),
      el('p', { class: 'doux', text: `Ligne ${a.ligne} · ajouté le ${dateComplete(a.le)}` }),
      el('p', { text: [r.chef && `Chef : ${r.chef}`, r.vehicule, r.alimentees && `${r.alimentees} personnes alimentées`].filter(Boolean).join(' · ') }),
      el('details', {}, el('summary', { text: 'Voir toutes les réponses' }),
        el('dl', { class: 'reponses-cr' }, details.flatMap((q) => [el('dt', { text: q.titre }), el('dd', { text: r[q.cle] })]))),
      a.intacte ? el('div', { class: 'rangee-boutons' },
        el('button', { type: 'button', class: 'secondaire', text: '✎ Modifier', onclick: () => montrer('remplir', a) }),
        boutonAnnuler(a, () => montrer('ajouts')))
        : el('p', { class: 'aide', text: 'Corrigée ou déplacée depuis dans la feuille Google : pour ne rien écraser, elle ne se change plus que là-bas.' }));
  }

  // ---- Pas encore relié à une feuille ----
  function pageARelier() {
    return el('div', { class: 'a-relier-cr' }, el('h3', { text: 'Feuille Google à relier' }),
      el('p', { text: 'Avant le premier compte rendu, indiquez la feuille Google à remplir : onglet Sauvegarde, sous la copie de la main courante.' }),
      el('button', { type: 'button', text: '⚙ Choisir la feuille Google', onclick: ouvrirReglages }));
  }

  montrer('remplir');
  return ecran;
}

// ---------------------------------------------------------------------
// Onglet Sauvegarde : la feuille et l'onglet à remplir
// ---------------------------------------------------------------------
/**
 * Remplit la rubrique `zone` (article de l'onglet Sauvegarde). `idFeuille(texte)` et `lienFeuille(id)` : liens
 * Google Sheets (admin.js) ; `compteId` : compte connecté ; `apres` : appelé quand le réglage a changé.
 */
export async function remplirRubrique(zone, { compteId, idFeuille, lienFeuille, apres }) {
  const { data, error } = await sb.from('reglages').select('valeur').eq('cle', 'compte_rendu').maybeSingle();
  if (error) { zone.append(el('p', { class: 'message erreur', text: messageErreur(error) })); return; }
  const reglage = data?.valeur || {};
  const robot = el('p', { class: 'doux', 'aria-live': 'polite' });
  const champLien = el('input', { type: 'url', id: 'cr-lien', autocomplete: 'off',
    placeholder: 'https://docs.google.com/spreadsheets/d/…', value: reglage.feuille ? lienFeuille(reglage.feuille) : '' });
  let tour = 0;
  let feuilleMontree = ''; // feuille dont les onglets sont proposés
  const choix = choixOnglet({ id: 'cr-onglet', titre: '3. Onglet à remplir', placeholder: 'Ex. Comptes rendus 2027',
    surChoix: (nom) => verifier(feuilleMontree, nom) });

  async function verifier(feuille, onglet) {
    const monTour = ++tour;
    if (feuilleMontree !== feuille) choix.attendre('Lecture de la feuille…');
    feuilleMontree = feuille;
    choix.dire(el('p', { class: 'vide', text: 'Lecture de la feuille…' }));
    let r;
    let erreur = null;
    try { r = await demander({ action: 'verifier', feuille, onglet }); } catch (e) { erreur = e.message; }
    // onglet sans les bonnes colonnes : la liste des onglets reste proposée
    if (erreur && onglet) r = await demander({ action: 'verifier', feuille, onglet: '' }).catch(() => null);
    if (monTour !== tour) return;
    if (r?.onglets) choix.proposer(r.onglets, r.onglet || (erreur ? onglet : ''));
    else { choix.attendre(); feuilleMontree = ''; }
    choix.dire(erreur ? el('p', { class: 'message erreur', role: 'alert', text: erreur }) : '');
    if (!r?.colonnes || erreur) return;
    const actuel = !r.nouveau && feuille === reglage.feuille && r.onglet === reglage.onglet; // déjà enregistré
    choix.dire(actuel ? '' : el('p', { class: 'message ok', text: r.nouveau
      ? `✓ L'onglet « ${r.onglet} » n'existe pas encore : il sera créé avec les titres des colonnes. Les autres onglets ne changent pas.`
      : r.vide ? `✓ L'onglet « ${r.onglet} » existe et il est vide : les titres des colonnes y seront ajoutés.`
        : `✓ L'onglet « ${r.onglet} » existe : les comptes rendus s'ajouteront à la suite de ses lignes.` }),
    el('details', {}, el('summary', { text: 'Voir où ira chaque réponse' }),
      el('ul', { class: 'liste' }, r.colonnes.map((c) => el('li', { text: `Colonne ${c.colonne} : ${c.nom}` })))),
    actuel ? '' : el('div', { class: 'rangee-boutons' }, el('button', { type: 'button', text: r.nouveau ? 'Créer l\'onglet et enregistrer' : 'Enregistrer', onclick: async (ev) => {
      const bouton = ev.currentTarget;
      bouton.disabled = true;
      if (r.nouveau || r.vide) {
        try { r = await demander({ action: 'preparer', feuille, onglet: r.onglet }); } catch (e) {
          toast(e.message, 'erreur');
          bouton.disabled = false;
          return;
        }
      }
      const { error: refus } = await sb.from('reglages').upsert({ cle: 'compte_rendu', valeur: { feuille, onglet: r.onglet },
        modifie_le: new Date().toISOString(), modifie_par: compteId });
      bouton.disabled = false;
      if (refus) { toast(messageErreur(refus), 'erreur'); return; }
      delete formulaire.dataset.modifie;
      toast('Réglage enregistré.', 'ok');
      apres();
    } })));
  }

  const formulaire = el('form', { class: 'champs-parametre reglages-feuille-cr', novalidate: true,
    oninput: () => { formulaire.dataset.modifie = '1'; }, // le rechargement automatique ne redessine pas l'onglet
    onsubmit: (ev) => {
      ev.preventDefault();
      const feuille = idFeuille(champLien.value);
      if (!feuille) { toast('Lien non reconnu : copiez le lien de la feuille Google (barre d\'adresse).', 'erreur'); return; }
      formulaire.dataset.modifie = '1';
      verifier(feuille, feuille === reglage.feuille ? reglage.onglet || '' : '');
    } },
  el('label', { for: 'cr-lien', text: '2. Lien de la feuille Google' }), champLien,
  el('div', { class: 'rangee-boutons' }, el('button', { type: 'submit', class: 'secondaire', text: 'Chercher les onglets' })), choix.zone);

  zone.append(
    el('p', { class: 'doux', text: 'Le menu ☰ → « 📝 Compte rendu de maraude » ajoute une ligne neuve à cette feuille. Le contenu déjà '
      + 'présent n\'est jamais effacé, et le formulaire Google continue de fonctionner.' }),
    reglage.feuille ? dejaRelie(`Relié à l'onglet « ${reglage.onglet} ».`, lienFeuille(reglage.feuille)) : '',
    el('p', { text: '1. Dans la feuille Google, bouton « Partager » : invitez l\'adresse du robot des comptes rendus en « Éditeur ». '
      + 'Ce n\'est pas le robot de la main courante : chacun ne voit que sa feuille.' }),
    el('button', { type: 'button', class: 'secondaire', text: 'Afficher l\'adresse du robot', onclick: async (ev) => {
      const bouton = ev.currentTarget;
      bouton.disabled = true;
      try {
        const r = await demander({ action: 'robot' });
        vider(robot).append('Adresse à inviter : ', el('strong', { class: 'adresse-robot', text: r.robot }));
      } catch (e) { vider(robot).append(e.message); }
      bouton.disabled = false;
    } }), robot, formulaire);
  // lien changé : les onglets de l'ancienne feuille ne sont plus proposés
  champLien.addEventListener('input', () => {
    if (idFeuille(champLien.value) === feuilleMontree) return;
    tour += 1;
    feuilleMontree = '';
    choix.attendre();
  });
  if (reglage.feuille) verifier(reglage.feuille, reglage.onglet || ''); // feuille déjà reliée : la liste vient seule
}
