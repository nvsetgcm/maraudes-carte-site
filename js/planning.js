// Planning des maraudes dans l'administration (administrateurs seulement).
// Écran propre au site, avec toutes les fonctions de l'application Google de planning : onglets
// « Modifications » (le chat du planning : suggestions de noms, de verbes et de mois pendant la frappe,
// historique des demandes, exemples, aide « ? »), « Planning » (les prochaines maraudes), « Mail du mois »
// (les 3 mails de disponibilités, à copier dans Gmail), « Relance » (message WhatsApp des soirées à
// pourvoir), « Générateur » (nouveau mois, reconstitution du journal), « Journal » et « Classement »
// (classement, homonymes, extraction, statistiques : graphiques, partage, PNG, CSV et PDF dans
// planning-stats.js, chargé à la demande), plus « Tout le planning » (l'application Google complète, dans
// un cadre). Une barre d'avancement accompagne chaque action (étapes estimées d'après les durées déjà
// mesurées sur cet appareil, comme l'application Google). Le moteur reste l'application Google Apps Script
// de l'association (dépôt privé à part) : chaque action est un POST sur son adresse
// /exec ({fonction, arguments} → {ok, resultat} ou {ok: false, erreur}), vers les
// mêmes fonctions que son propre écran. Rien ne passe par Supabase.
// Connexion : e-mail autorisé + mot de passe du planning (vérifiés par le moteur à
// chaque action), retenus sur l'appareil (CLE_ACCES_PLANNING), effacés à la
// déconnexion de la carte (effacerAppareil) ou par « Se déconnecter du planning », avec tout ce que
// l'écran garde sur l'appareil (clés PREFIXE_PLANNING : historique, noms, planning et journal récents).
// Les messages du moteur contiennent un peu de HTML (gras, code…) : ils sont
// reconstruits par htmlSur (liste fermée de balises, sans attributs ; pour les
// mails, quelques styles et les seuls liens WhatsApp et Google Sheets), jamais
// insérés tels quels.
import { el, vider, toast, CLE_ACCES_PLANNING, PREFIXE_PLANNING, effacerPlanningAppareil } from './commun.js';
import { blocChiffres, colonneTri } from './planning-chiffres.js';

const ROLES_EQUIPE = [['CHEF', 'Chef'], ['PILOTE', 'Chauffeur'], ['EQUIPIER 1', 'Équipier 1'], ['EQUIPIER 2', 'Équipier 2'],
  ['EQUIPIER 3', 'Équipier 3']];
const CASES_EQUIPIERS = ['Équipier 1', 'Équipier 2', 'Équipier 3'];
/** « Chauffeur » partout à l'écran ; la feuille du planning garde « Pilote », et le chat comprend les deux. */
const enClair = (t) => String(t ?? '').replace(/\bPilote(s?)\b/g, 'Chauffeur$1').replace(/\bpilote(s?)\b/g, 'chauffeur$1');

// Dates du planning (« samedi 19/12/2026 »)
const JOURS_SEMAINE = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS_LETTRES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
function dateDe(texte) {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(texte || ''));
  return m ? new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : null;
}
const dateChiffres = (d) => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
const jourEnMots = (d) => `${JOURS_SEMAINE[d.getDay()]} ${d.getDate() === 1 ? '1er' : d.getDate()} ${MOIS_LETTRES[d.getMonth()]}`;
const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);
function dansCombien(d) {
  const auj = new Date();
  const n = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(auj.getFullYear(), auj.getMonth(), auj.getDate())) / 864e5);
  return n === 0 ? 'aujourd\'hui' : n === 1 ? 'demain' : n > 1 ? `dans ${n} jours` : '';
}
/** « 18/12/2026 21:04:05 » → « 18/12 21:04 » (l'année seulement si ce n'est pas celle en cours). */
const dateBreve = (t) => String(t ?? '').replace(/(\d{1,2}\/\d{1,2})\/(\d{4})/, (tout, jm, an) => (Number(an) === new Date().getFullYear() ? jm : tout))
  .replace(/(\d{1,2}:\d{2}):\d{2}/, '$1');
/** Texte d'un journal : les noms entre guillemets droits ("P DUPONT") passent en gras, sans les guillemets. */
const avecNoms = (t) => enClair(t).split(/"([^"\n]{1,60})"/).map((x, i) => (i % 2 ? el('strong', { text: x }) : x));
const PERIODES = [7, 14, 21, 30, 60];
const MAX_BULLES = 30; // comme l'application Google : un long fil ralentit les téléphones
// refus d'accès renvoyés par le moteur (verifierAcces) : retour au formulaire de connexion
const RE_REFUS = /^(Mot de passe incorrect|Email non autoris|Trop de tentatives|Mot de passe non configur|Liste des emails)/;
const RE_OUBLIER = /^(Mot de passe incorrect|Email non autoris)/;

// ---------------------------------------------------------------------
// HTML des messages du moteur, reconstruit sans risque
// ---------------------------------------------------------------------
const BALISES = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'CODE', 'BR', 'P', 'UL', 'OL', 'LI', 'SMALL', 'SPAN', 'DIV']);
const CLASSES = new Set(['compris', 'compris-puce', 'compris-manque', 'hint-ex', 'hint']);
// mails du mois (option `riche`) : mise en forme gardée pour Gmail, rien d'autre
const STYLES = new Set(['color', 'font-family', 'font-size', 'line-height', 'font-weight', 'font-style', 'text-decoration']);
const VALEUR_STYLE = /^[#a-zA-Z0-9\s,.%-]{1,60}$/; // ni url(), ni expression, ni guillemets
const LIEN_PERMIS = /^https:\/\/(chat\.whatsapp\.com|docs\.google\.com)\/[^\s"'<>\\]*$/;

const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', eacute: 'é', egrave: 'è', agrave: 'à', rarr: '→' };
const texteDecode = (t) => t.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (tout, c) => {
  if (c[0] !== '#') return ENTITES[c.toLowerCase()] ?? tout;
  const n = c[1] === 'x' || c[1] === 'X' ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : tout;
});

const valeurAttribut = (attributs, nom) => {
  const m = new RegExp(`(?:^|\\s)${nom}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attributs);
  return m ? texteDecode(m[1] ?? m[2] ?? '') : '';
};

/** Fragment DOM tiré d'un message du moteur : balises permises sans attributs (sauf quelques classes), le reste en texte.
 *  Lecture faite ici, sans l'analyseur HTML du navigateur : aucun élément étranger (image, script…) n'est jamais créé.
 *  `riche` (mails du mois) : garde aussi quelques styles (couleur, police…) et les liens WhatsApp / Google Sheets. */
export function htmlSur(html, { riche = false } = {}) {
  const fragment = document.createDocumentFragment();
  const pile = [fragment];
  let ignorer = ''; // contenu d'un <script> ou <style> : retiré
  const re = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+|<)/g;
  for (const [, fermante, nomBrut, attributs, texte] of String(html ?? '').matchAll(re)) {
    const haut = pile[pile.length - 1];
    if (texte !== undefined) { if (!ignorer) haut.append(riche ? texteDecode(texte) : enClair(texteDecode(texte))); continue; }
    const nom = nomBrut.toUpperCase();
    if (ignorer) { if (fermante && nom === ignorer) ignorer = ''; continue; }
    if (nom === 'SCRIPT' || nom === 'STYLE') { if (!fermante) ignorer = nom; continue; }
    if (!BALISES.has(nom) && !(riche && nom === 'A')) continue; // balise inconnue (image…) : seul son texte reste
    if (fermante) {
      const i = pile.findLastIndex((e, k) => k > 0 && e.tagName === nom);
      if (i > 0) pile.length = i;
      continue;
    }
    const e = document.createElement(nom.toLowerCase());
    const classes = (/\bclass\s*=\s*["']([^"']*)["']/i.exec(attributs)?.[1] || '').split(/\s+/).filter((c) => CLASSES.has(c));
    if (classes.length) e.className = classes.join(' ');
    if (riche) {
      for (const declaration of valeurAttribut(attributs, 'style').split(';')) {
        const [propriete, ...reste] = declaration.split(':');
        const p = propriete.trim().toLowerCase(); const v = reste.join(':').trim();
        if (STYLES.has(p) && VALEUR_STYLE.test(v)) e.style.setProperty(p, v);
      }
      const href = nom === 'A' ? valeurAttribut(attributs, 'href').trim() : '';
      if (LIEN_PERMIS.test(href)) { e.href = href; e.target = '_blank'; e.rel = 'noopener noreferrer'; }
    }
    haut.append(e);
    if (nom !== 'BR' && !/\/\s*$/.test(attributs)) pile.push(e);
  }
  return fragment;
}

// ---------------------------------------------------------------------
// Petites mémoires de l'appareil (effacées avec l'accès au planning)
// ---------------------------------------------------------------------
const CLE_HISTORIQUE = `${PREFIXE_PLANNING}historique`;
const HISTORIQUE_MAX = 20;
const CLE_NOMS = `${PREFIXE_PLANNING}noms`;
const CLE_DUREES = `${PREFIXE_PLANNING}durees`;
const CLE_JOURNAL = `${PREFIXE_PLANNING}journal`;
const DUREE_JOURNAL = 5 * 60 * 1000;   // comme l'application Google
const CLE_JOURS = `${PREFIXE_PLANNING}jours_`;
const DUREE_JOURS = 10 * 60 * 1000;
const CLE_CLASSEMENT = `${PREFIXE_PLANNING}classement_`; // dernier classement de chaque période, montré le temps de le relire
function lireLocal(cle, duree) {
  try {
    const v = JSON.parse(localStorage.getItem(cle));
    if (!v) return null;
    return duree && Date.now() - v.ts > duree ? null : v.res;
  } catch { return null; }
}
function ecrireLocal(cle, res) { try { localStorage.setItem(cle, JSON.stringify({ ts: Date.now(), res })); } catch { /* plein : tant pis */ } }

// ---------------------------------------------------------------------
// Barre d'avancement : étapes de chaque action, durées attendues apprises sur l'appareil
// (moyenne + 1,5 × écart ; à 95 % au temps attendu ; au-delà, barre hachurée « plus long que d'habitude »)
// ---------------------------------------------------------------------
const REVEIL_MS = 4 * 60 * 1000; // ping du moteur tant que l'écran est ouvert (même rythme que l'application Google)
// Demandes qui peuvent changer le planning : un classement déjà lu est alors à relire.
const ECRITURES = /^(traiter|clarifier|appliquer|confirmer|restaurer|fusionner|genererNouveauMois)/;
const DUREE_CLASSEMENT = 10 * 60 * 1000; // une période déjà lue n'est pas redemandée avant (autres écrans, Google Sheet)
const MUETS = /^(ping|stats[A-Z]|extraction[A-Z]|reconstitution[A-Z]|harmonisation[A-Z])/; // traitements par lots : leur propre barre
const DUREE_DEFAUT = 2000;
const PLAFOND = 95;
const E_ACCES = ['Accès', 'Vérification de l\'accès', 1];
const E_JOURNAL = ['Journal', 'Enregistrement dans le journal', 1];
const E_APPLIQUER = [E_ACCES, ['Relecture', 'Relecture de l\'équipe du jour', 2], ['Écriture', 'Écriture dans le planning', 4], E_JOURNAL];
const E_REQUETE = [E_ACCES, ['Analyse', 'Analyse de la phrase (noms, dates, rôles)', 2], ['Planning', 'Recherche des dates dans le planning', 5],
  ['Contrôles', 'Contrôle des doublons et conflits', 2], ['Écriture', 'Écriture dans le planning', 4], E_JOURNAL];
const longueurJson = (t) => { try { return JSON.parse(t).length || 1; } catch { return 1; } };
const extrait = (t) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x ? `« ${x.length > 70 ? `${x.slice(0, 69)}…` : x} »` : ''; };
const NOMS_MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const moisTexte = (mois, annee) => {
  const l = [].concat(mois).map((m) => NOMS_MOIS[Number(m) - 1]).filter(Boolean);
  return l.join(' et ') + (l.length && annee ? ` ${annee}` : '');
};
const periodeTexte = (d, f) => (d && f ? `Du ${String(d).split('-').reverse().join('/')} au ${String(f).split('-').reverse().join('/')}` : '');
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
/** Étapes affichées pour chaque fonction du moteur (arguments sans e-mail ni mot de passe). */
const ACTIONS = {
  verifierAcces: { libelle: 'Connexion', etapes: [['Accès', 'Vérification de l\'e-mail et du mot de passe', 1]] },
  traiterRequetes: { libelle: 'Traitement de la demande', etapes: E_REQUETE, detail: (a) => extrait(a[0]) },
  clarifierRequete: { libelle: 'Traitement de la précision', etapes: E_REQUETE, detail: (a) => extrait(`${a[0]} → ${a[2]}`) },
  appliquerTous: { libelle: 'Application des modifications', etapes: [E_ACCES, ['Planning', 'Recherche des dates dans le planning', 5],
    ['Contrôles', 'Contrôle des doublons et conflits', 2], ['Écriture', 'Écriture des modifications', 6], E_JOURNAL],
  detail: (a) => pluriel(longueurJson(a[0]), 'modification') },
  confirmerModif: { libelle: 'Application de la modification', etapes: E_APPLIQUER },
  appliquerAvecRoleChoisi: { libelle: 'Application de la modification', etapes: E_APPLIQUER },
  appliquerSansAlerte: { libelle: 'Application de la modification', etapes: E_APPLIQUER },
  appliquerAvecNomCorrige: { libelle: 'Application de la modification', etapes: E_APPLIQUER, detail: (a) => `Nom retenu : ${a[1]}` },
  restaurerModifs: { libelle: 'Annulation', etapes: [E_ACCES, ['Restauration', 'Remise des valeurs et couleurs précédentes', 4], E_JOURNAL],
    detail: (a) => `${pluriel(longueurJson(a[0]), 'case')} à restaurer` },
  getPlanning: { libelle: 'Chargement du planning', etapes: [E_ACCES, ['Lecture', 'Lecture des onglets mensuels concernés', 4],
    ['Mise en forme', 'Assemblage des jours et des équipes', 1]], detail: (a) => (a[0] ? `${a[0]} prochains jours` : '') },
  getJournal: { libelle: 'Chargement du journal', etapes: [E_ACCES, ['Lecture', 'Lecture de l\'onglet Journal', 3], ['Mise en forme', 'Tri des entrées', 1]] },
  getAlertesEquipe: { libelle: 'Vérification des équipes', etapes: [E_ACCES, ['Lecture', 'Lecture des 7 prochains jours', 3],
    ['Analyse', 'Repérage des équipes sans chef ou sans chauffeur', 1]] },
  getNomsMaraudeurs: { libelle: 'Chargement des maraudeurs', etapes: [E_ACCES, ['Lecture', 'Lecture de l\'onglet Extract', 1]] },
  genererRelance: { libelle: 'Génération de la relance', etapes: [E_ACCES, ['Lecture', 'Lecture des onglets des mois choisis', 3],
    ['Places libres', 'Repérage des places libres', 1], ['Rédaction', 'Rédaction du message de relance', 1]], detail: (a) => moisTexte(a[0]) },
  getBilanRelances: { libelle: 'Bilan des messages de désistement', etapes: [E_ACCES, ['Lecture', 'Lecture des relances et du journal', 2],
    ['Calcul', 'Places reprises et délais', 1]] },
  genererMailsMois: { libelle: 'Génération des mails', etapes: [E_ACCES, ['Lecture', 'Lecture du planning du mois', 3],
    ['Rédaction', 'Rédaction des mails par équipe', 2]], detail: (a) => moisTexte(a[0], a[1]) },
  genererNouveauMois: { libelle: 'Génération du mois', etapes: [E_ACCES, ['Copie', 'Copie du dernier onglet comme modèle', 3],
    ['Dates', 'Placement des dates et nettoyage des noms', 3], ['Couleurs', 'Couleurs des rôles et légende', 2]], detail: (a) => moisTexte(a[0], a[1]) },
  getClassement: { libelle: 'Calcul du classement', etapes: [E_ACCES, ['Lecture', 'Lecture des onglets de la période', 4],
    ['Calcul', 'Comptage des maraudes par personne et par rôle', 1]], detail: (a) => periodeTexte(a[0], a[1]) },
  detecterHomonymes: { libelle: 'Recherche des homonymes', etapes: [E_ACCES, ['Lecture', 'Lecture des noms de la période', 3],
    ['Comparaison', 'Comparaison des graphies proches', 2]], detail: (a) => periodeTexte(a[0], a[1]) },
  fusionnerNomsBatch: { libelle: 'Fusion des noms', etapes: [E_ACCES, ['Recherche', 'Recherche des variantes dans les onglets', 3],
    ['Remplacement', 'Remplacement par le nom retenu', 3], E_JOURNAL], detail: (a) => (a[3] ? `Nom retenu : ${a[3]}` : '') },
  fusionnerNomsGroupes: { libelle: 'Fusion des noms', etapes: [E_ACCES, ['Recherche', 'Recherche des variantes dans les onglets', 3],
    ['Remplacement', 'Remplacement par les noms retenus', 3], E_JOURNAL], detail: (a) => `${longueurJson(a[2])} noms` },
};
/** Poids d'un appel (plusieurs demandes d'un coup = plus long). */
const POIDS = {
  traiterRequetes: (a) => String(a[0] || '').split(/\n|;/).filter((l) => l.trim()).length,
  appliquerTous: (a) => longueurJson(a[0]),
  restaurerModifs: (a) => longueurJson(a[0]),
  fusionnerNomsBatch: (a) => longueurJson(a[2]),
  fusionnerNomsGroupes: (a) => longueurJson(a[2]),
};
let durees = null;
function statDuree(fn) {
  if (!durees) { try { durees = JSON.parse(localStorage.getItem(CLE_DUREES)) || {}; } catch { durees = {}; } }
  const v = durees[fn];
  return v && v.m ? v : null;
}
function retenirDuree(fn, ms, poids = 1) {
  const parUnite = ms / Math.max(1, poids);
  const s = statDuree(fn);
  durees[fn] = s ? { m: Math.round(s.m * 0.7 + parUnite * 0.3), e: Math.round(s.e * 0.7 + Math.abs(parUnite - s.m) * 0.3) }
    : { m: Math.round(parUnite), e: Math.round(parUnite * 0.25) };
  try { localStorage.setItem(CLE_DUREES, JSON.stringify(durees)); } catch { /* ignore */ }
}
const dureeAttendue = (fn, poids = 1) => { const s = statDuree(fn); return (s ? s.m + 1.5 * s.e : DUREE_DEFAUT) * poids; };
function etapeCourante(etapes, ratio) {
  const total = etapes.reduce((t, e) => t + e[2], 0);
  let cumul = 0;
  for (let i = 0; i < etapes.length; i++) { cumul += etapes[i][2]; if (ratio < cumul / total) return i; }
  return etapes.length - 1;
}
/** Pastilles d'étapes : ✓ faites, ● en cours, ○ à venir. */
const pastilles = (noms, idx) => (noms.length < 2 || idx < 0 ? [] : noms.map((nom, i) =>
  el('span', { class: `pastille-etape${i < idx ? ' faite' : i === idx ? ' active' : ''}` }, i < idx ? '✓ ' : i === idx ? '● ' : '○ ', nom)));

/** Barre d'un traitement par lots (extraction, statistiques, reconstitution) : phases, lot en cours, avancement réel. */
function progressionLots(zone, titre, detail, phases) {
  const remplissage = el('div', { class: 'remplissage-progression' });
  const libelle = el('strong', { class: 'libelle-progression' });
  const etape = el('p', { class: 'etape-progression doux' });
  const puces = el('div', { class: 'pastilles-progression' });
  const racine = el('div', { class: 'avancement-planning', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': titre },
    el('div', { class: 'piste-progression' }, remplissage), libelle, etape, puces, detail ? el('p', { class: 'doux detail-progression', text: detail }) : null);
  vider(zone).append(racine);
  const plan = {};
  let planifie = false; let poidsTotal = 0; let poidsFaits = 0; let courant = null; let minuterie = null; let clePastilles = '';
  const moyenne = (fn) => statDuree(fn)?.m || DUREE_DEFAUT;
  const visibles = () => phases.filter((ph, i) => i === 0 || !planifie || plan[ph.cle]?.n > 0);
  function rendre() {
    if (!racine.isConnected) { arreter(); return; }
    const maintenant = Date.now();
    const ratio = courant ? (maintenant - courant.debut) / courant.attendu : 0;
    const fraction = (Math.min(1, ratio) * PLAFOND) / 100;
    let pct = !planifie ? fraction * 5 : 5 + (95 * (poidsFaits + (courant ? fraction * courant.poids : 0))) / Math.max(1, poidsTotal);
    pct = Math.min(99, Math.floor(pct));
    const depasse = !!courant && ratio > 1;
    remplissage.style.width = `${pct}%`;
    remplissage.classList.toggle('attente', depasse);
    libelle.textContent = `${titre} — ${pct} %`;
    racine.setAttribute('aria-valuenow', String(pct));
    const liste = visibles();
    const idx = courant ? liste.findIndex((ph) => ph.cle === courant.cle) : -1;
    etape.textContent = idx < 0 ? '' : `Étape ${idx + 1}/${liste.length} · ${liste[idx].long}${courant.sous ? ` — ${courant.sous}` : ''}…`
      + (depasse ? ` (plus long que d'habitude : ${Math.round((maintenant - courant.debut) / 1000)} s)` : '');
    const cle = `${liste.map((ph) => ph.cle).join(',')}#${idx}`;
    if (cle !== clePastilles) { clePastilles = cle; vider(puces).append(...pastilles(liste.map((ph) => ph.court), idx)); }
  }
  function arreter() { clearInterval(minuterie); minuterie = null; }
  rendre();
  return {
    planifier(p) {
      poidsTotal = 0;
      for (const [cle, [fn, n]] of Object.entries(p)) { plan[cle] = { fn, n, poids: moyenne(fn) }; poidsTotal += n * plan[cle].poids; }
      planifie = true; rendre();
    },
    debut(cle, sous, fn) {
      const poids = plan[cle]?.poids || moyenne(fn);
      const st = statDuree(fn);
      courant = { cle, sous, fn, poids, debut: Date.now(), attendu: st ? st.m + 1.5 * st.e : poids * 1.5 };
      if (!minuterie) minuterie = setInterval(rendre, 150);
      rendre();
    },
    fait() {
      if (!courant) return;
      retenirDuree(courant.fn, Date.now() - courant.debut);
      if (planifie && plan[courant.cle]) poidsFaits += courant.poids;
      courant = null; rendre();
    },
    arreter,
  };
}

// ---------------------------------------------------------------------
// Suggestions pendant la frappe (comme l'application Google) : verbes en début de ligne, noms des
// maraudeurs (onglet Extract, getNomsMaraudeurs), mois après un numéro de jour ou « en », « de »…
// ---------------------------------------------------------------------
const SUGG_MAX = 6;
const SUGG_MAX_MOTS = 4;   // « M LE GALL » = 3 mots ; marge d'un mot
const SUGG_FENETRE = 80;   // caractères lus avant le curseur
const MOTS_OUTILS = new Set(('le la les du de des au aux et ou comme en pour sur par avec sans puis '
  + 'rajoute rajouter ajoute ajouter ajout mets mettre met inscris inscrire inscrit annule annuler supprime '
  + 'supprimer retire retirer enleve enlever deplace deplacer change changer remplace remplacer passe '
  + 'redevient je peux prends prend dispo disponible suis chef chefs chauffeur chauffeuse pilote '
  + 'equipier equipiere equipiers eq ch mais aussi').split(' '));
const MOTS_CLES = ('rajoute ajoute mets inscris annule supprime retire enleve deplace change remplace preinscris echange permute '
  + 'passe redevient comme chef chauffeur pilote equipier janvier fevrier mars avril mai juin juillet '
  + 'aout septembre octobre novembre decembre lundi mardi mercredi jeudi vendredi samedi dimanche '
  + 'demain aujourd prochain suivant dispo disponible').split(' ');
const VERBES = ['Rajoute', 'Supprime', 'Annule', 'Préinscris', 'Change', 'Déplace', 'Permute', 'Échange', 'Remplace', 'Retire'];
const MOIS_CONTEXTE = new Set('en de mois fin debut lundi mardi mercredi jeudi vendredi samedi dimanche'.split(' '));
export const normaliser = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const VERBES_NORM = VERBES.map(normaliser);
const MOIS_NORM = NOMS_MOIS.map(normaliser);

function suggestionsVerbes(texte, curseur) {
  if (curseur <= 0) return null;
  const m = texte.slice(Math.max(0, curseur - SUGG_FENETRE), curseur).match(/(?:^|[\n;]|\bet[ \t]+)[ \t]*(?:[-–—•*][ \t]*)?(\p{L}+)$/u);
  if (!m) return null;
  const q = normaliser(m[1]);
  if (q.length < 2) return null;
  const items = VERBES.filter((_, i) => VERBES_NORM[i].startsWith(q));
  if (!items.length || (items.length === 1 && normaliser(items[0]) === q)) return null;
  const maj = m[1][0] !== m[1][0].toLowerCase();
  return { debut: curseur - m[1].length, items: maj ? items : items.map((v) => v.toLowerCase()) };
}
function suggestionsNoms(texte, curseur, noms) {
  if (!noms.length || curseur <= 0) return null;
  const decalage = Math.max(0, curseur - SUGG_FENETRE);
  const avant = texte.slice(decalage, curseur);
  const m = avant.match(/(?:^|[\n;,:•()])\s*([^\s;,:•()][^\n;,:•()]*)$/);
  if (!m || /\s$/.test(avant)) return null;
  const fragment = m[1];
  const base = decalage + avant.length - fragment.length;
  const mots = [...fragment.matchAll(/\S+/g)].map((x) => ({ mot: x[0], pos: base + x.index }));
  for (let k = Math.min(SUGG_MAX_MOTS, mots.length); k >= 1; k--) {
    const premier = mots[mots.length - k];
    const premierNorm = normaliser(premier.mot);
    if (MOTS_OUTILS.has(premierNorm) || !/[a-z]/.test(premierNorm)) continue;
    const q = normaliser(texte.slice(premier.pos, curseur));
    if (q.length < 2 || (k === 1 && MOTS_CLES.some((c) => c.startsWith(q)))) continue;
    const debuts = []; const contient = [];
    for (const n of noms) { if (n.norm.startsWith(q)) debuts.push(n.nom); else if (n.norm.includes(` ${q}`)) contient.push(n.nom); }
    const items = debuts.concat(contient).slice(0, SUGG_MAX);
    if (!items.length) continue;
    if (items.length === 1 && normaliser(items[0]) === q) return null;
    return { debut: premier.pos, items };
  }
  return null;
}
function suggestionsMois(texte, curseur) {
  if (curseur <= 0) return null;
  const m = texte.slice(Math.max(0, curseur - SUGG_FENETRE), curseur)
    .match(/(?:^|[^\p{L}\d'’])([\p{L}\d]+)[ \t]+((?:d['’])?)(\p{L}+)$/u);
  if (!m) return null;
  const precedent = normaliser(m[1]);
  const q = normaliser(m[3]);
  const contexteDate = /^\d{1,2}(?:er)?$/.test(precedent) || MOIS_CONTEXTE.has(precedent) || !!m[2];
  if (!contexteDate || q.length < 2 || MOTS_OUTILS.has(m[3].toLowerCase())) return null;
  const items = NOMS_MOIS.filter((_, i) => MOIS_NORM[i].startsWith(q));
  if (!items.length || (items.length === 1 && normaliser(items[0]) === q)) return null;
  const maj = m[3][0] !== m[3][0].toLowerCase();
  return { debut: curseur - m[3].length, items: maj ? items.map((x) => x[0].toUpperCase() + x.slice(1)) : items };
}
/** Suggestions à la position `curseur` : verbes et noms (fusionnés s'ils commencent au même endroit), sinon mois. */
export function suggestions(texte, curseur, noms = []) {
  const v = suggestionsVerbes(texte, curseur);
  const n = suggestionsNoms(texte, curseur, noms);
  if (v && n && n.debut === v.debut) return { debut: v.debut, items: v.items.concat(n.items.filter((x) => !v.items.includes(x))).slice(0, SUGG_MAX) };
  return v || n || suggestionsMois(texte, curseur);
}

// ---------------------------------------------------------------------
// Aide « ? » : formulations comprises par le planning (exemples à toucher pour les reprendre)
// ---------------------------------------------------------------------
const EXEMPLES_ACCUEIL = ['Rajoute [P NOM] comme [rôle] le [date]', 'Annule [P NOM] le [date]', 'Supprime [P NOM] comme [rôle] le [date]',
  'Déplace [P NOM] du [date1] au [date2]', 'Change [P NOM] de [rôle1] à [rôle2] le [date]', '[P NOM] passe [rôle]', '[Prénom NOM] s\'abrège en [Pr NOM]'];
const AIDE = [
  ['Ajouter quelqu\'un', 'Le verbe est optionnel : « P DUPONT équipier le 23 avril » fonctionne aussi.',
    ['Rajoute P DUPONT comme chef le 23 avril', 'Préinscris P DUPONT comme équipier le 23 avril']],
  ['Parler à la première personne', 'Commencez par « De: VOTRE NOM » (ou signez en fin de message) pour que « je » soit compris.',
    ['De: C GRASSIN\nJe peux le 23 avril comme équipier', 'De: C GRASSIN\nJe prends chef le 24 avril']],
  ['Rôles reconnus', 'chef / responsable · chauffeur / pilote / conducteur · équipier (1, 2 ou 3) — abréviations : ch, pil, eq…',
    ['Rajoute P DUPONT comme équipier 2 le 23 avril']],
  ['Dates : plages, listes, dates relatives', '', ['Rajoute P DUPONT comme chef du 23 au 27 avril', 'Rajoute P DUPONT comme équipier le 3 et le 14 mai',
    'Rajoute P DUPONT comme chauffeur demain', 'Rajoute P DUPONT comme chef lundi prochain',
    'Rajoute P DUPONT les 2 premiers samedis de janvier']],
  ['Supprimer / annuler', 'Les négations sont comprises : « P DUPONT n\'est plus dispo le 23 » = suppression. « Annule » = désistement.',
    ['Supprime P DUPONT le 23 avril', 'Annule P DUPONT le 23 avril']],
  ['Déplacer / changer de rôle / remplacer', '« Remplace A par B » : B prend la place de A, quel que soit son rôle habituel.',
    ['Déplace P DUPONT du 23 au 25 avril', 'Change P DUPONT de chef à équipier le 23 avril', 'Remplace P DUPONT par J MARTIN le 23 avril']],
  ['Plusieurs modifications d\'un coup', 'Une modification par ligne, ou un verbe seul en première ligne puis une liste à tirets. À partir de 3 '
    + 'modifications, un récapitulatif « Tout appliquer » s\'affiche ; s\'il manque une date, un rôle ou un nom sur une ligne, la question '
    + 'apparaît dans le récapitulatif lui-même (ligne laissée vide = ignorée).',
  ['Rajoute comme équipier le 23 avril :\n- P DUPONT\n- J MARTIN\n- L BERNARD', 'Rajoute P DUPONT le 23 comme chef et le 24 comme équipier']],
  ['Rôle par défaut d\'une personne (onglet Extract)', 'Change le rôle utilisé quand vous n\'en précisez pas ; n\'écrit rien dans le planning. '
    + 'Une personne sans rôle connu est mise équipier d\'office : « Plutôt chef » ou « Plutôt chauffeur » corrige d\'un toucher.',
    ['P DUPONT passe chef', 'P DUPONT redevient auto']],
  ['Personne refusée faute de place', 'Note une personne à qui l\'on a dû dire non (soirée complète), par exemple sur WhatsApp : '
    + 'l\'onglet Harmonisation la proposera en premier si une place se libère ; n\'écrit rien dans le planning. Un refus dans le chat '
    + '(« équipe complète », case prise) est noté tout seul.',
  ['Note P DUPONT en attente comme équipier le 13 mars']],
  ['Deux homonymes (même initiale, même nom)', 'Déclarez une abréviation plus longue du prénom, retenue dans l\'onglet Extract. Ensuite, '
    + '« Paul DUPONT », « Pa DUPONT » ou « PA DUPONT » s\'inscrivent tous « Pa DUPONT » (au lieu de « P DUPONT ») ; n\'écrit rien dans le planning.',
  ['Paul DUPONT s\'abrège en Pa DUPONT', 'Pierre DUPONT s\'abrège en Pi DUPONT']],
  ['Se tromper n\'est pas grave', 'Après un envoi, le bouton « ↶ Annuler le dernier envoi » remet les valeurs précédentes (avec un '
    + 'récapitulatif à confirmer).', []],
];

/** Genre d'une action du journal (couleur de l'étiquette). */
function genreAction(action) {
  const a = String(action || '').toUpperCase();
  if (/^AJOUT|REÇUE/.test(a)) return 'ajout';
  if (/SUPPRESSION|ERREUR/.test(a)) return 'suppression';
  if (/ANNULATION/.test(a)) return 'annulation';
  if (/REMPLACEMENT/.test(a)) return 'remplacement';
  if (/ALERTE/.test(a)) return 'alerte';
  if (/ATTENTE|DEMANDÉE|EXPÉDITEUR/.test(a)) return 'info';
  return 'autre';
}

// ---------------------------------------------------------------------
// Identifiants retenus sur l'appareil
// ---------------------------------------------------------------------
function lireAcces() {
  try {
    const a = JSON.parse(localStorage.getItem(CLE_ACCES_PLANNING));
    return a && typeof a.email === 'string' && typeof a.mdp === 'string' && a.email && a.mdp ? a : null;
  } catch { return null; }
}
function retenirAcces(a) { try { localStorage.setItem(CLE_ACCES_PLANNING, JSON.stringify(a)); } catch { /* ignore */ } }
function oublierAcces() { localStorage.removeItem(CLE_ACCES_PLANNING); }

/** Texte d'erreur d'un résultat, quelle qu'en soit la forme ({ok:false,message}, {type:'erreur'}, [{type:'erreur'}]). */
function messageRefus(r) {
  const premier = Array.isArray(r) ? r[0] : r;
  const m = premier && (premier.ok === false || premier.type === 'erreur') ? String(premier.message || '') : '';
  return RE_REFUS.test(m) ? m : '';
}

// ---------------------------------------------------------------------
// L'écran
// ---------------------------------------------------------------------
/** Corps de l'écran du planning pour l'adresse /exec donnée. `emailCompte` : e-mail du compte de la carte (proposé) ;
 *  `nomDuCompte(email)` : nom affiché d'un compte de la carte (journaux), '' si inconnu. */
export function ecranPlanningNatif(adresse, { emailCompte = '', nomDuCompte = () => '' } = {}) {
  let acces = lireAcces();
  let vue = 'modifs';
  let restaurations = []; // ce que « ↶ Annuler le dernier envoi » défait
  let file = []; let indexFile = 0; // confirmations (remplacement, équipe pleine), une à la fois
  let fileClarifications = Promise.resolve(); let clarificationsEnCours = 0;
  let envoiEnCours = false;
  let minuterieAlertes = null;
  let planningCharge = false;

  // ----- appel du moteur -----
  let ecritures = 0; // modifications envoyées depuis l'ouverture
  async function appeler(fonction, ...args) {
    const a = fonction === 'verifierAcces' ? null : acces;
    if (fonction !== 'verifierAcces' && !a) { afficherConnexion(); throw new Error('Connexion au planning nécessaire.'); }
    const suivi = MUETS.test(fonction) ? null : demarrerProgression(fonction, fonction === 'verifierAcces' ? [] : args);
    let reussi = false;
    try {
      const resultat = await appelBrut(fonction, a, args);
      reussi = true;
      if (ECRITURES.test(fonction)) ecritures++;
      return resultat;
    } finally { if (suivi) terminerProgression(suivi, reussi); }
  }
  async function appelBrut(fonction, a, args) {
    let reponse;
    try {
      reponse = await fetch(adresse, { method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'follow',
        body: JSON.stringify({ fonction, arguments: a ? [a.email, a.mdp, ...args] : args }) });
    } catch {
      throw new Error('Le planning ne répond pas. Vérifiez le réseau. Si cela continue, la mise à jour de l\'application '
        + 'de planning n\'est peut-être pas encore en service : utilisez « Tout le planning » ou « ↗ Plein écran ».');
    }
    let json;
    try { json = await reponse.json(); } catch {
      throw new Error('Réponse illisible du planning : la mise à jour de l\'application de planning n\'est peut-être pas '
        + 'encore en service. Utilisez « Tout le planning » ou « ↗ Plein écran ».');
    }
    if (!json || json.ok !== true) throw new Error(json?.erreur || 'Erreur du planning.');
    const refus = messageRefus(json.resultat);
    if (refus && fonction !== 'verifierAcces') { surRefus(refus); throw new Error(refus); }
    return json.resultat;
  }

  // ----- barre d'avancement de chaque action (sauf traitements par lots, qui ont la leur) -----
  const remplissageG = el('div', { class: 'remplissage-progression' });
  const libelleG = el('strong', { class: 'libelle-progression' });
  const etapeG = el('p', { class: 'etape-progression doux' });
  const pucesG = el('div', { class: 'pastilles-progression' });
  const detailG = el('p', { class: 'doux detail-progression' });
  const barreG = el('div', { class: 'progression-planning', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100',
    'aria-label': 'Avancement', hidden: true }, el('div', { class: 'piste-progression' }, remplissageG), libelleG, etapeG, pucesG, detailG);
  const enCours = new Set();
  let total = 0; let faits = 0; let minuterieG = null; let masquage = null; let clePuces = '';
  function rafraichir() {
    const maintenant = Date.now();
    let somme = faits; let principal = null;
    for (const x of enCours) { somme += (Math.min(1, (maintenant - x.debut) / x.attendu) * PLAFOND) / 100; principal ||= x; }
    const fini = !principal;
    const pct = fini ? 100 : Math.min(PLAFOND, Math.floor((somme / Math.max(1, total)) * 100));
    const ratio = principal ? (maintenant - principal.debut) / principal.attendu : 1;
    const depasse = !fini && ratio > 1;
    remplissageG.style.width = `${pct}%`;
    remplissageG.classList.toggle('attente', depasse);
    const titre = fini ? 'Terminé' : principal.action.libelle;
    let idx = -1; let texte = '';
    if (!fini && depasse) texte = `Plus long que d'habitude — en attente de la réponse du planning (${Math.round((maintenant - principal.debut) / 1000)} s)`;
    else if (!fini) {
      const etapes = principal.action.etapes;
      idx = etapeCourante(etapes, ratio);
      texte = `${etapes.length > 1 ? `Étape ${idx + 1}/${etapes.length} · ` : ''}${etapes[idx][1]}…`;
    }
    libelleG.textContent = `${titre}${total > 1 ? ` · action ${Math.min(faits + 1, total)}/${total}` : ''}${fini ? '' : ` — ${pct} %`}`;
    etapeG.textContent = texte;
    detailG.textContent = principal?.detail || '';
    const cle = fini ? 'fini' : `${principal.fn}#${idx}`;
    if (cle !== clePuces) {
      clePuces = cle;
      if (fini) for (const p of pucesG.children) { p.className = 'pastille-etape faite'; p.firstChild.textContent = '✓ '; }
      else vider(pucesG).append(...pastilles(principal.action.etapes.map((e) => e[0]), idx));
    }
    barreG.setAttribute('aria-valuenow', String(pct));
    barreG.setAttribute('aria-valuetext', fini ? 'Terminé' : `${titre} — ${texte}`);
  }
  function demarrerProgression(fn, args) {
    const poids = POIDS[fn] ? Math.max(1, POIDS[fn](args) || 1) : 1;
    const action = ACTIONS[fn] || { libelle: 'Traitement', etapes: [['Planning', 'Traitement par le planning', 1]] };
    let detail = '';
    try { detail = action.detail ? action.detail(args) || '' : ''; } catch { /* ignore */ }
    const x = { fn, poids, debut: Date.now(), attendu: dureeAttendue(fn, poids), action, detail };
    if (masquage) { clearTimeout(masquage); masquage = null; }
    if (!enCours.size && barreG.hidden) { total = 0; faits = 0; }
    enCours.add(x); total++;
    barreG.hidden = false;
    minuterieG ||= setInterval(rafraichir, 100);
    rafraichir();
    return x;
  }
  function terminerProgression(x, reussi) {
    if (!enCours.delete(x)) return;
    faits++;
    if (reussi) retenirDuree(x.fn, Date.now() - x.debut, x.poids);
    rafraichir();
    if (!enCours.size) {
      clearInterval(minuterieG); minuterieG = null;
      masquage = setTimeout(() => { masquage = null; barreG.hidden = true; total = 0; faits = 0; clePuces = ''; }, 400);
    }
  }

  function surRefus(message) {
    if (RE_OUBLIER.test(message)) { oublierAcces(); acces = null; }
    afficherConnexion(message);
  }

  // ----- structure -----
  const boutonsOnglets = {};
  // Barre d'onglets comme l'application Google sur téléphone : icône et mot court, en bas de l'écran (en haut sur un
  // grand écran, style.css), défilante si elle ne tient pas ; le nom complet est lu par les lecteurs d'écran.
  const onglet = (cle, icone, court, complet) => (boutonsOnglets[cle] = el('button', { type: 'button', class: 'onglet-planning',
    role: 'tab', 'aria-selected': 'false', 'aria-label': complet || court, title: complet || court, dataset: { vue: cle },
    onclick: () => montrer(cle) }, el('span', { class: 'icone-onglet', 'aria-hidden': 'true', text: icone }),
  el('span', { class: 'libelle-onglet', text: court })));
  const nav = el('nav', { class: 'onglets-planning', role: 'tablist', 'aria-label': 'Planning' },
    onglet('modifs', '✏️', 'Modifs', 'Modifications'), onglet('planning', '📅', 'Planning'), onglet('mail', '📧', 'Mail', 'Mail du mois'),
    onglet('relance', '📢', 'Relance'), onglet('generateur', '🗓️', 'Générer', 'Générateur'), onglet('journal', '📋', 'Journal'),
    onglet('classement', '🏆', 'Classement'), onglet('harmonisation', '⚖️', 'Harmo', 'Harmonisation'),
    onglet('complet', '🧰', 'Tout', 'Tout le planning'));
  // Pastille : un mois ouvert depuis 7 jours attend d'être harmonisé (getAlertesEquipe, champ harmoniser)
  const pastilleHarmo = el('span', { class: 'pastille-harmo', hidden: true, 'aria-hidden': 'true' });
  boutonsOnglets.harmonisation.append(pastilleHarmo);
  let moisAHarmoniser = []; let rappelHarmo = () => {};
  const ligneCompte = el('div', { class: 'compte-planning' });
  const menuCompte = el('div', { class: 'menu-compte-planning', role: 'dialog', 'aria-label': 'Compte du planning', hidden: true },
    ligneCompte);
  const boutonCompte = el('button', { type: 'button', class: 'icone bouton-compte-planning', 'aria-label': 'Compte du planning',
    title: 'Compte du planning', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', text: '👤', onclick: (ev) => {
      ev.stopPropagation(); menuCompte.hidden = !menuCompte.hidden; boutonCompte.setAttribute('aria-expanded', String(!menuCompte.hidden));
    } });
  document.addEventListener('click', (ev) => {
    if (!menuCompte.hidden && !menuCompte.contains(ev.target)) { menuCompte.hidden = true; boutonCompte.setAttribute('aria-expanded', 'false'); }
  });
  const connexion = el('div', { class: 'connexion-planning' });

  // Modifications
  const alertes = el('div', { class: 'alertes-planning', 'aria-live': 'polite' });
  const fil = el('div', { class: 'fil-planning', role: 'log', 'aria-live': 'polite', 'aria-label': 'Échanges avec le planning' });
  const zoneActions = el('div', { class: 'actions-planning' });
  const saisie = el('textarea', { id: 'saisie-planning', rows: '2', 'aria-label': 'Votre demande au planning',
    placeholder: 'Ex. : Rajoute Dupont comme chef le 23 avril', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off',
    spellcheck: 'false', 'aria-autocomplete': 'list', 'aria-controls': 'suggestions-planning' });
  const envoyer = el('button', { type: 'submit', class: 'envoyer-planning', text: 'Envoyer ↑' });
  const annulerEnvoi = el('button', { type: 'button', class: 'secondaire annuler-envoi', text: '↶ Annuler',
    'aria-label': 'Annuler le dernier envoi', title: 'Annuler le dernier envoi', onclick: () => proposerAnnulation() });
  const listeSuggestions = el('div', { id: 'suggestions-planning', class: 'suggestions-planning', role: 'listbox',
    'aria-label': 'Suggestions (noms, verbes, mois)', hidden: true });
  const listeHistorique = el('div', { class: 'historique-planning', role: 'menu', 'aria-label': 'Demandes précédentes', hidden: true });
  const boutonHistorique = el('button', { type: 'button', class: 'secondaire bouton-historique', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
    'aria-label': 'Historique des demandes', title: 'Historique des demandes',
    text: '⏱', onclick: (ev) => { ev.stopPropagation(); basculerHistorique(); } });
  const formulaire = el('form', { class: 'saisie-planning' }, listeSuggestions, listeHistorique, saisie,
    el('div', { class: 'boutons-saisie' }, boutonHistorique, annulerEnvoi, envoyer));
  const compteurMessages = el('span', { class: 'compte-messages doux', text: '0 message' });
  const badgeChoix = el('span', { class: 'badge-choix', hidden: true });
  const enteteFil = el('div', { class: 'entete-fil' }, el('span', {}, compteurMessages, badgeChoix),
    el('span', { class: 'boutons-entete-fil' },
      el('button', { type: 'button', class: 'discret ouvrir-aide', 'aria-haspopup': 'dialog', text: '? Aide', onclick: () => ouvrirAide() }),
      el('button', { type: 'button', class: 'discret effacer-fil', text: '🗑 Effacer', 'aria-label': 'Effacer la conversation',
        onclick: () => effacerFil() })));
  const basFil = el('button', { type: 'button', class: 'bas-fil', 'aria-label': 'Aller au dernier message', title: 'Aller au dernier message',
    text: '↓', hidden: true, onclick: () => fil.scrollTo({ top: fil.scrollHeight, behavior: 'smooth' }) });
  fil.addEventListener('scroll', () => {
    basFil.hidden = !nbMessages || fil.scrollTop + fil.clientHeight > fil.scrollHeight - 80;
  }, { passive: true });
  const vueModifs = el('section', { class: 'vue-planning vue-modifs', hidden: true }, alertes, enteteFil,
    el('div', { class: 'zone-fil' }, fil, basFil), zoneActions, formulaire);

  // Planning
  const periode = el('select', { id: 'periode-planning', 'aria-label': 'Période affichée' },
    PERIODES.map((n) => el('option', { value: String(n), text: `${n} prochains jours`, selected: n === 21 })));
  const actualiser = el('button', { type: 'button', class: 'icone actualiser-planning', 'aria-label': 'Actualiser le planning',
    title: 'Actualiser', text: '↻', onclick: () => chargerPlanning() });
  periode.addEventListener('change', () => chargerPlanning());
  const listeJours = el('div', { class: 'jours-planning' });
  let seulementIncompletes = false; let dernierPlanning = null; // [résultat, ancien] : redessiné par la case
  const vuePlanning = el('section', { class: 'vue-planning vue-jours', hidden: true },
    el('div', { class: 'outils-planning' }, periode, actualiser), listeJours);

  // L'application Google complète (Mail du mois, Générateur, Relance, Journal…), dans un cadre chargé au premier clic
  const vueComplete = el('section', { class: 'vue-planning vue-complete', hidden: true });

  const vueMail = el('section', { class: 'vue-planning vue-mail', hidden: true });
  const vueRelance = el('section', { class: 'vue-planning vue-relance', hidden: true });
  const vueGenerateur = el('section', { class: 'vue-planning vue-generateur', hidden: true });
  const vueJournal = el('section', { class: 'vue-planning vue-journal', hidden: true });
  const vueClassement = el('section', { class: 'vue-planning vue-classement', hidden: true });
  const vueHarmonisation = el('section', { class: 'vue-planning vue-harmonisation', hidden: true });
  const VUES = { modifs: vueModifs, planning: vuePlanning, mail: vueMail, relance: vueRelance, generateur: vueGenerateur,
    journal: vueJournal, classement: vueClassement, harmonisation: vueHarmonisation, complet: vueComplete };
  const cacherVues = () => { for (const v of Object.values(VUES)) v.hidden = true; };

  const aide = el('div', { class: 'aide-planning', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Aide : formulations comprises', hidden: true,
    onclick: (ev) => { if (ev.target === aide) fermerAide(); } },
  el('div', { class: 'boite-aide' },
    el('div', { class: 'entete-aide' }, el('h3', { text: 'Que puis-je écrire ?' }),
      el('button', { type: 'button', class: 'icone fermer-aide', 'aria-label': 'Fermer l\'aide', text: '✕', onclick: () => fermerAide() })),
    el('p', { class: 'doux', text: 'Touchez un exemple pour le reprendre dans le champ de saisie.' }),
    // une rubrique ouverte à la fois : la liste entière tient à l'écran
    AIDE.map(([titre, texte, exemples], i) => el('details', { class: 'categorie-aide', open: i === 0, ontoggle: (ev) => {
      if (ev.target.open) aide.querySelectorAll('.categorie-aide[open]').forEach((d) => { if (d !== ev.target) d.open = false; });
    } }, el('summary', { text: titre }),
    texte ? el('p', { class: 'doux', text: texte }) : null,
    exemples.map((ex) => el('button', { type: 'button', class: 'exemple-accueil exemple-aide',
      onclick: () => { fermerAide(); montrer('modifs'); remplirSaisie(ex); } },
    el('span', { class: 'fleche-exemple', 'aria-hidden': 'true', text: '↳' }), el('span', { class: 'texte-exemple', text: ex })))))));
  aide.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); fermerAide(); } });
  function ouvrirAide() { aide.hidden = false; aide.querySelector('.fermer-aide').focus(); }
  function fermerAide() { aide.hidden = true; }

  const racine = el('div', { class: 'planning-natif' }, barreG, connexion, ...Object.values(VUES), nav, aide, menuCompte);
  racine.boutonsEntete = [boutonCompte]; // placés par admin.js dans la barre du haut, à côté de ✎, ↗ et ✕

  // ----- navigation -----
  function montrer(cle) {
    vue = cle;
    for (const [k, b] of Object.entries(boutonsOnglets)) b.setAttribute('aria-selected', String(k === cle));
    // Barre d'onglets défilante sur téléphone : l'onglet choisi reste visible.
    boutonsOnglets[cle]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    cacherVues();
    if (cle === 'complet') {
      connexion.hidden = true; vueComplete.hidden = false;
      if (!vueComplete.firstChild) {
        vueComplete.append(el('iframe', { src: adresse, title: 'Planning des maraudes (application complète)',
          allow: 'clipboard-write', referrerpolicy: 'no-referrer' }));
      }
      majCompte();
      return;
    }
    if (!acces) { afficherConnexion(); return; }
    connexion.hidden = true;
    VUES[cle].hidden = false;
    majCompte();
    if (cle === 'modifs') { if (!fil.firstChild) accueilFil(); chargerAlertes(); if (!nomsCharges) chargerNoms(); }
    if (cle === 'planning' && !planningCharge) chargerPlanning();
    if (cle === 'mail' && !vueMail.firstChild) vueMail.append(formulaireMail());
    if (cle === 'relance' && !vueRelance.firstChild) vueRelance.append(formulaireRelance());
    if (cle === 'generateur' && !vueGenerateur.firstChild) vueGenerateur.append(formulaireGenerateur());
    if (cle === 'journal' && !vueJournal.firstChild) { const j = ecranJournal(); vueJournal.append(j); j.charger(); }
    if (cle === 'classement') { if (!vueClassement.firstChild) vueClassement.append(ecranClassement()); vueClassement.firstChild.charger(); }
    if (cle === 'harmonisation' && !vueHarmonisation.firstChild) vueHarmonisation.append(ecranHarmonisation());
  }

  function majCompte() {
    vider(ligneCompte);
    boutonCompte.hidden = !acces;
    if (!acces) { menuCompte.hidden = true; return; }
    ligneCompte.append(el('p', { class: 'doux', text: `Connecté au planning : ${acces.email}` }),
      el('button', { type: 'button', class: 'secondaire deconnexion-planning', text: 'Se déconnecter du planning', onclick: () => {
        menuCompte.hidden = true;
        effacerPlanningAppareil(); // accès, historique, noms, planning et journal gardés sur l'appareil
        acces = null; restaurations = []; vider(fil); vider(alertes); vider(zoneActions); vider(listeJours);
        vider(vueMail); vider(vueRelance); vider(vueGenerateur); vider(vueJournal); vider(vueClassement); vider(vueHarmonisation);
        journal = null; journaux = {}; genreJournal = 'modifs'; dernierPlanning = null; majRappelHarmo([]);
        planningCharge = false; historique = []; noms = []; nomsCharges = false; durees = null;
        nbMessages = 0; nbChoix = 0; majCompteurs();
        toast('Déconnecté du planning sur cet appareil.', 'ok');
        afficherConnexion();
      } }));
  }

  // ----- connexion -----
  function afficherConnexion(message = '') {
    cacherVues();
    if (vue === 'complet') { vue = 'modifs'; for (const [k, b] of Object.entries(boutonsOnglets)) b.setAttribute('aria-selected', String(k === 'modifs')); }
    majCompte();
    const email = el('input', { type: 'email', id: 'email-planning', name: 'email', required: true, autocomplete: 'username',
      value: lireAcces()?.email || emailCompte || '' });
    const mdp = el('input', { type: 'password', id: 'mdp-planning', name: 'mdp', required: true, autocomplete: 'current-password' });
    const erreur = el('p', { class: 'message erreur', role: 'alert', hidden: !message, text: message });
    const bouton = el('button', { type: 'submit', text: 'Se connecter au planning' });
    const form = el('form', { class: 'formulaire-planning' },
      el('p', { text: 'Le planning garde sa propre connexion : l\'e-mail autorisé et le mot de passe de l\'application de planning.' }),
      el('p', { class: 'doux', text: 'Ils sont retenus sur cet appareil, et effacés quand vous vous déconnectez de la carte '
        + 'ou touchez « Se déconnecter du planning ».' }),
      el('label', { for: 'email-planning', text: 'E-mail' }), email,
      el('label', { for: 'mdp-planning', text: 'Mot de passe du planning' }), mdp, erreur,
      el('div', { class: 'rangee-boutons' }, bouton));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const essai = { email: email.value.trim(), mdp: mdp.value };
      if (!essai.email || !essai.mdp) return;
      bouton.disabled = true; bouton.textContent = '⏳ Vérification…'; erreur.hidden = true;
      try {
        const r = await appeler('verifierAcces', essai.email, essai.mdp);
        if (!r || r.ok !== true) throw new Error(r?.message || 'Accès refusé.');
        acces = essai; retenirAcces(essai);
        reveiller(true);
        toast('Connecté au planning.', 'ok');
        montrer(vue === 'complet' ? 'modifs' : vue);
      } catch (e) {
        erreur.textContent = e.message; erreur.hidden = false;
        bouton.disabled = false; bouton.textContent = 'Se connecter au planning';
      }
    });
    vider(connexion).append(form);
    connexion.hidden = false;
    (email.value ? mdp : email).focus();
  }

  // ----- bulles -----
  const TITRES = { moi: 'Vous', question: '❓ Question', warn: '⚠️ Attention', err: '⚠️ Erreur', recap: '📋 Récapitulatif',
    alerte: '🔍 Vérification', ok: 'Planning' };
  let nbMessages = 0; let nbChoix = 0; // compteurs de l'en-tête (« 3 messages », « 1 choix en attente »)
  function majCompteurs() {
    compteurMessages.textContent = `${nbMessages} message${nbMessages > 1 ? 's' : ''}`;
    badgeChoix.hidden = !nbChoix;
    badgeChoix.textContent = `${nbChoix} choix en attente`;
  }
  function bulle(type, ...contenu) {
    fil.querySelector('.accueil-fil')?.remove();
    while (fil.children.length >= MAX_BULLES) fil.firstChild.remove();
    const b = el('div', { class: `bulle-planning ${type}` }, el('div', { class: 'role-bulle', text: TITRES[type] || 'Planning' }),
      ...contenu);
    fil.append(b);
    nbMessages++; majCompteurs();
    requestAnimationFrame(() => b.scrollIntoView({ block: 'end' }));
    return b;
  }
  const statut = (cls, ...contenu) => el('div', { class: `statut-planning ${cls}` }, ...contenu);
  /** Remplace les boutons d'une bulle par un état (« Application… », « ✓ … », « — Annulé — »). */
  const remplacer = (zone, ...contenu) => vider(zone).append(...contenu);

  /** Accueil du fil (retiré au premier message) : exemples à toucher, comme l'application Google. */
  function accueilFil() {
    fil.append(el('div', { class: 'accueil-fil' },
      el('div', { class: 'icone-accueil', 'aria-hidden': 'true', text: '✏️' }),
      el('p', { class: 'titre-accueil', text: 'Prêt à modifier' }),
      el('p', { class: 'doux', text: 'Écrivez votre demande dans le champ ci-dessous, ou touchez un exemple et complétez ce qui est '
        + 'entre crochets (ex. : Rajoute Dupont comme chef le 23 avril).' }),
      el('div', { class: 'exemples-accueil' }, EXEMPLES_ACCUEIL.map((ex) => el('button', { type: 'button', class: 'exemple-accueil',
        onclick: () => remplirSaisie(ex) }, el('span', { class: 'fleche-exemple', 'aria-hidden': 'true', text: '↳' }), ex))),
      el('p', { class: 'doux', text: 'Plusieurs modifications : tirets ou sauts de ligne. Commencez par « De: P NOM » pour les formules '
        + '« Je peux… », « Je prends… », « Dispo… ». Un message reçu (WhatsApp, mail) peut aussi être collé tel quel. Toutes les '
        + 'formulations : « ? Aide ».' })));
  }
  /** Met un texte dans la saisie ; le premier [crochet] est sélectionné, prêt à être remplacé. */
  function remplirSaisie(texte) {
    saisie.value = texte;
    ajusterHauteur();
    saisie.focus();
    const debut = texte.indexOf('['); const fin = texte.indexOf(']', debut);
    if (debut >= 0 && fin > debut) saisie.setSelectionRange(debut, fin + 1);
    else saisie.setSelectionRange(texte.length, texte.length);
  }
  /** Prépare « Rajoute … comme chef le 19/12/2026 » dans le chat, curseur à la place du nom ; rien n'est envoyé. */
  function preparerInscription(role, date) {
    montrer('modifs');
    const debut = 'Rajoute ';
    remplirSaisie(`${debut} comme ${role} le ${dateChiffres(date)}`);
    saisie.setSelectionRange(debut.length, debut.length);
  }
  function effacerFil() {
    vider(fil); vider(zoneActions);
    file = []; indexFile = 0; nbMessages = 0; nbChoix = 0; majCompteurs();
    accueilFil();
  }

  // ----- envoi -----
  formulaire.addEventListener('submit', (ev) => { ev.preventDefault(); envoyerTexte(saisie.value); });

  // ----- suggestions pendant la frappe -----
  let noms = []; let nomsCharges = false; // [{ nom, norm }] : maraudeurs de l'onglet Extract
  const definirNoms = (liste) => {
    noms = (Array.isArray(liste) ? liste : []).filter((n) => typeof n === 'string' && n.trim()).map((n) => ({ nom: n.trim(), norm: normaliser(n) }));
  };
  /** Noms de l'appareil tout de suite, puis ceux du planning (relus après une extraction ou une abréviation). */
  async function chargerNoms() {
    nomsCharges = true;
    if (!noms.length) definirNoms(lireLocal(CLE_NOMS));
    try {
      const res = await appeler('getNomsMaraudeurs');
      if (res?.ok) { definirNoms(res.noms); ecrireLocal(CLE_NOMS, res.noms || []); }
    } catch { /* les suggestions sont un plus */ }
  }
  let sugg = null; // { debut, fin, items, index }
  let ignorerSaisie = false;
  function fermerSuggestions() { sugg = null; listeSuggestions.hidden = true; vider(listeSuggestions); saisie.removeAttribute('aria-activedescendant'); }
  function majSuggestions() {
    if (document.activeElement !== saisie || saisie.selectionStart !== saisie.selectionEnd) { fermerSuggestions(); return; }
    const res = suggestions(saisie.value, saisie.selectionStart, noms);
    if (!res) { fermerSuggestions(); return; }
    const cle = `${res.items.join('|')}#${res.debut}`;
    if (sugg?.cle === cle) { sugg.fin = saisie.selectionStart; return; }
    sugg = { ...res, fin: saisie.selectionStart, index: -1, cle };
    vider(listeSuggestions).append(...res.items.map((item, i) => el('button', { type: 'button', tabindex: '-1', role: 'option',
      id: `suggestion-planning-${i}`, class: 'suggestion', 'aria-selected': 'false', text: item, onclick: () => insererSuggestion(i) })),
    el('p', { class: 'doux aide-suggestions', text: 'Touchez pour insérer · Tab : insérer · ↑↓ : choisir · Échap : fermer' }));
    listeSuggestions.hidden = false;
  }
  function choisirSuggestion(i) {
    sugg.index = i;
    listeSuggestions.querySelectorAll('.suggestion').forEach((b, n) => b.setAttribute('aria-selected', String(n === i)));
    saisie.setAttribute('aria-activedescendant', `suggestion-planning-${i}`);
  }
  function insererSuggestion(i) {
    if (!sugg?.items[i]) return;
    const { debut, fin, items } = sugg;
    const v = saisie.value;
    const apres = v.slice(fin).replace(/^[^\s;,:\u2022()]+/, ''); // reste du mot en cours remplacé
    const espace = /^[ \t]/.test(apres) ? '' : ' ';
    saisie.value = v.slice(0, debut) + items[i] + espace + apres;
    const pos = debut + items[i].length + espace.length;
    fermerSuggestions();
    saisie.focus();
    saisie.setSelectionRange(pos, pos);
    ignorerSaisie = true;
    saisie.dispatchEvent(new Event('input', { bubbles: true }));
  }
  listeSuggestions.addEventListener('mousedown', (ev) => ev.preventDefault()); // garder le clavier ouvert
  let image = null;
  saisie.addEventListener('input', () => {
    ajusterHauteur();
    if (ignorerSaisie) { ignorerSaisie = false; return; }
    if (image) return;
    image = requestAnimationFrame(() => { image = null; majSuggestions(); });
  });
  saisie.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== saisie) fermerSuggestions(); }, 150));
  function ajusterHauteur() {
    saisie.style.height = 'auto';
    saisie.style.height = `${Math.min(saisie.scrollHeight + 2, 200)}px`;
  }

  // ----- historique des demandes (20 dernières, sur l'appareil) -----
  let historique = [];
  try { historique = JSON.parse(localStorage.getItem(CLE_HISTORIQUE)) || []; } catch { historique = []; }
  let positionHistorique = -1;
  function ajouterHistorique(msg) {
    historique = [msg, ...historique.filter((m) => m !== msg)].slice(0, HISTORIQUE_MAX);
    try { localStorage.setItem(CLE_HISTORIQUE, JSON.stringify(historique)); } catch { /* ignore */ }
  }
  const fermerHistorique = () => { listeHistorique.hidden = true; boutonHistorique.setAttribute('aria-expanded', 'false'); };
  function basculerHistorique() {
    if (!listeHistorique.hidden) { fermerHistorique(); return; }
    fermerSuggestions();
    vider(listeHistorique).append(...(historique.length ? historique.map((m) => el('button', { type: 'button', role: 'menuitem',
      class: 'demande-historique', title: m, text: m.replace(/\n/g, ' · '), onclick: () => { fermerHistorique(); remplirSaisie(m); } }))
      : [el('p', { class: 'doux', text: 'Aucune demande précédente.' })]));
    listeHistorique.hidden = false;
    boutonHistorique.setAttribute('aria-expanded', 'true');
    setTimeout(() => document.addEventListener('click', fermerHistorique, { once: true }), 0);
  }

  // ----- clavier : suggestions d'abord, puis envoi et historique -----
  const ordinateur = () => window.matchMedia?.('(pointer: fine)').matches; // sur téléphone, Entrée = retour à la ligne
  saisie.addEventListener('keydown', (ev) => {
    if (ev.isComposing) return;
    if (sugg && !listeSuggestions.hidden) {
      const n = sugg.items.length;
      let gere = true;
      if (ev.key === 'ArrowDown') choisirSuggestion((sugg.index + 1) % n);
      else if (ev.key === 'ArrowUp') choisirSuggestion(sugg.index <= 0 ? n - 1 : sugg.index - 1);
      else if (ev.key === 'Tab' && !ev.shiftKey) insererSuggestion(Math.max(0, sugg.index));
      else if (ev.key === 'Enter' && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && sugg.index >= 0) insererSuggestion(sugg.index);
      else if (ev.key === 'Escape') fermerSuggestions();
      else {
        gere = false;
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Enter'].includes(ev.key)) fermerSuggestions();
      }
      if (gere) { ev.preventDefault(); ev.stopPropagation(); return; }
    }
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey || (!ev.shiftKey && ordinateur()))) { ev.preventDefault(); envoyerTexte(saisie.value); return; }
    if (ev.key === 'ArrowUp' && saisie.value === '' && historique.length) {
      ev.preventDefault();
      positionHistorique = Math.max(0, Math.min(positionHistorique + 1, historique.length - 1));
      saisie.value = historique[positionHistorique] || ''; ajusterHauteur();
      return;
    }
    if (ev.key === 'ArrowDown' && positionHistorique >= 0) {
      ev.preventDefault();
      positionHistorique--;
      saisie.value = positionHistorique < 0 ? '' : historique[positionHistorique] || ''; ajusterHauteur();
      return;
    }
    if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') positionHistorique = -1;
  });

  async function envoyerTexte(texte) {
    const msg = String(texte || '').trim();
    if (!msg || envoiEnCours) return;
    envoiEnCours = true;
    restaurations = []; file = []; indexFile = 0; vider(zoneActions);
    ajouterHistorique(msg); positionHistorique = -1; fermerSuggestions(); fermerHistorique();
    saisie.value = ''; ajusterHauteur();
    envoyer.disabled = true; envoyer.textContent = '⏳ Envoi…';
    bulle('moi', el('p', { class: 'texte-envoye', text: msg }));
    const attente = bulle('ok', statut('info', '⏳ Analyse en cours…'));
    try {
      traiter(await appeler('traiterRequetes', msg));
      if (/s\W*abr[eéèê]ge/i.test(msg)) chargerNoms(); // nouvelle abréviation : suggestions à jour
    } catch (e) {
      bulle('err', el('p', { text: e.message }));
    } finally {
      attente.remove();
      envoiEnCours = false; envoyer.disabled = false; envoyer.textContent = 'Envoyer ↑';
    }
  }

  function retenir(r) {
    if (r?.restauration) restaurations.push(r.restauration);
    if (Array.isArray(r?.restaurations)) restaurations.push(...r.restaurations);
  }

  function traiter(resultats) {
    for (const r of [].concat(resultats || [])) {
      if (!r) continue;
      if (r.type === 'succes') {
        bulle('ok', htmlSur(r.message));
        toast('✓ Modification appliquée', 'ok');
        retenir(r);
        if (r.remplacement) afficherRemplacement(r.remplacement);
        if (r.relanceDesistement) afficherRelanceDesistement(r.relanceDesistement);
        planifierAlertes();
      } else if (r.type === 'erreur') bulle('err', el('p', { text: enClair(r.message || 'Erreur.') }));
      else if (r.type === 'info') bulle('warn', htmlSur(r.message));
      else if (r.type === 'clarification') afficherClarification(r);
      else if (r.type === 'recap') afficherRecap(r);
      else if (r.type === 'alerte_doublon' || r.type === 'alerte_similarite') afficherAlerte(r);
      else if (r.type === 'choix_role_implicite') afficherChoix(r);
      else if (r.type === 'confirmation_remplacement' || r.type === 'confirmation_equipe_pleine') file.push(r);
      else if (r.message) bulle('ok', htmlSur(r.message));
    }
    if (file.length > indexFile) afficherPendante();
  }

  /** Suite d'une action (alerte, choix de rôle) : nouveau choix, confirmation, erreur ou succès. */
  async function agir(zone, appel) {
    remplacer(zone, statut('info', '⏳ Application…'));
    try {
      const res = await appel();
      if (res?.type === 'choix_role_implicite') { remplacer(zone, statut('info', '→ Nouveau choix requis…')); afficherChoix(res); }
      else if (res?.type === 'confirmation_remplacement' || res?.type === 'confirmation_equipe_pleine') {
        remplacer(zone, statut('info', '→ Confirmation requise…'));
        file.push(res); afficherPendante();
      } else if (res?.type === 'erreur') remplacer(zone, statut('err', '⚠️ ', res.message || 'Erreur.'));
      else {
        remplacer(zone, statut('ok', htmlSur(res?.message || '✓ Appliqué')));
        toast('✓ Modification appliquée', 'ok');
        retenir(res);
        if (res?.remplacement) afficherRemplacement(res.remplacement);
        if (res?.relanceDesistement) afficherRelanceDesistement(res.relanceDesistement);
        planifierAlertes();
      }
    } catch (e) { remplacer(zone, statut('err', '⚠️ ', e.message)); }
  }

  const listeEquipe = (equipe) => equipe && el('div', { class: 'equipe-planning' }, ROLES_EQUIPE.map(([cle, libelle]) =>
    el('div', { class: 'membre-planning' }, el('span', { class: 'role-membre', text: libelle }),
      el('span', { text: String(equipe[cle] ?? '').trim() || '—' }))));

  function afficherRemplacement(rempl) {
    const zone = el('div', { class: 'boutons-bulle' }, (rempl.suggestions || []).map((s) =>
      el('button', { type: 'button', class: 'secondaire', text: enClair(s.label), onclick: () => {
        if (envoiEnCours) return;
        zone.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        envoyerTexte(s.commande);
      } })));
    bulle('warn', htmlSur(rempl.avis), zone);
  }

  /** Désistement d'un chef ou d'un chauffeur sans relais, ou du seul équipier : message à copier dans le groupe WhatsApp du rôle. */
  function afficherRelanceDesistement(rel) {
    const groupe = { chef: 'chefs', chauffeur: 'chauffeurs' }[rel.role] || 'équipiers';
    bulle('warn', el('p', {}, el('strong', { text: `📢 Message de relance — groupe des ${groupe}` })),
      el('div', { class: 'texte-relance relance-desistement', text: String(rel.texte || '') }),
      el('div', { class: 'boutons-bulle' }, el('button', { type: 'button', class: 'secondaire copier-desistement',
        text: '📋 Copier pour WhatsApp', onclick: () => copier(String(rel.texte || '')) })));
  }

  function afficherAlerte(r) {
    const parsed = JSON.stringify(r.parsed);
    const zone = el('div', { class: 'boutons-bulle' });
    const annuler = el('button', { type: 'button', class: 'secondaire', text: 'Annuler',
      onclick: () => remplacer(zone, statut('info', '— Annulé —')) });
    if (r.type === 'alerte_similarite' && r.suggestion) {
      zone.append(
        el('button', { type: 'button', text: `Oui, c'est ${r.suggestion}`,
          onclick: () => agir(zone, () => appeler('appliquerAvecNomCorrige', parsed, r.suggestion)) }),
        el('button', { type: 'button', class: 'danger', text: `Non, c'est bien ${r.parsed?.nom || 'le nom écrit'}`,
          onclick: () => agir(zone, () => appeler('appliquerSansAlerte', parsed)) }),
        annuler);
    } else {
      zone.append(el('button', { type: 'button', class: 'danger', text: 'Oui, confirmer l\'ajout',
        onclick: () => agir(zone, () => appeler('appliquerSansAlerte', parsed)) }), annuler);
    }
    bulle('alerte', htmlSur(r.message), zone);
  }

  function afficherChoix(r) {
    const parsed = JSON.stringify(r.parsed);
    let resolu = false;
    nbChoix++; // « N choix en attente » dans l'en-tête, jusqu'à la réponse
    const resoudre = () => { if (!resolu) { resolu = true; nbChoix = Math.max(0, nbChoix - 1); majCompteurs(); } };
    const zone = el('div', { class: 'boutons-bulle' }, (r.options || []).map((o) => el('button', { type: 'button',
      class: o.action === 'annuler' ? 'secondaire' : /^remplacer/.test(o.action) ? 'danger' : '', text: enClair(o.label),
      onclick: () => { resoudre(); return o.action === 'annuler' ? remplacer(zone, statut('info', '— Annulé —'))
        : agir(zone, () => appeler('appliquerAvecRoleChoisi', parsed, o.action)); } })));
    bulle('alerte', htmlSur(r.message), listeEquipe(r.equipe), zone);
  }

  const EXEMPLES = { date: 'ex. : le 23 avril, demain, du 23 au 27 avril', role: 'ex. : chef, chauffeur, équipier 2',
    nom: 'ex. : Dupont, JF Martin' };

  function afficherClarification(r) {
    const reponse = el('input', { type: 'text', class: 'reponse-planning', autocomplete: 'off', placeholder: EXEMPLES[r.champ] || '',
      'aria-label': 'Votre précision' });
    const options = (r.options || []).length ? el('div', { class: 'boutons-bulle' }, r.options.map((o) => el('button', {
      type: 'button', class: 'secondaire', text: enClair(o.label), onclick: () => { reponse.value = o.valeur; repondre(); } }))) : null;
    const zone = el('div', { class: 'precision-planning' }, reponse,
      el('button', { type: 'button', text: 'OK', onclick: () => repondre() }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler', onclick: () => {
        options?.remove(); remplacer(zone, statut('info', '— Annulé —'));
      } }));
    reponse.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); repondre(); } });
    bulle('question', htmlSur(r.message), options, zone);
    setTimeout(() => reponse.focus(), 50);

    function repondre() {
      const texte = reponse.value.trim();
      if (!texte) { reponse.focus(); return; }
      options?.remove();
      remplacer(zone, statut('info', clarificationsEnCours ? '⏳ En attente de la précision précédente…' : `⏳ Traitement de « ${texte} »…`));
      clarificationsEnCours++;
      // une précision à la fois (deux « équipier » le même jour se gêneraient sinon)
      fileClarifications = fileClarifications.then(async () => {
        remplacer(zone, statut('info', `⏳ Traitement de « ${texte} »…`));
        try {
          const resultats = await appeler('clarifierRequete', r.partielTexte, r.champ, texte);
          remplacer(zone, statut('ok', '✓ Complété avec : ', el('strong', { text: texte })));
          traiter(resultats);
        } catch (e) { remplacer(zone, statut('err', '⚠️ ', e.message)); }
        finally { clarificationsEnCours--; }
      });
    }
  }

  function afficherRecap(r) {
    const apercu = r.apercu || [];
    const aCompleter = r.aCompleter || [];
    const reponses = [];
    const liste = el('ol', { class: 'liste-recap' }, apercu.map((t) => el('li', {}, htmlSur(t))),
      aCompleter.map((c, i) => {
        const champ = el('input', { type: 'text', class: 'reponse-planning', autocomplete: 'off',
          placeholder: EXEMPLES[c.champ] || '', 'aria-label': `Précision pour la ligne ${apercu.length + i + 1}` });
        reponses.push(champ);
        const options = (c.options || []).length ? el('div', { class: 'boutons-bulle' }, c.options.map((o) => el('button', {
          type: 'button', class: 'secondaire', text: enClair(o.label), onclick: (ev) => {
            champ.value = o.valeur;
            ev.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('choisi', b === ev.currentTarget));
          } }))) : null;
        return el('li', { class: 'a-completer' }, c.message ? htmlSur(c.message) : el('em', { text: `${c.texte} — précision ?` }),
          options, champ);
      }));
    const zone = el('div', { class: 'boutons-bulle' },
      el('button', { type: 'button', text: 'Tout appliquer', onclick: () => appliquer() }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler', onclick: () => {
        reponses.forEach((c) => { c.disabled = true; }); remplacer(zone, statut('info', '— Annulé —'));
      } }));
    reponses.forEach((c, i) => c.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      if (reponses[i + 1]) reponses[i + 1].focus(); else appliquer();
    }));
    bulle('recap', htmlSur(r.message), liste,
      aCompleter.length ? el('p', { class: 'doux', text: 'Une ligne à compléter laissée vide est ignorée.' }) : null, zone);
    if (reponses.length) setTimeout(() => reponses[0].focus(), 50);

    let fait = false;
    async function appliquer() {
      if (fait) return;
      const elements = [...(r.atomes || [])];
      reponses.forEach((champ, i) => {
        const texte = champ.value.trim();
        if (texte) elements.push({ partielTexte: aCompleter[i].partielTexte, champ: aCompleter[i].champ, reponse: texte });
        champ.disabled = true;
      });
      if (!elements.length) { remplacer(zone, statut('info', '— Rien à appliquer —')); return; }
      fait = true;
      remplacer(zone, statut('info', '⏳ Application en cours…'));
      try {
        const resultats = await appeler('appliquerTous', JSON.stringify(elements));
        const n = [].concat(resultats || []).length;
        remplacer(zone, statut('ok', `✓ Traitement terminé (${n} résultat${n > 1 ? 's' : ''})`));
        traiter(resultats);
      } catch (e) { remplacer(zone, statut('err', '⚠️ ', e.message)); }
    }
  }

  // ----- confirmations (case occupée, équipe pleine), une à la fois -----
  function afficherPendante() {
    vider(zoneActions);
    if (indexFile >= file.length) return;
    const r = file[indexFile];
    const restantes = file.length - indexFile;
    bulle('warn', htmlSur(r.message));
    const boite = el('div', { class: `boite-confirmation ${r.type === 'confirmation_remplacement' ? 'remplacement' : ''}` },
      file.length > 1 ? el('p', { class: 'doux', text: `${indexFile + 1} / ${file.length} — ${restantes} restante(s)` }) : null,
      listeEquipe(r.equipe),
      el('div', { class: 'boutons-bulle' },
        el('button', { type: 'button', class: 'danger', text: 'Oui, confirmer', onclick: () => confirmer(1) }),
        el('button', { type: 'button', class: 'secondaire', text: 'Non, annuler', onclick: () => {
          bulle('ok', el('p', { text: 'Annulé.' })); indexFile++; afficherPendante();
        } }),
        restantes > 1 ? el('button', { type: 'button', text: 'Confirmer toutes', onclick: () => confirmer(restantes) }) : null));
    zoneActions.append(boite);
    requestAnimationFrame(() => boite.scrollIntoView({ block: 'nearest' }));
  }

  async function confirmer(combien) {
    remplacer(zoneActions, statut('info', '⏳ Application…'));
    for (let k = 0; k < combien && indexFile < file.length; k++) {
      const r = file[indexFile++];
      try {
        const res = await appeler('confirmerModif', JSON.stringify(r.parsed));
        if (res?.type === 'erreur') bulle('err', el('p', { text: res.message || 'Erreur.' }));
        else { bulle('ok', htmlSur(res?.message || '✓ Appliqué')); retenir(res); planifierAlertes(); }
      } catch (e) { bulle('err', el('p', { text: e.message })); }
    }
    toast(combien > 1 ? '✓ Modifications appliquées' : '✓ Modification appliquée', 'ok');
    afficherPendante();
  }

  // ----- annuler le dernier envoi -----
  function proposerAnnulation() {
    if (!restaurations.length) { bulle('warn', el('p', { text: 'Aucune modification récente à annuler.' })); return; }
    const liste = [...restaurations];
    const role = (o) => (o <= 1 ? 'Chef' : o === 2 ? 'Chauffeur' : 'Équipier');
    const zone = el('div', { class: 'boutons-bulle' },
      el('button', { type: 'button', text: '✓ Confirmer l\'annulation', onclick: async () => {
        remplacer(zone, statut('info', '⏳ Annulation en cours…'));
        try {
          const resultats = [].concat(await appeler('restaurerModifs', JSON.stringify(liste)) || []);
          restaurations = []; // l'annulation elle-même n'est pas ré-annulable
          remplacer(zone, statut('ok', `✓ Annulation effectuée (${resultats.length} opération${resultats.length > 1 ? 's' : ''})`));
          for (const r of resultats) {
            if (r.type === 'succes') bulle('ok', htmlSur(r.message)); else bulle('err', el('p', { text: r.message || 'Erreur.' }));
          }
          if (resultats.every((r) => r.type === 'succes')) toast('✓ Annulation effectuée', 'ok');
          planifierAlertes();
        } catch (e) { remplacer(zone, statut('err', '⚠️ ', e.message)); }
      } }),
      el('button', { type: 'button', class: 'secondaire', text: 'Ne pas annuler',
        onclick: () => remplacer(zone, statut('info', '— Annulation abandonnée —')) }));
    bulle('recap', el('p', {}, el('strong', { text: 'Annuler le dernier envoi ? ' }),
      liste.length > 1 ? `Ces ${liste.length} modifications seront défaites :` : 'Cette modification sera défaite :'),
    el('ol', { class: 'liste-recap' }, liste.map((a) => el('li', {},
      a.nomPrecedent && a.nomActuel ? ['Remplacer ', el('strong', { text: a.nomActuel }), ' par ', el('strong', { text: a.nomPrecedent })]
        : a.nomPrecedent ? ['Remettre ', el('strong', { text: a.nomPrecedent })] : ['Retirer ', el('strong', { text: a.nomActuel || '' })],
      ` — ${role(a.offsetFinal)}, ${a.dateStr || ''}`))), zone);
  }

  // ----- alertes chef / chauffeur des 7 prochains jours -----
  function planifierAlertes() { clearTimeout(minuterieAlertes); minuterieAlertes = setTimeout(async () => {
    await chargerAlertes();
    reveiller(true); // le mois modifié est à relire par le planning : fait maintenant, pas pendant la demande suivante
  }, 800); }
  let alertesOuvertes = false; // une ligne repliée par défaut : la conversation garde la place
  function bandeauAlertes(lignes) {
    const n = new Set(lignes.map((a) => a.dateStr)).size;
    const liste = el('ul', { class: 'liste-alertes', hidden: !alertesOuvertes }, lignes.map((a) => {
      const d = dateDe(a.dateStr);
      const quand = a.dansJours === 0 ? ' (aujourd\'hui)' : a.dansJours === 1 ? ' (demain)' : '';
      return el('li', {}, el('span', {}, a.role === 'chef' ? '👤 Sans chef : ' : '🚐 Sans chauffeur : ',
        el('strong', { text: d ? jourEnMots(d) : a.dateStr }), quand),
      d && el('button', { type: 'button', class: 'secondaire completer-alerte', text: '＋ Compléter',
        'aria-label': `Compléter : ${a.role} le ${jourEnMots(d)}`, onclick: () => preparerInscription(a.role, d) }));
    }));
    const fleche = el('span', { class: 'fleche-alertes', 'aria-hidden': 'true', text: alertesOuvertes ? '▴' : '▾' });
    const ligne = el('button', { type: 'button', class: 'ligne-alertes', 'aria-expanded': String(alertesOuvertes), onclick: () => {
      alertesOuvertes = !alertesOuvertes; liste.hidden = !alertesOuvertes;
      ligne.setAttribute('aria-expanded', String(alertesOuvertes)); fleche.textContent = alertesOuvertes ? '▴' : '▾';
    } }, el('span', {}, '⚠️ ', el('strong', { text: `${n} soirée${n > 1 ? 's' : ''} à compléter` }), ' dans les 7 jours'), fleche);
    return el('div', { class: 'bandeau-alertes' }, ligne, liste);
  }
  async function chargerAlertes() {
    if (!acces) return;
    try {
      const res = await appeler('getAlertesEquipe');
      if (!res?.ok) return;
      const lignes = [...(res.sansChef || []).map((a) => ({ ...a, role: 'chef' })), ...(res.sansPilote || []).map((a) => ({ ...a, role: 'chauffeur' }))]
        .sort((a, b) => a.dansJours - b.dansJours);
      vider(alertes);
      if (lignes.length) alertes.append(bandeauAlertes(lignes));
      majRappelHarmo(res.harmoniser);
    } catch { /* les alertes sont un plus : une erreur ne gêne pas le reste */ }
  }

  // ----- onglet Planning -----
  async function chargerPlanning() {
    if (!acces) { afficherConnexion(); return; }
    const n = Number(periode.value) || 21;
    actualiser.disabled = true;
    // comme l'application Google : ce que l'appareil a lu il y a moins de 10 minutes s'affiche tout de suite
    const local = lireLocal(CLE_JOURS + n, DUREE_JOURS);
    if (local) afficherJours(local, true); else vider(listeJours).append(statut('info', '⏳ Chargement…'));
    try {
      const res = await appeler('getPlanning', n);
      planningCharge = true;
      if (res?.ok) ecrireLocal(CLE_JOURS + n, res);
      if (Number(periode.value) === n) afficherJours(res, false);
    } catch (e) {
      if (!local) vider(listeJours).append(statut('err', '⚠️ ', e.message));
    } finally { actualiser.disabled = false; }
  }
  const nomCase = (j, role) => String(j.equipe?.[role] ?? '').trim();
  /** Postes à pourvoir d'une soirée : { chef, chauffeur, equipiers (nombre), texte }. */
  function manquesDe(j) {
    const chef = !nomCase(j, 'Chef'); const chauffeur = !nomCase(j, 'Pilote');
    const equipiers = CASES_EQUIPIERS.filter((r) => !nomCase(j, r)).length;
    const texte = [chef && 'chef', chauffeur && 'chauffeur', equipiers && `${equipiers} équipier${equipiers > 1 ? 's' : ''}`].filter(Boolean).join(', ');
    return { chef, chauffeur, equipiers, texte };
  }
  function afficherJours(res, ancien) {
    dernierPlanning = [res, ancien];
    vider(listeJours);
    if (!res?.ok) { listeJours.append(statut('err', '⚠️ ', res?.message || 'Erreur du planning.')); return; }
    if (!res.jours?.length) { listeJours.append(el('p', { class: 'doux', text: 'Aucune maraude dans la période choisie.' })); return; }
    const incompletes = res.jours.filter((j) => manquesDe(j).texte);
    const seules = el('input', { type: 'checkbox', id: 'planning-incompletes', checked: seulementIncompletes, onchange: () => {
      seulementIncompletes = seules.checked; afficherJours(...dernierPlanning);
      listeJours.querySelector('#planning-incompletes')?.focus();
    } });
    const n = res.jours.length;
    listeJours.append(el('div', { class: 'resume-jours' }, el('strong', { text: incompletes.length
      ? `${incompletes.length} soirée${incompletes.length > 1 ? 's' : ''} sur ${n} à compléter` : `✓ ${n > 1 ? `Les ${n} soirées sont complètes` : 'La soirée est complète'}` }),
    incompletes.length && incompletes.length < n ? el('label', { class: 'case-harmo' }, seules, 'Seulement elles') : null));
    if (ancien) listeJours.append(el('p', { class: 'doux note-cache', text: '⚡ Données de cet appareil — actualisation en cours…' }));
    else if (res.fromCache) listeJours.append(el('p', { class: 'doux note-cache', text: '⚡ Données gardées quelques minutes par le planning : touchez ↻ pour les relire.' }));
    listeJours.append(...(seulementIncompletes && incompletes.length ? incompletes : res.jours).map((j) => carteJour(j, res.lien)));
  }

  function carteJour(j, lien) {
    const d = dateDe(j.dateStr);
    const m = manquesDe(j);
    const classe = m.chef || m.chauffeur ? 'vide' : m.equipiers ? 'incomplete' : 'complete';
    const place = (role, texte) => (d ? el('button', { type: 'button', class: 'place-libre', text: texte,
      'aria-label': `Inscrire un ${role} le ${jourEnMots(d)}`, onclick: () => preparerInscription(role, d) }) : el('span', { class: 'doux', text: 'à pourvoir' }));
    const equipiers = CASES_EQUIPIERS.map((r) => nomCase(j, r)).filter(Boolean);
    const zoneRelance = el('div', { class: 'relance-soiree', hidden: true });
    // messages préparés par le planning (un par groupe WhatsApp) ; absents d'une lecture gardée avant cette version
    const relancer = j.relances?.length ? el('button', { type: 'button', class: 'secondaire relancer-soiree', text: '📢 Relancer cette soirée',
      onclick: () => { vider(zoneRelance).append(...panneauRelance(j, d, lien, fermer)); zoneRelance.hidden = false; relancer.hidden = true;
        zoneRelance.querySelector('button.copier-groupe')?.focus(); } }) : null;
    const fermer = () => { zoneRelance.hidden = true; relancer.hidden = false; relancer.focus(); };
    return el('article', { class: `jour-planning ${classe}` },
      el('div', { class: 'entete-jour' },
        el('div', {}, el('h3', {}, d ? majuscule(jourEnMots(d)) : j.dateStr, ' ', el('span', { class: 'dans-jours', text: d ? dansCombien(d) : '' })),
          el('p', { class: 'etat-jour', text: m.texte ? `Manque : ${m.texte}` : '✓ Complète' })),
        el('button', { type: 'button', class: 'secondaire copier-jour', text: '📋', title: 'Copier pour WhatsApp',
          'aria-label': `Copier l'équipe du ${d ? jourEnMots(d) : j.dateStr}`, onclick: () => copierJour(j) })),
      el('dl', { class: 'roles-jour' },
        el('dt', { text: 'Chef' }), el('dd', {}, nomCase(j, 'Chef') || place('chef', '＋ à pourvoir')),
        el('dt', { text: 'Chauffeur' }), el('dd', {}, nomCase(j, 'Pilote') || place('chauffeur', '＋ à pourvoir')),
        el('dt', { text: 'Équipiers' }), el('dd', {}, equipiers.length ? el('span', { text: equipiers.join(', ') }) : null,
          m.equipiers ? place('équipier', `＋ ${m.equipiers} place${m.equipiers > 1 ? 's' : ''}`) : null)),
      relancer, zoneRelance);
  }

  /** « 📢 Relancer cette soirée » : une ligne par groupe WhatsApp à prévenir, chacun avec son message. */
  const GROUPES_RELANCE = { chefs: ['Groupe des chefs', 'chef'], chauffeurs: ['Groupe des chauffeurs', 'chauffeur'], equipiers: ['Groupe des équipiers', 'équipier'] };
  function panneauRelance(j, d, lien, fermer) {
    return [el('div', { class: 'entete-relance' }, el('strong', { text: `📢 Relancer le ${d ? jourEnMots(d) : j.dateStr}` }),
      el('button', { type: 'button', class: 'icone fermer-relance', 'aria-label': 'Fermer', text: '✕', onclick: fermer })),
    ...j.relances.map((r) => {
      const [groupe, mot] = GROUPES_RELANCE[r.role] || ['Groupe', 'maraudeur'];
      const texte = `${r.texte}${lien ? `\n\n${lien}` : ''}`;
      const message = el('div', { class: 'texte-relance', hidden: true, text: texte });
      const voir = el('button', { type: 'button', class: 'discret voir-message', 'aria-expanded': 'false', text: 'voir le message', onclick: () => {
        message.hidden = !message.hidden; voir.setAttribute('aria-expanded', String(!message.hidden));
        voir.textContent = message.hidden ? 'voir le message' : 'cacher le message';
      } });
      return el('div', { class: 'groupe-relance' }, el('div', {}, el('strong', { text: groupe }),
        el('p', { class: 'doux' }, `il manque ${r.manque} ${mot}${r.manque > 1 ? 's' : ''} · `, voir)),
      el('button', { type: 'button', class: 'copier-groupe', text: '📋 Copier', 'aria-label': `Copier le message pour le ${groupe.toLowerCase()}`,
        onclick: () => copier(texte) }), message);
    })];
  }

  /** Texte à coller dans WhatsApp, comme l'application Google. */
  function copierJour(j) {
    const equipiers = CASES_EQUIPIERS.map((r) => nomCase(j, r)).filter(Boolean);
    copier(`🚐 Maraude du ${j.dateStr}\nChef : ${nomCase(j, 'Chef') || '—'}\nChauffeur : ${nomCase(j, 'Pilote') || '—'}\n`
      + `Équipiers : ${equipiers.join(', ') || '—'}`);
  }

  // ----- onglets Mail du mois et Relance -----
  const MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre',
    'Novembre', 'Décembre'];
  const choixMois = (id, choisi) => el('select', { id }, MOIS.map((m, i) =>
    el('option', { value: String(i + 1), text: m, selected: i + 1 === choisi })));
  const ROLES_MAIL = [['chefs', 'Chefs'], ['chauffeurs', 'Chauffeurs'], ['equipiers', 'Équipiers']];

  function formulaireMail() {
    // mois suivant par défaut : le mail part en fin de mois pour préparer le suivant
    const maintenant = new Date();
    const suivant = new Date(maintenant.getFullYear(), maintenant.getMonth() + 1, 1);
    const mois = choixMois('mail-mois', suivant.getMonth() + 1);
    const annee = el('input', { type: 'number', id: 'mail-annee', min: '2020', max: '2100', step: '1',
      value: String(suivant.getFullYear()), inputmode: 'numeric' });
    const paragraphe = el('textarea', { id: 'mail-paragraphe', rows: '4', placeholder:
      'Ex. : Le mois de mai approche, et avec lui les premiers signes du printemps…' });
    const message = el('p', { class: 'message erreur', role: 'alert', hidden: true });
    const bouton = el('button', { type: 'submit', text: 'Générer les 3 mails' });
    const resultat = el('div', { class: 'resultat-planning' });
    const form = el('form', { class: 'formulaire-planning' },
      el('div', { class: 'deux-champs' },
        el('div', {}, el('label', { for: 'mail-mois', text: 'Mois' }), mois),
        el('div', {}, el('label', { for: 'mail-annee', text: 'Année' }), annee)),
      el('label', { for: 'mail-paragraphe', text: 'Premier paragraphe (personnalisé chaque mois)' }), paragraphe, message,
      el('div', { class: 'rangee-boutons' }, bouton));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      message.hidden = true;
      const texte = paragraphe.value.trim();
      if (!texte) { message.textContent = 'Veuillez rédiger le premier paragraphe.'; message.hidden = false; paragraphe.focus(); return; }
      bouton.disabled = true;
      vider(resultat).append(statut('info', '⏳ Génération en cours…'));
      try {
        const res = await appeler('genererMailsMois', Number(mois.value), Number(annee.value), texte);
        vider(resultat);
        if (!res?.ok) { resultat.append(statut('err', '⚠️ ', res?.message || 'Erreur du planning.')); return; }
        resultat.append(...ROLES_MAIL.map(([cle, libelle]) => carteMail(libelle, res.mails?.[cle] || {})));
      } catch (e) { vider(resultat).append(statut('err', '⚠️ ', e.message)); }
      finally { bouton.disabled = false; }
    });
    return el('div', { class: 'defile-planning' }, form, resultat);
  }

  function carteMail(libelle, mail) {
    const corps = el('div', { class: 'corps-mail' }, htmlSur(mail.html, { riche: true }));
    return el('article', { class: 'carte-mail' },
      el('h3', { text: libelle }),
      el('p', { class: 'etiquette-mail', text: 'Objet' }),
      el('p', { class: 'objet-mail', text: mail.objet || '' }),
      el('button', { type: 'button', class: 'secondaire copier-objet', text: '📋 Copier l\'objet',
        onclick: () => copier(mail.objet || '') }),
      el('p', { class: 'etiquette-mail', text: 'Corps du mail (mise en forme gardée pour Gmail)' }),
      corps,
      el('button', { type: 'button', class: 'secondaire copier-corps', text: '📋 Copier le corps',
        onclick: () => copierMiseEnForme(corps) }));
  }

  function formulaireRelance() {
    const ceMois = new Date().getMonth() + 1;
    let nbMois = 1;
    const mois1 = choixMois('relance-mois', ceMois);
    const mois2 = choixMois('relance-mois-2', (ceMois % 12) + 1);
    const blocMois2 = el('div', { hidden: true }, el('label', { for: 'relance-mois-2', text: 'Deuxième mois' }), mois2);
    const periode = el('div', { class: 'choix-periode', role: 'group', 'aria-label': 'Période' }, [1, 2].map((n) =>
      el('button', { type: 'button', class: n === 1 ? '' : 'secondaire', 'aria-pressed': String(n === 1),
        text: n === 1 ? 'Un mois' : 'Deux mois', onclick: (ev) => {
          nbMois = n;
          blocMois2.hidden = n !== 2;
          for (const b of periode.querySelectorAll('button')) {
            const actif = b === ev.currentTarget;
            b.setAttribute('aria-pressed', String(actif)); b.classList.toggle('secondaire', !actif);
          }
        } })));
    const role = el('select', { id: 'relance-role' }, ROLES_MAIL.map(([cle, libelle]) => el('option', { value: cle, text: libelle })));
    const bouton = el('button', { type: 'submit', text: 'Générer le message' });
    const resultat = el('div', { class: 'resultat-planning' });
    const form = el('form', { class: 'formulaire-planning' },
      el('p', { class: 'etiquette-mail', text: 'Période' }), periode,
      el('label', { for: 'relance-mois', text: 'Mois à relancer' }), mois1, blocMois2,
      el('label', { for: 'relance-role', text: 'Rôle à relancer' }), role,
      el('div', { class: 'rangee-boutons' }, bouton));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const moisChoisis = [Number(mois1.value)];
      if (nbMois === 2) moisChoisis.push(Number(mois2.value));
      bouton.disabled = true;
      vider(resultat).append(statut('info', '⏳ Génération en cours…'));
      try {
        const res = await appeler('genererRelance', moisChoisis, role.value);
        vider(resultat);
        if (!res?.ok) { resultat.append(statut('err', '⚠️ ', res?.message || 'Erreur du planning.')); return; }
        if (!res.nbJours) { resultat.append(el('div', { class: 'bulle-planning ok' }, el('div', { class: 'role-bulle', text: '✓ Bonne nouvelle' }), htmlSur(res.message))); return; }
        const texte = String(res.texte || '');
        resultat.append(el('article', { class: 'carte-mail' },
          el('p', { class: 'etiquette-mail', text: `${res.nbJours} jour${res.nbJours > 1 ? 's' : ''} à relancer — ${res.periodeLabel || ''}` }),
          el('div', { class: 'texte-relance', text: texte }),
          el('div', { class: 'rangee-boutons' },
            el('button', { type: 'button', class: 'copier-relance', text: '📋 Copier pour WhatsApp', onclick: () => copier(texte) }),
            el('button', { type: 'button', class: 'secondaire', text: 'Effacer', onclick: () => vider(resultat) }))));
      } catch (e) { vider(resultat).append(statut('err', '⚠️ ', e.message)); }
      finally { bouton.disabled = false; }
    });
    return el('div', { class: 'defile-planning' }, form, resultat, blocBilanRelances());
  }

  /** Effet des messages de désistement proposés dans le chat (moteur : getBilanRelances, 30 derniers). */
  function blocBilanRelances() {
    const zone = el('div', { class: 'bilan-relances' });
    const bouton = el('button', { type: 'button', class: 'secondaire bilan-relances-btn', text: '📊 Effet des messages de désistement' });
    bouton.addEventListener('click', async () => {
      bouton.disabled = true;
      vider(zone).append(statut('info', '⏳ Lecture…'));
      try {
        const res = exiger(await appeler('getBilanRelances'));
        vider(zone);
        if (!res.relances?.length) { zone.append(statut('info', 'Aucun message de désistement proposé pour l\'instant.')); return; }
        zone.append(el('article', { class: 'carte-mail' },
          el('p', { class: 'etiquette-mail', text: `${res.prises} place(s) reprise(s) sur ${res.relances.length}`
            + (res.delaiMedianHeures != null ? ` · délai médian ${res.delaiMedianHeures} h` : '') }),
          el('ul', {}, res.relances.map((r) => el('li', { text: `${r.soiree} · ${r.role} (proposé le ${r.relanceLe}) : `
            + (r.prise ? `✓ reprise par ${r.par} en ${r.delaiHeures} h` : '— pas encore reprise') })))));
      } catch (e) { vider(zone).append(statut('err', '⚠️ ', e.message)); }
      finally { bouton.disabled = false; }
    });
    return el('div', { class: 'formulaire-planning' }, bouton, zone);
  }

  // ----- Harmonisation : répartir les inscriptions d'un mois (règles validées par l'association, HARMONISATION.md du
  // dépôt du planning ; calcul fait par le moteur). Rien n'est changé sans un bouton : la suggestion acceptée part dans
  // l'onglet Modifications comme une demande tapée (Journal, ↶ Annuler). Même écran que l'onglet Harmonisation de
  // l'application Google. Tout texte du moteur est posé en textContent (el), jamais en HTML.
  const NIVEAUX_HARMO = {
    tendu: 'Mois tendu : limites plus strictes',
    normal: 'Mois normal : règles habituelles',
    creux: 'Mois creux : aucune suggestion (sauf 24 et 31 décembre)',
  };
  const ROLES_HARMO = { chef: 'Chefs', chauffeur: 'Chauffeurs', equipier: 'Équipiers' };
  // Groupes de remplaçants d'une suggestion (champ `groupe` du moteur), dans l'ordre d'affichage
  const GROUPES_HARMO = [
    ['ce_soir', '🚫 Refusé(e) ce soir-là alors que prioritaire'],
    ['autre_soir', '🔁 Refusé(e) un autre soir, peut-être intéressé(e) par celui-ci'],
    ['autre', '👥 Autres remplaçants possibles'],
  ];
  function majRappelHarmo(liste) {
    moisAHarmoniser = Array.isArray(liste) ? liste.map(String) : [];
    pastilleHarmo.hidden = !moisAHarmoniser.length;
    boutonsOnglets.harmonisation.setAttribute('aria-label', moisAHarmoniser.length ? 'Harmonisation (un mois à harmoniser)' : 'Harmonisation');
    rappelHarmo();
  }

  /** Clé d'un nom, comme _harmoCle du moteur (minuscules, sans accents, points et tirets en espaces). */
  function cleNomHarmo(nom) {
    return String(nom || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[\u2018\u2019]/g, '\'').replace(/œ/g, 'oe').replace(/æ/g, 'ae')
      .replace(/[.\-]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function ecranHarmonisation() {
    const d = new Date(); d.setDate(1);
    const options = [];
    for (let i = 0; i < 4; i++) { options.push(`${MOIS[d.getMonth()]} ${d.getFullYear()}`); d.setMonth(d.getMonth() + 1); }
    const choix = el('select', { id: 'harmo-mois' }, options.map((m) => el('option', { value: m, text: m })));
    choix.value = options[1];
    const bouton = el('button', { type: 'submit', class: 'lancer-harmonisation', text: '⚖️ Harmoniser' });
    const toutRelire = el('input', { type: 'checkbox', id: 'harmo-tout' });
    const rappel = el('div', { class: 'rappel-harmo' });
    const zone = el('div', { class: 'resultat-planning resultat-harmo', 'aria-live': 'polite' });
    const form = el('form', { class: 'formulaire-planning' },
      el('label', { for: 'harmo-mois', text: 'Mois à harmoniser' }), choix,
      el('label', { class: 'case-harmo' }, toutRelire,
        ' Tout relire depuis le début (après une correction faite à la main dans un mois passé ; plus long)'),
      el('div', { class: 'rangee-boutons' }, bouton),
      el('p', { class: 'doux', text: 'Rien n\'est changé sans un bouton : chaque suggestion acceptée part dans l\'onglet Modifications, '
        + 'comme une demande tapée (annulable).' }));
    const dates = blocDatesHarmo();
    rappelHarmo = () => {
      vider(rappel);
      if (moisAHarmoniser.length) rappel.append(el('div', { class: 'bandeau-equipe chef' }, '⚖️ ',
        el('strong', { text: moisAHarmoniser.join(', ') }), ' : ouvert depuis 7 jours, à harmoniser.'));
    };
    rappelHarmo();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      bouton.disabled = true;
      try { await harmoniser(choix.value, toutRelire.checked); toutRelire.checked = false; } catch (e) { vider(zone).append(statut('err', '⚠️ ', e.message)); } finally { bouton.disabled = false; }
    });

    async function harmoniser(mois, tout = false) {
      const prog = progressionLots(zone, 'Harmonisation', mois, [
        { cle: 'prep', court: 'Préparation', long: 'Recherche des onglets' },
        { cle: 'onglets', court: 'Plannings', long: 'Lecture des plannings' },
        { cle: 'journal', court: 'Journal', long: 'Lecture du journal (ordre des inscriptions)' },
        { cle: 'fin', court: 'Règles', long: 'Vacances, fériés, application des règles' }]);
      let res;
      try {
        prog.debut('prep', '', 'harmonisationPreparer');
        // true : tout en un seul appel quand la mémoire du moteur est remplie (prep.resultat).
        const prep = exiger(await appeler('harmonisationPreparer', mois, tout, true));
        prog.fait();
        if (prep.resultat) res = exiger(prep.resultat);
        else {
          const onglets = prep.onglets || [];
          const paquets = lots(onglets, prep.ongletsParLot || 6);
          const parLot = prep.lignesParLot || 3000;
          const lotsJ = [];
          // Seules les lignes du journal pas encore lues (mémoire du moteur) : à partir de j.debut.
          for (const j of prep.journal || []) {
            const d = j.debut || 2;
            for (let r = d; r < d + j.lignes; r += parLot) lotsJ.push([j.feuille, r, Math.min(parLot, d + j.lignes - r)]);
          }
          prog.planifier({ onglets: ['harmonisationTraiterOnglets', paquets.length], journal: ['harmonisationTraiterJournal', lotsJ.length],
            fin: ['harmonisationFinaliser', 1] });
          let acc = prep.accJson; let lus = 0;
          for (const lot of paquets) {
            lus += lot.length;
            prog.debut('onglets', sousLot(lot, lus, onglets.length), 'harmonisationTraiterOnglets');
            acc = exiger(await appeler('harmonisationTraiterOnglets', lot, acc)).accJson;
            prog.fait();
          }
          let n = 0;
          for (const [feuille, debut, nb] of lotsJ) {
            n++;
            prog.debut('journal', `lot ${n}/${lotsJ.length}`, 'harmonisationTraiterJournal');
            acc = exiger(await appeler('harmonisationTraiterJournal', feuille, debut, nb, acc)).accJson;
            prog.fait();
          }
          prog.debut('fin', '', 'harmonisationFinaliser');
          res = exiger(await appeler('harmonisationFinaliser', acc));
          prog.fait();
        }
      } finally { prog.arreter(); }
      if (Array.isArray(res.dates)) dates.remplir(res.dates);
      afficher(res);
      majRappelHarmo(moisAHarmoniser.filter((m) => m !== res.mois));
    }

    function afficher(res) {
      const signe = (v) => `${Number(v) > 0 ? '+' : ''}${v}`;
      const ecarts = (res.ecarts || []).map((e) => `${e.annee} : ${signe(e.ecart)} pt`).join(' · ');
      const enCours = res.moisEnCours ? ` Mois en cours : ${res.moisEnCours.prisesSeptJours} places prises sur ${res.moisEnCours.places} en 7 jours`
        + `${res.moisEnCours.tendu ? ' (tendu)' : ''}.` : '';
      const parts = [el('article', { class: `niveau-harmo ${['tendu', 'normal', 'creux'].includes(res.niveau) ? res.niveau : ''}` },
        el('strong', { text: `${res.mois} — ${NIVEAUX_HARMO[res.niveau] || res.niveau}` }),
        el('p', { class: 'doux', text: `Écart à la moyenne de l'année : ${signe(res.ecart)} point(s)${ecarts ? ` (${ecarts})` : ''}.${enCours}` }))];
      for (const a of res.avertissements || []) parts.push(el('p', { class: 'bandeau-equipe pilote', text: `⚠️ ${a}` }));
      const td = res.joursTresDemandes || {};
      const jours = (l) => (l?.length ? l.join(', ') : 'aucun');
      parts.push(el('p', { class: 'doux', text: `Jours très demandés — chefs : ${jours(td.chef)} ; chauffeurs : ${jours(td.chauffeur)} ; `
        + `équipiers : ${jours(td.equipier)}.` }));
      if (res.exceptions?.length) {
        parts.push(el('details', { class: 'exceptions-harmo' },
          el('summary', { text: `${res.exceptions.length} soirée${res.exceptions.length > 1 ? 's' : ''} en exception (vacances, fériés, ponts, pèlerinages)` }),
          el('ul', {}, res.exceptions.map((x) => el('li', { text: `${x.dateTexte} : ${x.raison}` })))));
      }
      // R13 (24/12/2026) : refusés faute de place qui, selon les règles, auraient dû passer
      const refPrio = res.refusesPrioritaires || [];
      if (refPrio.length) {
        parts.push(el('div', { class: 'bandeau-equipe pilote refuses-prioritaires' },
          el('strong', { text: `🚫 ${refPrio.length} personne${refPrio.length > 1 ? 's' : ''} refusée${refPrio.length > 1 ? 's' : ''} faute de place alors que prioritaire${refPrio.length > 1 ? 's' : ''} selon les règles` }),
          el('ul', {}, refPrio.map((x) => el('li', {}, `${x.dateTexte} — ${ROLES_HARMO[x.role] || x.role} : `, el('strong', { text: x.nom }),
            `${x.refuseLe ? ` (refusé(e) le ${x.refuseLe})` : ''}, à la place de ${(x.vises || []).join(', ')}`))),
          el('p', { class: 'doux', text: 'Proposées en tête des remplaçants (« ↔ Remplacer par… »).' })));
      }
      const sugg = res.suggestions || [];
      if (!sugg.length) parts.push(el('p', { class: 'doux aucune-harmo', text: `Aucune suggestion pour ${res.mois} : les inscriptions respectent les règles.` }));
      for (const role of ['chef', 'chauffeur', 'equipier']) {
        const liste = sugg.filter((s) => s.role === role);
        if (!liste.length) continue;
        parts.push(el('h3', { class: 'role-harmo', text: `${ROLES_HARMO[role]} (${liste.length})` }), ...liste.map((s) => carteSuggestion(s, role)));
      }
      if (res.bilan?.length) {
        parts.push(el('details', { class: 'bilan-harmo' }, el('summary', { text: 'Bilan des suggestions par règle' }),
          el('table', { class: 'tableau-planning' },
            el('thead', {}, el('tr', {}, ['Règle', 'Montrées', 'Acceptées', 'Refusées'].map((t) => el('th', { text: t })))),
            el('tbody', {}, res.bilan.map((b) => el('tr', {}, [b.regle, b.montrees, b.acceptees, b.refusees].map((v) => el('td', { text: String(v) }))))))));
      }
      const chiffres = blocChiffres(res.chiffres, res.mois, res.indicateurs, toast);
      if (chiffres) parts.push(chiffres);
      // noms du planning proposés pendant la frappe d'un remplaçant (« Remplacer par… »)
      if (!nomsCharges) chargerNoms();
      parts.push(el('datalist', { id: 'harmo-noms' }, noms.map((n) => el('option', { value: n.nom }))));
      vider(zone).append(...parts);
    }

    function carteSuggestion(s, role) {
      const etat = el('p', { class: 'etat-harmo' });
      const boutons = el('div', { class: 'rangee-boutons boutons-harmo' });
      const texte = s.type === 'deplacer'
        ? [el('strong', { text: s.nom }), ' : proposer le ', el('strong', { text: s.cibleTexte }), ' au lieu du ', el('strong', { text: s.dateTexte }),
          s.habitude ? el('span', { class: 'doux', text: ` (vient presque toujours le ${s.habitude})` }) : null]
        : [el('strong', { text: s.nom }), ' : proposer de libérer le ', el('strong', { text: s.dateTexte })];
      const prio = s.refusesPrioritaires?.length
        ? el('p', { class: 'doux prioritaires-harmo' }, '🚫 Refusé(e) ce soir-là alors que prioritaire : ', el('strong', { text: s.refusesPrioritaires.join(', ') }))
        : null;
      const autreSoir = (s.remplacants || []).filter((q) => q.groupe === 'autre_soir').map((q) => q.nom);
      const interesses = autreSoir.length
        ? el('p', { class: 'doux interesses-harmo' }, '🔁 Refusé(e) un autre soir, peut-être intéressé(e) : ', el('strong', { text: autreSoir.join(', ') }))
        : null;
      const carte = el('article', { class: 'carte-harmo' }, el('p', {}, ...texte), el('p', { class: 'doux', text: `${s.regle} · ${s.raison}` }), prio, interesses,
        s.sansRefus ? el('p', { class: 'doux sans-refus-harmo', text: s.sansRefus }) : null, boutons);
      const retirer = s.retirer || `Supprime ${s.nom} le ${s.date % 100}/${Math.floor(s.date / 100) % 100}/${Math.floor(s.date / 10000)}`;
      const dateCommande = s.dateCommande || `${s.date % 100}/${Math.floor(s.date / 100) % 100}/${Math.floor(s.date / 10000)}`;
      const autreNom = el('input', { type: 'text', class: 'autre-nom-harmo', list: 'harmo-noms', autocomplete: 'off',
        placeholder: 'Autre nom (ex. P DUPONT)', 'aria-label': 'Autre nom pour le remplacement' });
      const decider = (decision, commande, action = '', nom = '', saisi = false) => {
        for (const b of carte.querySelectorAll('button:not(.copier-harmo), input')) b.disabled = true;
        carte.classList.add('traitee');
        appeler('harmonisationDecider', s.id, decision, action, nom, saisi).catch(() => {});
        if (decision === 'refusee') { etat.textContent = '✕ Refusée'; return; }
        etat.textContent = `✓ Envoyée dans Modifications : ${commande}`;
        montrer('modifs');
        envoyerTexte(commande);
      };
      // R7 (23/12/2026) : trois choix sur toute suggestion — Déplacer (si un autre soir est libre),
      // Retirer du planning, Remplacer par… (3 remplaçants R8 classés par points + un nom tapé).
      const panneau = el('div', { class: 'remplacer-harmo-panneau', hidden: true });
      const ouvrir = el('button', { type: 'button', class: 'ouvrir-remplacer-harmo', 'aria-expanded': 'false', text: '↔ Remplacer par…',
        onclick: () => {
          panneau.hidden = !panneau.hidden;
          ouvrir.setAttribute('aria-expanded', String(!panneau.hidden));
          if (!panneau.hidden) autreNom.focus();
        } });
      if (s.type === 'deplacer') {
        boutons.append(el('button', { type: 'button', class: 'appliquer-harmo', text: '✓ Déplacer', onclick: () => decider('acceptee', s.commande, 'deplacer') }));
      }
      boutons.append(el('button', { type: 'button', class: `${s.type === 'deplacer' ? 'secondaire ' : ''}retirer-harmo`, text: '🗑 Retirer du planning',
        onclick: () => decider('acceptee', retirer, 'retirer') }), ouvrir,
      el('button', { type: 'button', class: 'secondaire refuser-harmo', text: '✕ Refuser', onclick: () => decider('refusee') }));
      if (s.remplacants?.length) {
        // Trois groupes : refusés ce soir-là, refusés un autre soir (peut-être intéressés), autres
        for (const [groupe, titre] of GROUPES_HARMO) {
          const du = s.remplacants.filter((q) => (q.groupe || 'autre') === groupe);
          if (!du.length) continue;
          panneau.append(el('p', { class: 'groupe-remplacants' }, el('strong', { text: titre })),
            el('div', { class: 'rangee-boutons' }, du.map((q) => el('button', { type: 'button', class: 'remplacer-harmo', text: `↔ ${q.nom}`,
              onclick: () => decider('acceptee', q.commande, 'remplacer', q.nom) }))),
            ...du.map((q) => el('p', { class: 'doux raison-remplacant', text: `${q.nom} : ${q.raison}` })));
        }
      } else panneau.append(el('p', { class: 'doux', text: 'Aucun remplaçant suggéré.' }));
      panneau.append(el('div', { class: 'rangee-boutons' }, autreNom, el('button', { type: 'button', class: 'remplacer-saisi-harmo', text: '↔ Remplacer',
        onclick: () => {
          // Nom tapé à la main : avertissement avant l'envoi (déjà inscrit ce soir-là, limite dépassée).
          const nom = autreNom.value.replace(/\s+/g, ' ').trim();
          if (!nom) { autreNom.focus(); return; }
          const cle = cleNomHarmo(nom), avis = [];
          if ((s.deja || []).includes(cle)) avis.push(`${nom} est déjà inscrit(e) ce soir-là.`);
          if ((s.depasseraient || []).includes(cle)) avis.push(`${nom} dépasserait sa limite ce mois-ci (règles de l'harmonisation).`);
          if (cle === cleNomHarmo(s.nom)) avis.push('C\'est la personne à remplacer.');
          if (avis.length && !confirm(`⚠️ ${avis.join('\n')}\n\nEnvoyer quand même ?`)) return;
          decider('acceptee', `Remplace ${s.nom} par ${nom} le ${dateCommande}`, 'remplacer', nom, true);
        } })));
      carte.insertBefore(panneau, boutons.nextSibling);
      if (s.relance) {
        carte.append(el('p', { class: 'doux', text: `Aucun remplaçant connu : message pour le groupe des ${ROLES_HARMO[role].toLowerCase()}.` }),
          el('div', { class: 'texte-relance relance-harmo', text: s.relance }),
          el('div', { class: 'rangee-boutons' }, el('button', { type: 'button', class: 'secondaire copier-harmo', text: '📋 Copier pour WhatsApp',
            onclick: () => copier(s.relance) })));
      }
      carte.append(etat);
      return carte;
    }

    return el('div', { class: 'defile-planning' }, form, rappel, zone, dates.bloc);
  }

  // Dates de pèlerinage (onglet masqué HarmonisationDates du planning, saisies une fois par an)
  function blocDatesHarmo() {
    let liste = [];
    let lues = false; // reçues du planning (à l'ouverture du bloc ou avec un calcul) : pas relues
    const lignes = el('div', { class: 'dates-harmo' });
    const message = el('p', { class: 'doux', 'aria-live': 'polite' });
    const dessiner = () => {
      vider(lignes);
      if (!liste.length) lignes.append(el('p', { class: 'doux', text: 'Aucune date saisie.' }));
      liste.forEach((p, i) => {
        const nom = el('input', { type: 'text', maxlength: '60', 'aria-label': 'Nom du pèlerinage', placeholder: 'Ex. Lourdes (Ordre de Malte)', value: p.nom || '' });
        const debut = el('input', { type: 'date', 'aria-label': 'Départ', value: p.debut || '' });
        const fin = el('input', { type: 'date', 'aria-label': 'Retour', value: p.fin || '' });
        nom.addEventListener('input', () => { p.nom = nom.value; });
        debut.addEventListener('input', () => { p.debut = debut.value; });
        fin.addEventListener('input', () => { p.fin = fin.value; });
        lignes.append(el('div', { class: 'ligne-date-harmo' }, nom, debut, fin,
          el('button', { type: 'button', class: 'secondaire icone', 'aria-label': 'Retirer cette date', text: '✕', onclick: () => { liste.splice(i, 1); dessiner(); } })));
      });
    };
    const remplir = (l) => { liste = (l || []).map((p) => ({ nom: String(p.nom || ''), debut: String(p.debut || ''), fin: String(p.fin || '') })); dessiner(); };
    const bloc = el('details', { class: 'pelerinages-harmo' }, el('summary', { text: '⛪ Dates de pèlerinage (à saisir une fois par an)' }), lignes,
      el('div', { class: 'rangee-boutons' },
        el('button', { type: 'button', class: 'secondaire ajouter-date-harmo', text: '＋ Ajouter', onclick: () => { liste.push({ nom: '', debut: '', fin: '' }); dessiner(); } }),
        el('button', { type: 'button', class: 'enregistrer-dates-harmo', text: 'Enregistrer', onclick: async () => {
          message.textContent = '⏳ Enregistrement…';
          try { remplir(exiger(await appeler('harmonisationEnregistrerDates', liste)).dates); message.textContent = '✓ Dates enregistrées'; }
          catch (e) { message.textContent = `⚠️ ${e.message}`; }
        } })), message);
    bloc.addEventListener('toggle', async () => {
      if (!bloc.open || lues) return;
      lues = true; dessiner();
      try { remplir(exiger(await appeler('harmonisationLireDates')).dates); } catch (e) { message.textContent = `⚠️ ${e.message}`; }
    });
    dessiner();
    return { bloc, remplir: (l) => { lues = true; remplir(l); } };
  }

  // ----- Générateur : nouveau mois, reconstitution du journal -----
  /** Vérifie une période « du … au … » ; renvoie un message d'erreur ou ''. */
  const erreurPeriode = (debut, fin) => (!debut || !fin ? 'Veuillez choisir une période.'
    : debut > fin ? 'La date de début doit être antérieure à la date de fin.' : '');

  /** Résultat {ok:false} du moteur → erreur levée (même texte que son écran). */
  const exiger = (res) => { if (!res || res.ok !== true) throw new Error(res?.message || 'Erreur du planning.'); return res; };

  function formulaireGenerateur() {
    const maintenant = new Date();
    const suivant = new Date(maintenant.getFullYear(), maintenant.getMonth() + 1, 1);
    const mois = choixMois('gen-mois', suivant.getMonth() + 1);
    const annee = el('input', { type: 'number', id: 'gen-annee', min: '2020', max: '2100', step: '1',
      value: String(suivant.getFullYear()), inputmode: 'numeric' });
    const bouton = el('button', { type: 'submit', class: 'generer-mois', text: 'Générer le mois' });
    const resultat = el('div', { class: 'resultat-planning resultat-generateur' });
    const form = el('form', { class: 'formulaire-planning' },
      el('div', { class: 'deux-champs' },
        el('div', {}, el('label', { for: 'gen-mois', text: 'Mois' }), mois),
        el('div', {}, el('label', { for: 'gen-annee', text: 'Année' }), annee)),
      el('p', { class: 'doux', text: 'L\'onglet est créé masqué dans Google Sheets (pour l\'afficher : clic droit sur la '
        + 'barre d\'onglets → « Afficher la feuille »). On peut déjà y inscrire des bénévoles depuis « Modifications ».' }),
      el('div', { class: 'rangee-boutons' }, bouton));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      bouton.disabled = true;
      vider(resultat).append(statut('info', '⏳ Génération en cours… (3 à 8 secondes)'));
      try {
        const res = exiger(await appeler('genererNouveauMois', Number(mois.value), Number(annee.value)));
        vider(resultat).append(el('div', { class: 'bulle-planning ok' },
          el('div', { class: 'role-bulle', text: '✓ Onglet créé' }), htmlSur(res.message)));
        toast('✓ Onglet créé', 'ok');
      } catch (e) { vider(resultat).append(statut('err', '⚠️ ', e.message)); }
      finally { bouton.disabled = false; }
    });

    const boutonRecons = el('button', { type: 'button', class: 'secondaire reconstituer', text: 'Reconstituer / mettre à jour',
      onclick: () => reconstituer(false) });
    const resultatRecons = el('div', { class: 'resultat-planning resultat-reconstitution' });
    async function reconstituer(complet) {
      if (!confirm(complet
        ? 'Cette opération va EFFACER puis reconstruire entièrement l\'onglet JournalHistorique en analysant tout '
          + 'l\'historique de révisions (10 à 30 minutes, gardez cet écran ouvert). Continuer ?'
        : 'Mettre à jour le journal reconstitué depuis l\'historique de révisions Drive ? (instantané s\'il n\'y a rien de nouveau)')) return;
      boutonRecons.disabled = true;
      const prog = progressionLots(resultatRecons, 'Reconstitution du journal', complet ? 'Reconstruction complète de l\'onglet JournalHistorique'
        : 'Mise à jour (depuis la dernière reconstitution)', [
        { cle: 'prep', court: 'Historique Drive', long: 'Lecture de la liste des révisions Drive' },
        { cle: 'rev', court: 'Révisions', long: 'Comparaison des révisions successives' },
        { cle: 'fin', court: 'Écriture', long: 'Écriture du journal historique et du point de reprise' }]);
      try {
        prog.debut('prep', '', 'reconstitutionPreparer');
        const prep = exiger(await appeler('reconstitutionPreparer', !!complet));
        prog.fait();
        if (prep.dejaAJour) {
          vider(resultatRecons).append(el('div', { class: 'bulle-planning ok' },
            el('div', { class: 'role-bulle', text: '✓ Journal historique déjà à jour' }),
            'Aucune révision nouvelle avant le début du journal réel. ',
            el('button', { type: 'button', class: 'secondaire', text: 'Tout reconstruire', onclick: () => reconstituer(true) })));
          return;
        }
        const revisions = prep.revisions || [];
        if (!revisions.length) { vider(resultatRecons).append(statut('info', 'Aucune révision antérieure au journal réel : rien à reconstituer.')); return; }
        prog.planifier({ rev: ['reconstitutionTraiterRevision', revisions.length], fin: ['reconstitutionFinaliser', 1] });
        let etatJson = '';
        for (const [i, rev] of revisions.entries()) {
          prog.debut('rev', `révision ${i + 1} sur ${revisions.length} (${new Date(rev.ts).toLocaleDateString('fr-FR')})`, 'reconstitutionTraiterRevision');
          etatJson = exiger(await appeler('reconstitutionTraiterRevision', rev.id, rev.ts, rev.user || '', etatJson, !!rev.amorce)).etatJson;
          prog.fait();
        }
        prog.debut('fin', '', 'reconstitutionFinaliser');
        const fin = exiger(await appeler('reconstitutionFinaliser', etatJson, prep.tsLimite || 0, !!prep.journalVide, !!prep.incremental));
        prog.fait();
        vider(resultatRecons).append(el('div', { class: 'bulle-planning ok' },
          el('div', { class: 'role-bulle', text: '✓ Reconstitution terminée' }), String(fin.message || ''),
          prep.journalVide ? el('p', { class: 'doux', text: 'Journal réel vide : tout l\'historique a été couvert.' }) : null));
        toast('✓ Journal historique reconstitué', 'ok');
      } catch (e) { vider(resultatRecons).append(statut('err', '⚠️ ', e.message)); }
      finally { prog.arreter(); boutonRecons.disabled = false; }
    }
    return el('div', { class: 'defile-planning' }, form, resultat,
      el('div', { class: 'formulaire-planning' },
        el('h3', { text: 'Reconstitution du journal (avant l\'application)' }),
        el('p', { class: 'doux', text: 'Analyse l\'historique des révisions Google Drive du planning pour retrouver à peu près '
          + 'quand chaque case a été remplie avant la mise en service de l\'application. Dates approximatives. '
          + 'Sert aux statistiques de remplissage.' }),
        el('div', { class: 'rangee-boutons' }, boutonRecons)),
      resultatRecons);
  }

  // ----- Journal -----
  let journal = null; // dernières lignes lues : [date, utilisateur, action, détail, onglet]
  let journalAncien = false; // lignes de l'appareil affichées en attendant le planning
  let journaux = {}; // autres journaux du planning, lus au premier toucher : { refus: [{date, qui, genre, etiquette, texte, detail}] }
  let genreJournal = 'modifs';
  const GENRES_JOURNAL = [['modifs', '✏️ Modifs', 'Les 100 dernières modifications du planning.'],
    ['refus', '🚫 Refus', 'Personnes refusées faute de place, ou notées à la main.'],
    ['desistements', '📢 Désistements', 'Messages de désistement proposés, et places reprises ou non.'],
    ['harmonisation', '⚖️ Harmo', 'Suggestions de l\'harmonisation acceptées ou refusées.'],
    ['technique', '🛠 Technique', 'Demandes mal comprises, annulations, lenteurs et erreurs.']];
  /** « Marie DUPONT » si l'e-mail est celui d'un compte de la carte, sinon le début de l'e-mail. */
  const auteur = (qui) => nomDuCompte(String(qui || '').trim().toLowerCase()) || String(qui || '').split('@')[0];
  function ecranJournal() {
    const filtre = el('input', { type: 'search', id: 'journal-filtre', placeholder: 'Filtrer (nom, action…)',
      'aria-label': 'Filtrer le journal' });
    const compte = el('span', { class: 'doux compte-journal' });
    const description = el('p', { class: 'doux description-journal' });
    const liste = el('div', { class: 'liste-journal', 'aria-live': 'polite' });
    const actualiserJ = el('button', { type: 'button', class: 'secondaire icone actualiser-journal', 'aria-label': 'Actualiser le journal', title: 'Actualiser',
      text: '↻', onclick: () => charger(true) });
    const choix = el('div', { class: 'pilules choix-journal', role: 'group', 'aria-label': 'Journal affiché' }, GENRES_JOURNAL.map(([g, texte]) =>
      el('button', { type: 'button', class: 'pilule', dataset: { genre: g }, text: texte, onclick: (ev) => {
        genreJournal = g; filtre.value = ''; ev.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' }); charger();
      } })));
    /** Même présentation pour tous : ce qui a changé d'abord, qui l'a saisi en petit, en bas. */
    const lignesDe = () => (genreJournal !== 'modifs' ? journaux[genreJournal]
      : journal?.map(([date, qui, action, detail, onglet]) => ({ date, qui, genre: genreAction(action), etiquette: action, texte: detail, detail: onglet })));
    const cherche = (l) => [l.date, l.qui, auteur(l.qui), enClair(l.etiquette), enClair(l.texte), enClair(l.detail)].join(' ').toLowerCase();
    function dessiner() {
      for (const b of choix.children) b.setAttribute('aria-pressed', String(b.dataset.genre === genreJournal));
      description.textContent = GENRES_JOURNAL.find(([g]) => g === genreJournal)[2];
      vider(liste);
      compte.textContent = '';
      const toutes = lignesDe();
      if (!toutes) { liste.append(statut('info', '⏳ Chargement…')); return; }
      if (!toutes.length) { liste.append(statut('info', 'Rien dans ce journal pour le moment.')); return; }
      const mots = filtre.value.toLowerCase().trim();
      const lignes = mots ? toutes.filter((l) => cherche(l).includes(mots)) : toutes;
      compte.textContent = mots ? `${lignes.length}/${toutes.length} lignes` : `${toutes.length} ligne${toutes.length > 1 ? 's' : ''}`;
      if (!lignes.length) { liste.append(statut('info', 'Aucune ligne ne correspond au filtre.')); return; }
      if (journalAncien && genreJournal === 'modifs') liste.append(el('p', { class: 'doux note-cache', text: '⚡ Données de cet appareil — actualisation en cours…' }));
      liste.append(...lignes.map((l) => el('article', { class: 'entree-journal' },
        el('div', {}, el('span', { class: `action-journal ${l.genre || 'autre'}`, text: enClair(l.etiquette) }), ' ',
          l.detail ? el('span', { class: 'doux', text: enClair(l.detail) }) : null),
        el('div', { class: 'detail-journal' }, avecNoms(l.texte)),
        el('div', { class: 'doux pied-journal', text: `${dateBreve(l.date)}${l.qui ? ` · saisi par ${auteur(l.qui)}` : ''}` }))));
    }
    let attente = null;
    filtre.addEventListener('input', () => { clearTimeout(attente); attente = setTimeout(dessiner, 150); });
    async function charger(relire = false) {
      const genre = genreJournal;
      if (genre !== 'modifs' && journaux[genre] && !relire) { dessiner(); return; }
      const local = genre === 'modifs' && !journal ? lireLocal(CLE_JOURNAL, DUREE_JOURNAL) : null;
      if (local) { journal = local; journalAncien = true; }
      dessiner();
      if (genre === 'modifs' && journal && !local && !relire) return; // déjà lu : ↻ pour relire
      actualiserJ.disabled = true;
      let erreur = '';
      try {
        if (genre === 'modifs') { journal = exiger(await appeler('getJournal')).lignes || []; ecrireLocal(CLE_JOURNAL, journal); }
        else journaux[genre] = exiger(await appeler('getJournaux', genre)).lignes || [];
      } catch (e) { erreur = e.message; }
      if (genre === 'modifs') journalAncien = false;
      actualiserJ.disabled = false;
      if (genre !== genreJournal) return; // un autre journal a été choisi entre-temps
      dessiner();
      if (erreur) { if (!lignesDe()) vider(liste); liste.prepend(statut('err', '⚠️ ', erreur)); }
    }
    const racineJ = el('div', { class: 'defile-planning' }, choix, el('div', { class: 'outils-planning' }, actualiserJ, filtre, compte), description, liste);
    racineJ.charger = charger;
    return racineJ;
  }

  // ----- Classement et statistiques -----
  const ONGLETS_PAR_LOT = 4;     // comme l'application Google (STATS_ONGLETS_PAR_LOT)
  const LIGNES_JOURNAL_PAR_LOT = 2000;
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const lots = (liste, taille) => Array.from({ length: Math.ceil(liste.length / taille) }, (_, i) => liste.slice(i * taille, (i + 1) * taille));
  /** « onglets 5 à 8 sur 20 : Mai 2026, Juin 2026… » : lot en cours de lecture. */
  const sousLot = (lot, jusqua, total) => {
    const fin = Math.min(jusqua, total); const debut = fin - lot.length + 1;
    return `${lot.length > 1 ? `onglets ${debut} à ${fin}` : `onglet ${fin}`} sur ${total} : ${lot.join(', ')}`;
  };
  const lotsLignes = (derniere, premiere = 2) => {
    const r = [];
    for (let debut = premiere; debut <= derniere; debut += LIGNES_JOURNAL_PAR_LOT) r.push([debut, Math.min(LIGNES_JOURNAL_PAR_LOT, derniere - debut + 1)]);
    return r;
  };

  // Périodes en un toucher ; « Dates… » : deux dates au choix. [clé, texte, () => [début, fin]]
  const PERIODES_CLASSEMENT = [
    ['12mois', '12 derniers mois', () => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return [d, new Date()]; }],
    ['annee', 'Cette année', () => { const d = new Date(); return [new Date(d.getFullYear(), 0, 1), d]; }],
    ['mois', 'Mois dernier', () => { const d = new Date(); return [new Date(d.getFullYear(), d.getMonth() - 1, 1), new Date(d.getFullYear(), d.getMonth(), 0)]; }],
    ['dates', 'Dates…', null]];
  function ecranClassement() {
    let page = 'classement'; let choisie = '12mois'; let demande = 0;
    const [d0, f0] = PERIODES_CLASSEMENT[0][2]();
    const debut = el('input', { type: 'date', id: 'classement-debut', value: iso(d0) });
    const fin = el('input', { type: 'date', id: 'classement-fin', value: iso(f0) });
    let mode = 'essentiel';
    try { if (localStorage.getItem('maraudes_planning_stats') === 'complet') mode = 'complet'; } catch { /* ignore */ }
    const zoneTableau = el('div', { class: 'zone-tableau' });
    const zone = el('div', { class: 'resultat-planning zone-classement' });      // statistiques
    const zoneNoms = el('div', { class: 'resultat-planning zone-entretien' });   // homonymes, extraction
    const boutons = [];
    const action = (cls, texte, ou, faire, secondaire = true) => {
      const b = el('button', { type: 'button', class: `${secondaire ? 'secondaire ' : ''}${cls}`, text: texte, onclick: async () => {
        const erreur = erreurPeriode(debut.value, fin.value);
        if (erreur) { vider(ou).append(statut('err', erreur)); return; }
        for (const x of boutons) x.disabled = true;
        try { await faire(debut.value, fin.value); } catch (e) { vider(ou).append(statut('err', '⚠️ ', e.message)); }
        finally { for (const x of boutons) x.disabled = false; }
      } });
      boutons.push(b);
      return b;
    };
    const bascule = (cls, label, choix, actuel, choisir) => {
      const groupe = el('div', { class: `choix-periode ${cls}`, role: 'group', 'aria-label': label }, choix.map(([cle, texte]) =>
        el('button', { type: 'button', class: cle === actuel ? '' : 'secondaire', 'aria-pressed': String(cle === actuel), dataset: { choix: cle }, text: texte,
          onclick: (ev) => {
            for (const b of groupe.children) {
              const actif = b === ev.currentTarget;
              b.setAttribute('aria-pressed', String(actif)); b.classList.toggle('secondaire', !actif);
            }
            choisir(cle);
          } })));
      return groupe;
    };
    const pages = bascule('pages-classement', 'Classement ou statistiques', [['classement', '🏆 Classement'], ['stats', '📊 Statistiques']], page, (p) => {
      page = p; majPage();
    });
    const afficher = el('button', { type: 'button', class: 'afficher-periode', text: 'Afficher', onclick: () => charger() });
    const deuxDates = el('div', { class: 'dates-classement', hidden: true },
      el('div', { class: 'deux-champs' }, el('div', {}, el('label', { for: 'classement-debut', text: 'Du' }), debut),
        el('div', {}, el('label', { for: 'classement-fin', text: 'Au' }), fin)), afficher);
    const pilules = el('div', { class: 'pilules periodes-classement', role: 'group', 'aria-label': 'Période' }, PERIODES_CLASSEMENT.map(([cle, texte, dates]) =>
      el('button', { type: 'button', class: 'pilule', 'aria-pressed': String(cle === choisie), dataset: { periode: cle }, text: texte, onclick: (ev) => {
        choisie = cle;
        for (const b of pilules.children) b.setAttribute('aria-pressed', String(b === ev.currentTarget));
        ev.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
        deuxDates.hidden = !!dates;
        if (!dates) return;
        const [d, f] = dates(); debut.value = iso(d); fin.value = iso(f);
        if (page === 'classement') charger();
      } })));

    // ---- page Classement : le tableau dès l'ouverture, puis l'entretien des noms (rare), replié
    const pageClassement = el('div', { class: 'page-classement' }, zoneTableau,
      el('details', { class: 'entretien-noms' }, el('summary', { text: '🧹 Entretien des noms' }),
        action('homogeneiser', 'Homogénéiser les noms', zoneNoms, (d, f) => homonymes(d, f)),
        el('p', { class: 'doux', text: 'Repérer et réunir deux écritures de la même personne, sur la période choisie.' }),
        action('creer-extraction', 'Créer l\'extraction', zoneNoms, (d, f) => extraction(d, f)),
        el('p', { class: 'doux', text: 'Mettre à jour la liste des bénévoles et leur rôle habituel (suggestions de noms, rôle deviné).' }), zoneNoms));

    // ---- page Statistiques
    const toutRelireStats = el('input', { type: 'checkbox', id: 'stats-tout' });
    const pageStats = el('div', { class: 'page-stats', hidden: true },
      bascule('mode-stats', 'Statistiques', [['essentiel', 'Essentielles'], ['complet', 'Complètes']], mode, (m) => {
        mode = m;
        try { localStorage.setItem('maraudes_planning_stats', m); } catch { /* ignore */ }
      }),
      action('generer-stats', '📊 Générer les statistiques', zone, (d, f) => {
        const tout = toutRelireStats.checked;
        toutRelireStats.checked = false;
        return statistiques(d, f, mode, tout);
      }, false),
      // Mémoire des mois terminés (partagée avec l'harmonisation) : refaite si la case est cochée,
      // pour ce calcul seulement (décochée ensuite).
      el('label', { class: 'case-harmo' }, toutRelireStats, el('span', {}, 'Tout relire depuis le début',
        el('small', { class: 'doux', text: 'Seulement après une correction à la main dans un mois passé (plus long)' }))),
      zone);
    function majPage() {
      pageClassement.hidden = page !== 'classement'; pageStats.hidden = page !== 'stats'; afficher.hidden = page !== 'classement';
      if (page === 'classement') charger();
    }

    /** Classement de la période : le dernier gardé sur l'appareil s'affiche tout de suite, puis celui du planning. */
    let periodeAffichee = '';
    // Périodes déjà lues depuis l'ouverture : affichées d'un toucher, sans rien redemander
    // (relues après une modification du planning, ou 10 minutes plus tard).
    const lues = new Map();
    async function charger() {
      const d = debut.value; const f = fin.value; const periodeLue = `${d} ${f}`;
      const dejaLu = lues.get(periodeLue);
      if (dejaLu && dejaLu.ecritures === ecritures && Date.now() - dejaLu.quand < DUREE_CLASSEMENT) {
        demande++; // une lecture encore en route pour une autre période ne remplacera pas celle-ci
        if (periodeAffichee !== periodeLue) { periodeAffichee = periodeLue; dessinerClassement(dejaLu.lignes, false); }
        return;
      }
      const erreur = erreurPeriode(d, f);
      if (erreur) { vider(zoneTableau).append(statut('err', erreur)); return; }
      const moi = ++demande;
      const cle = choisie === 'dates' ? '' : CLE_CLASSEMENT + choisie;
      const local = dejaLu?.lignes || (cle ? lireLocal(cle) : null);
      const version = ecritures;
      periodeAffichee = '';
      if (local?.length) dessinerClassement(local, true); else vider(zoneTableau).append(statut('info', '⏳ Calcul en cours…'));
      try {
        const lignes = exiger(await appeler('getClassement', d, f)).lignes || [];
        if (cle) ecrireLocal(cle, lignes);
        lues.set(periodeLue, { lignes, quand: Date.now(), ecritures: version });
        if (moi !== demande) return; // une autre période a été choisie entre-temps
        periodeAffichee = periodeLue;
        dessinerClassement(lignes, false);
      } catch (e) {
        if (moi !== demande) return;
        if (!local?.length) vider(zoneTableau);
        zoneTableau.querySelector('.note-cache')?.remove();
        zoneTableau.prepend(statut('err', '⚠️ ', e.message));
      }
    }

    // Tableau triable et filtrable ; le rang est celui du total, quel que soit le tri
    let tri = { col: 'total', sens: -1 };
    const filtre = el('input', { type: 'search', class: 'filtre-classement', placeholder: 'Filtrer par nom…', 'aria-label': 'Filtrer par nom' });
    let redessiner = () => {}; let attenteFiltre = null;
    filtre.addEventListener('input', () => { clearTimeout(attenteFiltre); attenteFiltre = setTimeout(() => redessiner(), 150); });
    function dessinerClassement(donnees, ancien) {
      const focus = document.activeElement === filtre;
      vider(zoneTableau);
      if (!donnees.length) { zoneTableau.append(statut('info', 'Aucune maraude dans cette période.')); return; }
      const parTotal = [...donnees].sort((a, b) => b.total - a.total);
      const rang = new Map(parTotal.map((l) => [l, 1 + parTotal.findIndex((x) => x.total === l.total)]));
      const compte = el('span', { class: 'doux' });
      const tableau = el('div', { class: 'tableau-defilant' });
      const COLONNES = [['nom', 'Nom'], ['chef', 'Chef'], ['pilote', 'Chauf.', 'Chauffeur'], ['equipier', 'Équip.', 'Équipier'], ['total', 'Total']];
      redessiner = () => {
        const mots = filtre.value.toLowerCase().trim();
        const lignes = donnees.filter((l) => String(l.nom).toLowerCase().includes(mots)).sort((a, b) => {
          const va = typeof a[tri.col] === 'number' ? a[tri.col] : String(a[tri.col]).toLowerCase();
          const vb = typeof b[tri.col] === 'number' ? b[tri.col] : String(b[tri.col]).toLowerCase();
          return va < vb ? -tri.sens : va > vb ? tri.sens : 0; // sens -1 = du plus grand au plus petit
        });
        compte.textContent = `${lignes.length} maraudeur${lignes.length > 1 ? 's' : ''}`;
        const nombre = (n) => el('td', { class: `nombre${Number(n) ? '' : ' doux'}`, text: Number(n) ? String(n) : '–' });
        vider(tableau).append(el('table', { class: 'tableau-planning classement compact' },
          el('thead', {}, el('tr', {}, el('th', { class: 'rang', 'aria-label': 'Rang' }),
            COLONNES.map(([c, court, long]) => colonneTri(c, court, tri, (t) => { tri = t; redessiner(); }, long)))),
          el('tbody', {}, lignes.map((l) => el('tr', {}, el('td', { class: 'rang', text: ['🥇', '🥈', '🥉'][rang.get(l) - 1] || String(rang.get(l)) }),
            el('td', { class: 'nom-classement', text: l.nom, title: l.nom }), nombre(l.chef), nombre(l.pilote), nombre(l.equipier),
            el('td', { class: 'nombre' }, el('strong', { text: String(l.total) })))))));
      };
      if (ancien) zoneTableau.append(el('p', { class: 'doux note-cache', text: '⚡ Dernier classement de cet appareil — actualisation en cours…' }));
      zoneTableau.append(el('div', { class: 'outils-classement' }, filtre, compte), tableau);
      redessiner();
      if (focus) filtre.focus();
    }

    // Quasi-homonymes : une ligne par groupe, fusion vers le nom choisi
    async function homonymes(d, f) {
      vider(zoneNoms).append(statut('info', '⏳ Analyse en cours…'));
      const groupes = exiger(await appeler('detecterHomonymes', d, f)).groupes || [];
      vider(zoneNoms);
      if (!groupes.length) { zoneNoms.append(statut('info', 'Aucun quasi-homonyme détecté sur cette période.')); return; }
      zoneNoms.append(el('p', {}, el('strong', { text: `${groupes.length} groupe${groupes.length > 1 ? 's' : ''} de quasi-homonymes` })));
      const section = (type, titre, note) => {
        const lignes = groupes.filter((g) => (g.type || 'format') === type);
        if (!lignes.length) return null;
        const blocs = []; // « Tout fusionner » : les simples différences d'écriture seulement, jamais les noms « à vérifier »
        const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
        const tout = type === 'format' && lignes.length > 1 && el('button', { type: 'button', class: 'tout-fusionner',
          text: `Tout fusionner (${lignes.length} noms)`, onclick: async () => {
            const lot = blocs.filter((b) => !b.fusion.disabled).map((b) => ({ ...b, ...b.demande() })).filter((b) => b.nouveau && b.variantes.length);
            if (!lot.length || !confirm(`Fusionner ${pluriel(lot.length, 'nom')} dans le planning ? Cette correction ne s'annule pas avec « ↶ Annuler ».`)) return;
            const texte = tout.textContent;
            tout.disabled = true; tout.textContent = '…'; lot.forEach((b) => { b.fusion.disabled = true; });
            try {
              const r = exiger(await appeler('fusionnerNomsGroupes', d, f, JSON.stringify(lot.map(({ nouveau, variantes }) => ({ nouveau, variantes })))));
              lot.forEach((b, i) => { b.fusion.textContent = `✓ ${pluriel(r.comptes?.[i] || 0, 'case')}`; b.bloc.classList.add('fusionne'); });
              tout.textContent = `✓ ${pluriel(lot.length, 'nom')} fusionné${lot.length > 1 ? 's' : ''}, ${pluriel(r.count || 0, 'case')}`;
            } catch (e) {
              tout.disabled = false; tout.textContent = texte; lot.forEach((b) => { b.fusion.disabled = false; });
              toast(`Erreur lors de la fusion : ${e.message} — relancez « Homogénéiser les noms » pour voir l'état réel.`, 'erreur');
            }
          } });
        // un nom fusionné à part n'est plus compté dans le bouton
        const majTout = () => {
          if (!tout || tout.disabled) return;
          const n = blocs.filter((b) => !b.fusion.disabled).length;
          tout.hidden = n === 0; tout.textContent = `Tout fusionner (${pluriel(n, 'nom')})`;
        };
        return el('section', { class: `homonymes ${type}` }, el('h3', { text: titre }), note ? el('p', { class: 'doux', text: note }) : null,
          tout && el('p', { class: 'doux', text: 'Chaque nom prend l\'écriture proposée ci-dessous. Vous pouvez la corriger avant.' }), tout,
          lignes.map((g) => {
            const choix = el('input', { type: 'text', value: g.suggestion || '', 'aria-label': 'Homogénéiser en' });
            const demande = () => { const nouveau = choix.value.trim(); return { nouveau, variantes: (g.variantes || []).map((v) => v.nom).filter((n) => n !== nouveau) }; };
            const fusion = el('button', { type: 'button', class: 'fusionner-noms', text: 'Fusionner', onclick: async () => {
              const { nouveau, variantes: aRemplacer } = demande();
              if (!nouveau || !aRemplacer.length) return;
              fusion.disabled = true; fusion.textContent = '…';
              try {
                const r = exiger(await appeler('fusionnerNomsBatch', d, f, JSON.stringify(aRemplacer), nouveau));
                fusion.textContent = `✓ ${r.count || 0} case${(r.count || 0) > 1 ? 's' : ''}`;
                bloc.classList.add('fusionne'); majTout();
              } catch (e) {
                fusion.disabled = false; fusion.textContent = 'Fusionner';
                toast(`Erreur lors de la fusion : ${e.message} — relancez « Homogénéiser les noms » pour voir l'état réel.`, 'erreur');
              }
            } });
            const bloc = el('div', { class: 'groupe-homonymes' },
              el('p', { text: (g.variantes || []).map((v) => `${v.nom} (${v.count}×)`).join(', ') }),
              el('label', { class: 'doux', text: 'Homogénéiser en' }), choix, el('div', { class: 'rangee-boutons' }, fusion));
            blocs.push({ fusion, bloc, demande });
            return bloc;
          }));
      };
      zoneNoms.append(section('format', 'Graphies différentes', ''),
        section('initiale', 'Initiales différentes — à vérifier',
          'Ces noms diffèrent par leur initiale ou leur contenu. Il peut s\'agir de membres d\'une même famille : vérifiez avant de fusionner.'));
    }

    // Extraction (onglet Extract) : par lots d'onglets, comme l'application Google
    async function extraction(d, f) {
      const prog = progressionLots(zoneNoms, 'Création de l\'extraction', periodeTexte(d, f), [
        { cle: 'prep', court: 'Préparation', long: 'Recherche des onglets de la période' },
        { cle: 'onglets', court: 'Plannings', long: 'Lecture des plannings' },
        { cle: 'fin', court: 'Écriture', long: 'Écriture de l\'onglet Extract (rôles, corrections manuelles, abréviations)' }]);
      try {
        prog.debut('prep', '', 'extractionPreparer');
        const onglets = exiger(await appeler('extractionPreparer', d, f)).onglets || [];
        prog.fait();
        const paquets = lots(onglets, ONGLETS_PAR_LOT);
        prog.planifier({ onglets: ['extractionTraiterOnglets', paquets.length], fin: ['extractionFinaliser', 1] });
        let acc = ''; let lus = 0;
        for (const lot of paquets) {
          lus += lot.length;
          prog.debut('onglets', sousLot(lot, lus, onglets.length), 'extractionTraiterOnglets');
          acc = exiger(await appeler('extractionTraiterOnglets', d, f, lot, acc)).accJson;
          prog.fait();
        }
        prog.debut('fin', '', 'extractionFinaliser');
        const res = exiger(await appeler('extractionFinaliser', d, f, acc));
        prog.fait();
        vider(zoneNoms).append(statut('ok', `✓ ${res.message || 'Extraction créée.'}`));
        chargerNoms(); // l'onglet Extract vient d'être réécrit : suggestions à jour
      } finally { prog.arreter(); }
    }

    // Statistiques : même découpage que l'application Google, affichées en chiffres et tableaux
    async function statistiques(d, f, m, toutRelire = false) {
      const module = import('./planning-stats.js'); // graphiques et exports : chargés pendant le calcul
      module.then((x) => x.chargerChart()).catch(() => {});
      const prog = progressionLots(zone, 'Calcul des statistiques', `${periodeTexte(d, f)} · mode ${m === 'complet' ? 'complet' : 'essentiel'}`, [
        { cle: 'prep', court: 'Préparation', long: 'Recherche des onglets de la période' },
        { cle: 'anterieurs', court: 'Historique', long: 'Lecture des mois antérieurs (nouveaux vs récurrents)' },
        { cle: 'onglets', court: 'Plannings', long: 'Lecture des plannings de la période' },
        { cle: 'journal', court: 'Journal', long: 'Analyse du journal' },
        { cle: 'journalHist', court: 'Journal reconstitué', long: 'Analyse du journal reconstitué' },
        { cle: 'fin', court: 'Calculs', long: 'Calcul des indicateurs et mise en cache' }]);
      let stats;
      try {
        prog.debut('prep', '', 'statsPreparer');
        // true : mémoire des mois terminés du moteur (journal lu depuis la dernière lecture,
        // accumulateur de départ prep.accJson) ; un moteur plus ancien l'ignore. Dernier true :
        // tout en un seul appel quand il reste peu à lire (rendu comme fromCache).
        const prep = exiger(await appeler('statsPreparer', d, f, m, true, toutRelire, true));
        prog.fait();
        stats = prep.fromCache ? prep.stats : null;
        if (!stats) {
          const anterieurs = prep.ongletsAnterieurs || []; const onglets = prep.onglets || [];
          const lignesJ = prep.journalLastRow || 0; const lignesH = prep.journalHistLastRow || 0;
          const parLots = (liste, total) => { let lus = 0; return lots(liste, ONGLETS_PAR_LOT).map((lot) => { lus += lot.length; return [lot, sousLot(lot, lus, total)]; }); };
          const parLignes = (derniere, premiere) => lotsLignes(derniere, premiere || 2).map(([l, n]) => [l, n, `lignes ${l} à ${l + n - 1} sur ${derniere}`]);
          const etapes = [
            ...parLots(anterieurs, anterieurs.length).map(([lot, sous]) => ['anterieurs', sous, 'statsTraiterOngletsAnterieurs', [d, m, lot]]),
            ...parLots(onglets, onglets.length).map(([lot, sous]) => ['onglets', sous, 'statsTraiterOnglets', [d, f, m, lot]]),
            ...parLignes(lignesJ, prep.journalDebut).map(([l, n, sous]) => ['journal', sous, 'statsTraiterJournal', [d, f, m, l, n]]),
            ...parLignes(lignesH, prep.journalHistDebut).map(([l, n, sous]) => ['journalHist', sous, 'statsTraiterJournalHistorique', [d, f, m, l, n]])];
          const compte = (cle) => etapes.filter((e) => e[0] === cle).length;
          prog.planifier({ anterieurs: ['statsTraiterOngletsAnterieurs', compte('anterieurs')], onglets: ['statsTraiterOnglets', compte('onglets')],
            journal: ['statsTraiterJournal', compte('journal')], journalHist: ['statsTraiterJournalHistorique', compte('journalHist')],
            fin: ['statsFinaliser', 1] });
          let acc = prep.accJson || '';
          for (const [cle, sous, fonction, args] of etapes) {
            prog.debut(cle, sous, fonction);
            acc = exiger(await appeler(fonction, ...args, acc)).accJson;
            prog.fait();
          }
          prog.debut('fin', '', 'statsFinaliser');
          stats = exiger(await appeler('statsFinaliser', d, f, m, acc)).stats;
          prog.fait();
        }
      } finally { prog.arreter(); }
      const { afficherStatistiques } = await module;
      await afficherStatistiques(zone, stats || {}, { debut: d, fin: f, copier });
    }

    const racineC = el('div', { class: 'defile-planning ecran-classement' }, pages, pilules, deuxDates, pageClassement, pageStats);
    racineC.charger = () => { if (page === 'classement') charger(); };
    return racineC;
  }

  /** Copie avec la mise en forme (gras, couleurs, liens) pour un collage dans Gmail ; sinon le texte seul. */
  async function copierMiseEnForme(element) {
    const copie = element.cloneNode(true);
    for (const a of copie.querySelectorAll('a')) { a.removeAttribute('target'); a.removeAttribute('rel'); }
    const html = copie.innerHTML; // lecture de notre propre arbre, déjà nettoyé
    const texte = element.innerText;
    if (navigator.clipboard?.write && window.ClipboardItem) {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([texte], { type: 'text/plain' }) })]);
        toast('✓ Copié avec la mise en forme : collez dans Gmail', 'ok');
        return;
      } catch { /* repli : texte seul */ }
    }
    copier(texte);
  }

  function copier(texte) {
    const secours = () => {
      const zone = el('textarea', { class: 'copie-cachee', 'aria-hidden': 'true' });
      zone.value = texte;
      document.body.append(zone);
      zone.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { /* ignore */ }
      zone.remove();
      toast(ok ? '✓ Copié dans le presse-papier' : '⚠️ Copie impossible', ok ? 'ok' : 'erreur');
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(texte).then(() => toast('✓ Copié dans le presse-papier', 'ok'), secours);
    } else secours();
  }

  // ----- garder le planning prêt (comme l'application Google, qui l'appelle toutes les 4 minutes) -----
  // Après quelques minutes sans rien faire, le moteur Google met plusieurs secondes de plus à répondre : il redémarre
  // et relit la structure des onglets et les rôles de l'Extract. Un « ping » (rien n'est lu ni écrit pour l'utilisateur)
  // à l'ouverture, puis toutes les 4 minutes tant que l'écran est ouvert et visible, garde ces lectures prêtes :
  // la première demande tapée va aussi vite que les suivantes. Rien n'est envoyé quand l'écran est fermé ou caché.
  let dernierReveil = 0;
  function reveiller(forcer = false) {
    if (!acces || document.hidden || !racine.isConnected || racine.closest('[hidden]')) return;
    if (!forcer && Date.now() - dernierReveil < REVEIL_MS) return;
    dernierReveil = Date.now();
    appeler('ping').catch(() => { /* un plus : sans effet si le planning ne répond pas */ });
  }
  const minuterieReveil = setInterval(() => { if (!racine.isConnected) clearInterval(minuterieReveil); else reveiller(); }, 30000);
  document.addEventListener('visibilitychange', () => {
    reveiller();
    // Comme l'application d'origine : de retour sur l'application, les soirées sans chef ou sans
    // chauffeur sont relues (onglet Modifications affiché, écran ouvert, connecté).
    if (!document.hidden && acces && vue === 'modifs' && racine.isConnected && !racine.closest('[hidden]')) planifierAlertes();
  });
  racine.addEventListener('pointerdown', () => reveiller(), { passive: true }); // écran rouvert après ✕
  racine.addEventListener('focusin', () => reveiller());
  // iPhone : une liste exactement en butée peut laisser filer le geste vers la page derrière ; décalée d'un pixel, elle le garde.
  racine.addEventListener('touchstart', (ev) => {
    const liste = ev.target.closest?.('.defile-planning, .fil-planning, .jours-planning, .aide-planning');
    const reste = liste ? liste.scrollHeight - liste.clientHeight : 0;
    if (reste < 3) return;
    if (liste.scrollTop <= 0) liste.scrollTop = 1;
    else if (liste.scrollTop >= reste) liste.scrollTop = reste - 1;
  }, { passive: true });

  montrer('modifs');
  setTimeout(() => reveiller(true), 0);
  return racine;
}
