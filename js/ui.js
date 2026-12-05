// Éléments d'interface partagés : panneau du bas, formulaires de saisie.
import {
  el, vider, TYPES_PASSAGE, CATEGORIES_BESOIN, SEXES, AGES, ARRONDISSEMENTS,
  libelleAge, arrondissementDepuisAdresse, dateRelative,
} from './commun.js';
import { donsProposes } from './parametres.js';

let surFermeture = null;

// ---------------------------------------------------------------------
// Saisie en cours : on ne la perd plus par un toucher malheureux
// ---------------------------------------------------------------------
let saisieEnCours = false;   // un formulaire de saisie du panneau a été modifié
let entreeHistorique = false; // le panneau a une entrée dans l'historique (bouton retour)
let retourEnVol = false;      // history.back() lancé par l'application, pas encore traité

/**
 * À appeler avant de quitter un formulaire de saisie (fermeture, « Retour »…) :
 * vrai si rien n'a été saisi, ou si la personne confirme l'abandon.
 */
export function abandonnerSaisie() {
  if (!saisieEnCours) return true;
  if (!confirm('Abandonner la saisie ?\nCe que vous avez saisi sera perdu.')) return false;
  saisieEnCours = false;
  effacerBrouillon();
  return true;
}

/** Fermeture demandée par la personne (zone grisée, ✕, Échap, bouton retour). */
function fermerParLaPersonne() { if (abandonnerSaisie()) fermerPanneau(); }

// Bouton « retour » d'Android (ou du navigateur) : ferme le panneau au lieu de quitter l'application
function ajouterEntree() {
  if (entreeHistorique || retourEnVol) return;
  history.pushState({ panneau: true }, '');
  entreeHistorique = true;
}
function retirerEntree() {
  if (!entreeHistorique) return;
  entreeHistorique = false;
  retourEnVol = true;
  history.back();
}
window.addEventListener('popstate', () => {
  if (retourEnVol) {
    retourEnVol = false;
    if (document.getElementById('panneau')) ajouterEntree(); // un panneau s'est rouvert entre-temps
    return;
  }
  if (!entreeHistorique) return;
  entreeHistorique = false;
  if (!document.getElementById('panneau')) return;
  if (abandonnerSaisie()) fermerPanneau(); else ajouterEntree();
});

function retirerPanneau() {
  document.getElementById('voile')?.remove();
  document.getElementById('panneau')?.remove();
}

/** Ouvre le panneau du bas avec le contenu donné. */
export function ouvrirPanneau(contenu, { onFermer } = {}) {
  retirerPanneau();
  // les messages de l'écran précédent ne concernent plus ce panneau
  document.querySelectorAll('#toasts .toast').forEach((t) => t.remove());
  surFermeture = onFermer || null;
  saisieEnCours = false;
  const voile = el('div', { class: 'voile', id: 'voile', onclick: fermerParLaPersonne });
  const panneau = el('section', { class: 'panneau', id: 'panneau', role: 'dialog', 'aria-modal': 'true' },
    el('button', { class: 'fermer', 'aria-label': 'Fermer', onclick: fermerParLaPersonne, text: '✕' }),
    el('div', { class: 'poignee', title: 'Glisser vers le bas pour fermer' }),
    contenu,
  );
  // une vraie saisie (pas un remplissage automatique) dans un formulaire de saisie
  const surSaisie = (e) => { if (e.isTrusted && e.target.closest('form[data-saisie]')) saisieEnCours = true; };
  panneau.addEventListener('input', surSaisie);
  panneau.addEventListener('change', surSaisie);
  document.body.append(voile, panneau);
  brancherGlisser(panneau);
  ajouterEntree();
  const premier = panneau.querySelector('input:not([type=hidden]), textarea, select');
  if (premier && window.matchMedia('(min-width: 720px)').matches) premier.focus();
  return panneau;
}

/**
 * Glisser la poignée (le petit trait en haut du panneau) vers le bas ferme le
 * panneau, avec la même question qu'ailleurs si une saisie est en cours.
 */
function brancherGlisser(panneau) {
  const prise = panneau.querySelector('.poignee');
  let depart = null;
  let decalage = 0;
  prise.addEventListener('pointerdown', (e) => {
    depart = e.clientY;
    decalage = 0;
    // panneau saisi pendant son ouverture : l'animation est terminée d'un coup, sinon elle masquerait le glissé
    panneau.getAnimations?.().forEach((a) => a.finish());
    prise.setPointerCapture?.(e.pointerId);
    panneau.style.transition = 'none';
  });
  prise.addEventListener('pointermove', (e) => {
    if (depart === null) return;
    decalage = Math.max(0, e.clientY - depart);
    panneau.style.transform = `translateY(${decalage}px)`;
  });
  const lacher = () => {
    if (depart === null) return;
    depart = null;
    panneau.style.transition = '';
    panneau.style.transform = '';
    if (decalage > 90) fermerParLaPersonne();
  };
  prise.addEventListener('pointerup', lacher);
  prise.addEventListener('pointercancel', lacher);
}

/** Ferme le panneau sans rien demander (après un envoi, ou après abandonnerSaisie()). */
export function fermerPanneau(silencieux = false) {
  retirerPanneau();
  saisieEnCours = false;
  retirerEntree();
  const f = surFermeture;
  surFermeture = null;
  if (!silencieux) f?.();
}

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.getElementById('panneau')) fermerParLaPersonne(); });

// ---------------------------------------------------------------------
// Brouillon : la saisie en cours est gardée sur le téléphone, et retrouvée
// si l'application se ferme (appel, batterie…). Effacé à l'envoi, à
// l'abandon, à la déconnexion, et au bout de 24 h.
// ---------------------------------------------------------------------
const CLE_BROUILLON = 'maraudes_brouillon';
const DUREE_BROUILLON = 24 * 3600e3;

export function lireBrouillon() {
  try {
    const b = JSON.parse(localStorage.getItem(CLE_BROUILLON) || 'null');
    if (b && Date.now() - b.quand < DUREE_BROUILLON) return b;
  } catch { /* illisible */ }
  effacerBrouillon();
  return null;
}

export function effacerBrouillon() {
  try { localStorage.removeItem(CLE_BROUILLON); } catch { /* navigation privée */ }
}

/**
 * Garde le formulaire en brouillon à chaque saisie. `contexte` permet de le
 * rouvrir (type de formulaire, position ou personne concernée).
 */
export function brancherBrouillon(form, contexte) {
  let minuterie = null;
  let modifie = false;
  /** Enregistre tout de suite (rien si rien n'a été saisi) ; `extra` complète le contexte. */
  const garder = (extra = {}) => {
    clearTimeout(minuterie);
    // formulaire envoyé ou fermé entre-temps : surtout pas de brouillon
    if (!modifie || !form.isConnected || form.dataset.correction) return; // une correction n'a pas de brouillon
    try {
      localStorage.setItem(CLE_BROUILLON, JSON.stringify({ contexte: { ...contexte, ...extra }, valeurs: lireFormulaire(form), quand: Date.now() }));
    } catch { /* stockage plein ou interdit : pas de brouillon */ }
  };
  const surSaisie = (e) => {
    if (!e.isTrusted) return;
    modifie = true;
    clearTimeout(minuterie);
    minuterie = setTimeout(() => garder(), 400);
  };
  form.addEventListener('input', surSaisie);
  form.addEventListener('change', surSaisie);
  form.addEventListener('submit', () => clearTimeout(minuterie));
  // un brouillon repris est lui-même une saisie à garder
  form.addEventListener('brouillon-repris', () => { modifie = true; });
  return garder;
}

/** Remet les valeurs d'un brouillon dans le formulaire (cases, choix, textes). */
export function remplirFormulaire(form, valeurs) {
  for (const [nom, val] of Object.entries(valeurs || {})) {
    for (const champ of form.querySelectorAll(`[name="${CSS.escape(nom)}"]`)) {
      if (champ.type === 'checkbox') champ.checked = Array.isArray(val) ? val.includes(champ.value) : !!val;
      else if (champ.type === 'radio') champ.checked = champ.value === val;
      else champ.value = val ?? '';
      champ.dispatchEvent(new Event('change', { bubbles: true }));
      champ.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  saisieEnCours = true; // un brouillon repris compte comme une saisie
  form.dispatchEvent(new Event('brouillon-repris'));
}

/** Cases à cocher des dons (choisis dans « Paramètres » ; un don masqué reste s'il est déjà coché). */
export function champDons(nom = 'dons', coches = [], legende = 'Action initiée, ce qui a été donné') {
  return el('fieldset', {},
    el('legend', { text: legende }),
    el('div', { class: 'grille-cases' },
      donsProposes(coches).map(([v, lib]) => el('label', { class: 'inline' },
        el('input', { type: 'checkbox', name: nom, value: v, checked: coches.includes(v) }), lib))),
  );
}

// ---------------------------------------------------------------------
// La rencontre : dans quel cadre (je suis en maraude, j'étais en maraude et je
// signale après, je signale en dehors d'une maraude)
// ---------------------------------------------------------------------
const JOURS_APRES_COUP = 30; // une rencontre saisie après coup date de 30 jours au plus

/** Date locale au format des champs « date » (AAAA-MM-JJ). */
export const jourLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Heure locale au format des champs « heure » (HH:MM). */
export const heureLocale = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

// Les choix de « Dans quel cadre ? » : [début, mot-clé en gras] ; `verbe` : « je signale », « j'enregistre »
const CADRES = {
  maintenant: () => ['Je suis ', 'en maraude'],
  apres: (verbe) => [`J'étais en maraude, ${verbe} `, 'a\u00a0posteriori'], // espace insécable : jamais coupé
  hors: () => ['Je signale ', 'en dehors d\'une maraude'],
};
// En dehors d'une maraude : « Avez-vous vu la personne vous-même ? »
const PERSONNE_VUE = {
  vue: 'Oui, je l\'ai vue (en passant dans la rue…)',
  informe: 'Non, on m\'a parlé de sa situation',
};
const NOTES_HORS_MARAUDE = {
  vue: 'Note (facultatif)',
  informe: 'Qui vous a informé ? Comment le recontacter ? (facultatif)',
};
const LEGENDES_QUAND = {
  apres: 'Date et heure approximatives de la rencontre *',
  hors: 'Quand ? (à peu près) *',
  vue: 'Quand l\'avez-vous vue ? (à peu près) *',
  informe: 'Quand avez-vous eu l\'information ? (à peu près) *',
};

/**
 * « Dans quel cadre ? » : je suis en maraude, ou j'étais en maraude et je
 * signale après (date et heure) ; avec `horsMaraude`, aussi « en dehors d'une
 * maraude » : « Avez-vous vu la personne vous-même ? », date et heure, aucun
 * passage enregistré. Pour une maraude : le type de rencontre, ce qui a été
 * donné (visite) et une note. Lire avec lireRencontre().
 */
export function champRencontre({ cadre = '', type = '', horsMaraude: avecHorsMaraude = false,
  legendeNote = 'Note sur cette rencontre', verbe = 'je signale' } = {}) {
  const choix = (nom, valeur, libelle, coche) => el('label', { class: 'inline' },
    el('input', { type: 'radio', name: nom, value: valeur, checked: coche, required: true }), el('span', { text: libelle }));
  const choixCadre = (valeur) => el('label', { class: 'inline' },
    el('input', { type: 'radio', name: 'cadre', value: valeur, checked: valeur === cadre, required: true }),
    el('span', {}, CADRES[valeur](verbe)[0], el('strong', { text: CADRES[valeur](verbe)[1] })));
  const choixVue = (valeur) => el('label', { class: 'inline' },
    el('input', { type: 'radio', name: 'personne_vue', value: valeur }), el('span', { text: PERSONNE_VUE[valeur] }));
  const blocVue = el('fieldset', { class: 'bloc-personne-vue' },
    el('legend', {}, 'Avez-vous vu la personne ', el('span', { class: 'insecable', text: 'vous-même ? *' })),
    el('div', { class: 'choix-cadre' }, Object.keys(PERSONNE_VUE).map(choixVue)));
  const date = el('input', { id: 'f-quand-date', name: 'quand_date', type: 'date' });
  const heure = el('input', { id: 'f-quand-heure', name: 'quand_heure', type: 'time' });
  const legendeQuand = el('legend', { text: LEGENDES_QUAND.apres });
  const blocQuand = el('fieldset', { class: 'bloc-quand' }, legendeQuand,
    el('div', { class: 'quand' },
      el('div', {}, el('label', { for: 'f-quand-date', text: 'Date' }), date),
      el('div', {}, el('label', { for: 'f-quand-heure', text: 'Heure' }), heure)));
  const aideHorsMaraude = el('p', { class: 'aide aide-hors-maraude', text: 'En dehors d\'une maraude, aucun passage n\'est enregistré '
    + '(la date de dernière visite ne change pas) ; les besoins sont bien transmis à l\'équipe.' });
  const blocType = el('fieldset', { class: 'champ-type-rencontre' },
    el('legend', { text: 'Type de rencontre *' }),
    Object.entries(TYPES_PASSAGE).map(([v, lib]) => choix('passage_type', v, lib, v === type)));
  const blocDons = el('div', { class: 'bloc-dons' }, champDons('dons', [], 'Action initiée, ce qui a été donné'));
  const libelleNote = el('label', { for: 'f-note', text: legendeNote });
  const blocNote = el('div', { class: 'bloc-note' }, libelleNote,
    el('textarea', { id: 'f-note', name: 'note', maxlength: 500 }));
  const cadres = avecHorsMaraude ? ['maintenant', 'apres', 'hors'] : ['maintenant', 'apres'];
  const champ = el('fieldset', { class: 'groupe-formulaire champ-rencontre' },
    el('legend', { text: 'La rencontre' }),
    el('fieldset', {}, el('legend', { text: 'Dans quel cadre ? *' }),
      el('div', { class: 'choix-cadre' }, cadres.map(choixCadre))),
    blocVue, aideHorsMaraude, blocQuand, blocType, blocDons, blocNote);

  // en dehors d'une maraude : date et heure de maintenant proposées (modifiables) ; effacées si on passe à
  // « J'étais en maraude… »
  const proposerMaintenant = () => {
    if (date.value || heure.value) return;
    const m = new Date();
    date.value = jourLocal(m);
    heure.value = heureLocale(m);
    date.dataset.propose = heure.dataset.propose = `${date.value} ${heure.value}`;
  };
  const retirerProposition = () => {
    if (date.dataset.propose && date.dataset.propose === `${date.value} ${heure.value}`) date.value = heure.value = '';
    delete date.dataset.propose;
    delete heure.dataset.propose;
  };

  let cadrePrecedent = cadre;
  const maj = () => {
    const c = champ.querySelector('input[name=cadre]:checked')?.value || '';
    if (c !== cadrePrecedent) {
      if (c === 'hors') proposerMaintenant(); else retirerProposition();
      cadrePrecedent = c;
    }
    const hors = c === 'hors';
    blocVue.hidden = !hors;
    blocVue.querySelectorAll('input').forEach((r) => { r.disabled = !hors; r.required = hors; });
    const vue = hors ? champ.querySelector('input[name=personne_vue]:checked')?.value || '' : '';
    const avecDate = !!c && c !== 'maintenant';
    blocQuand.hidden = !avecDate;
    legendeQuand.textContent = LEGENDES_QUAND[vue || c] || LEGENDES_QUAND.apres;
    // masqués : ni contrôlés ni envoyés (une date saisie avant de choisir « maintenant » est ignorée)
    date.disabled = heure.disabled = !avecDate;
    date.required = heure.required = avecDate;
    const aujourdhui = new Date();
    date.max = jourLocal(aujourdhui);
    date.min = jourLocal(new Date(aujourdhui.getTime() - JOURS_APRES_COUP * 864e5));
    aideHorsMaraude.hidden = !hors;
    const enMaraude = c === 'maintenant' || c === 'apres';
    blocType.hidden = !enMaraude;
    // un choix masqué est désactivé : le navigateur ne bute pas dessus à l'envoi
    blocType.querySelectorAll('input').forEach((r) => { r.disabled = !enMaraude; });
    const t = enMaraude ? champ.querySelector('input[name=passage_type]:checked')?.value || '' : '';
    blocDons.hidden = t !== 'visite';
    // en dehors d'une maraude aussi : qui a informé, comment le recontacter (gardé avec la saisie)
    blocNote.hidden = !t && !(hors && vue);
    libelleNote.textContent = hors ? NOTES_HORS_MARAUDE[vue] || legendeNote : legendeNote;
    // jamais dans le futur, ni plus ancienne que 30 jours
    let erreur = '';
    if (avecDate && date.value && heure.value) {
      const quand = new Date(`${date.value}T${heure.value}`);
      if (quand.getTime() > Date.now() + 5 * 60000) erreur = 'La date ne peut pas être dans le futur.';
      else if (quand.getTime() < Date.now() - JOURS_APRES_COUP * 864e5) erreur = `La date doit être dans les ${JOURS_APRES_COUP} derniers jours.`;
    }
    heure.setCustomValidity(erreur);
  };
  champ.addEventListener('change', maj);
  champ.addEventListener('input', maj);
  maj();
  return champ;
}

/**
 * Données de la rencontre pour une proposition. Après une maraude ou en dehors
 * d'une maraude : `fait_le` = date et heure indiquées (la base s'en sert pour
 * le passage et « vue le »), `saisi_le` = moment de la saisie. En dehors d'une
 * maraude : aucun passage (`hors_maraude`, `source` = 'vue' si le bénévole a vu
 * la personne, 'informe' si on lui a parlé de sa situation).
 */
export function lireRencontre(v) {
  const cadre = v.cadre || '';
  const datee = cadre && cadre !== 'maintenant' && v.quand_date && v.quand_heure;
  const datation = datee
    ? { fait_le: new Date(`${v.quand_date}T${v.quand_heure}`).toISOString(), saisi_le: new Date().toISOString() } : {};
  if (cadre === 'hors') {
    return { ...datation, hors_maraude: true, source: v.personne_vue === 'vue' ? 'vue' : 'informe', ...(v.note ? { note: v.note } : {}) };
  }
  const type = v.passage_type || '';
  if (!type) return datation;
  return {
    ...datation,
    passage_type: type,
    dons: type === 'visite' ? (v.dons || []) : [],
    note: v.note || '',
  };
}

/** Une saisie en dehors d'une maraude, en mots : « Hors maraude, vue par le bénévole »… */
export const libelleHorsMaraude = (d) => (d.source === 'vue' ? 'Hors maraude, vue par le bénévole'
  : d.source === 'informe' ? 'Hors maraude, information reçue (personne non vue)' : 'Signalée à distance, hors maraude');

export function rappelRgpd() {
  return el('p', { class: 'rappel-rgpd' },
    'Pas de nom de famille, pas de photo. ',
    'Un surnom et des repères suffisent pour retrouver la personne.');
}

// ---------------------------------------------------------------------
// Besoins (main courante) : ce qu'il faut faire pour une personne
// ---------------------------------------------------------------------
const AIDES_BESOIN = {
  vetements: 'Ex. chaussures 43, sac de couchage',
  soin: 'Situation et besoin de soin. Ex. plaie au pied qui s\'infecte, à orienter vers une PASS',
  renseignements: 'Ex. droits, hébergement, rappeler l\'assistante sociale',
  autre: 'Précisez',
};

/**
 * Cases « besoins constatés » : pour chaque catégorie cochée, des précisions
 * et une case « urgent ». Lire avec lireBesoins(). `obligatoire` : avec
 * `aucun`, la case « Aucun besoin identifié » ; sans, au moins un besoin est
 * attendu (contrôlé à l'envoi par le formulaire).
 */
export function champBesoins(titre = 'Besoins constatés (requête, suite à donner)', { obligatoire = false, aucun: avecAucun = true } = {}) {
  const champ = el('fieldset', { class: 'champ-besoins' }, legende(titre, obligatoire),
    Object.entries(CATEGORIES_BESOIN).map(([cat, lib]) => {
      const details = el('div', { class: 'details-besoin', hidden: true },
        el('textarea', { name: `besoin_precisions_${cat}`, maxlength: 500, rows: 2,
          'aria-label': `Précisions : ${lib}`, placeholder: AIDES_BESOIN[cat] }),
        el('label', { class: 'inline' }, el('input', { type: 'checkbox', name: `besoin_urgent_${cat}` }),
          'Urgent (à voir sous 24-48 h)'),
        cat === 'soin' && el('p', { class: 'aide', text: 'Danger immédiat : appelez le 15.' }));
      return el('div', { class: 'besoin-choix' },
        el('label', { class: 'inline' },
          el('input', { type: 'checkbox', name: 'besoin_categorie', value: cat,
            onchange: (e) => { details.hidden = !e.target.checked; } }),
          lib),
        details);
    }));
  if (!obligatoire || !avecAucun) return champ;
  // Au moins un besoin, ou « aucun / non précisé » (exclusif)
  const aucun = el('input', { type: 'checkbox', name: 'besoin_aucun', value: '1' });
  champ.append(el('label', { class: 'inline' }, aucun, 'Aucun besoin identifié / non précisé'));
  const verifier = () => {
    const un = champ.querySelector('input[name=besoin_categorie]:checked');
    aucun.setCustomValidity(un || aucun.checked ? '' : 'Cochez au moins un besoin, ou « Aucun besoin identifié / non précisé ».');
  };
  champ.addEventListener('change', (e) => {
    if (e.target === aucun && aucun.checked) {
      champ.querySelectorAll('input[name=besoin_categorie]:checked').forEach((c) => { c.checked = false; c.dispatchEvent(new Event('change')); });
    } else if (e.target.name === 'besoin_categorie' && e.target.checked) aucun.checked = false;
    verifier();
  });
  verifier();
  return champ;
}

/** Besoins cochés : [{ categorie, precisions, urgent }]. */
export function lireBesoins(form) {
  return [...form.querySelectorAll('input[name=besoin_categorie]:checked')].map((c) => ({
    categorie: c.value,
    precisions: (form.querySelector(`[name=besoin_precisions_${c.value}]`)?.value || '').trim(),
    urgent: !!form.querySelector(`[name=besoin_urgent_${c.value}]`)?.checked,
  }));
}

/** Une ligne de besoin (catégorie, urgence, précisions, date, mention éventuelle, bouton). */
/**
 * Un besoin dans une liste. `aFaire` : montre son état (« À faire », ou
 * « ▶ En cours » s'il a été transmis) pour qu'on ne le prenne pas pour réglé.
 */
/** `enCours` : libellé d'un besoin transmis (« ▶ Pris en charge » chez les bénévoles, sans nom). */
export function ligneBesoin(b, { mention = null, action = null, aFaire = false, enCours = '▶ En cours' } = {}) {
  return el('li', { class: `besoin ${b.urgent ? 'urgent' : ''}` },
    el('div', {},
      el('strong', { text: `${b.categorie === 'soin' ? '🩺 ' : ''}${CATEGORIES_BESOIN[b.categorie] || b.categorie}` }),
      b.urgent && el('span', { class: 'etiquette rouge', text: 'Urgent' }),
      aFaire && (b.en_cours_le
        ? el('span', { class: 'etiquette bleu', text: enCours })
        : el('span', { class: 'etiquette orange', text: 'À faire' })),
      mention && el('span', { class: 'etiquette bleu', text: mention })),
    b.precisions && el('div', { class: 'texte-libre', text: b.precisions }),
    b.signale_le && el('small', { class: 'doux', text: `Signalé ${dateRelative(b.signale_le)}` }),
    action);
}

// ---------------------------------------------------------------------
// Champs du questionnaire « main courante »
// ---------------------------------------------------------------------
const radios = (nom, options, valeur, requis = false) => Object.entries(options).map(([v, lib]) => el('label', { class: 'inline' },
  el('input', { type: 'radio', name: nom, value: v, checked: v === valeur, required: requis }), lib));

/*
 * Champs obligatoires (création d'un signalement ou d'un lieu habituel) : rien
 * n'est coché d'avance, il faut choisir — « Non précisé » compris si on ne sait pas.
 */
const legende = (texte, obligatoire) => el('legend', { text: obligatoire ? `${texte} *` : texte });

export function champSexe(valeur = '', { obligatoire = false } = {}) {
  return el('fieldset', {}, legende('Sexe', obligatoire),
    radios('sexe', { ...SEXES, '': 'Non précisé' }, obligatoire ? null : (valeur || ''), obligatoire));
}

/** Âge : tranche, « Autre » (texte libre) ou non précisé. Lire avec lireAge(). */
export function champAge(valeur = '', { obligatoire = false } = {}) {
  const connu = obligatoire || valeur in AGES || valeur === '';
  const autre = el('input', { type: 'text', name: 'age_autre', maxlength: 40, 'aria-label': 'Autre âge',
    value: connu ? '' : valeur, placeholder: 'Ex. environ 60 ans, mineur…' });
  autre.hidden = connu;
  const options = { ...AGES, autre: 'Autre :', '': 'Non précisé' };
  const coche = obligatoire ? null : (connu ? valeur : 'autre');
  const champ = el('fieldset', { class: 'champ-age' }, legende('Âge', obligatoire),
    radios('age_choix', options, coche, obligatoire), autre);
  champ.addEventListener('change', (e) => {
    if (e.target.name !== 'age_choix') return;
    autre.hidden = e.target.value !== 'autre';
    autre.required = obligatoire && !autre.hidden;
    if (!autre.hidden) autre.focus();
  });
  return champ;
}

export function lireAge(v) {
  return v.age_choix === 'autre' ? (v.age_autre || '').trim() : (v.age_choix || '');
}

export function champTelephone(valeur = '') {
  return el('div', {},
    el('label', { for: 'f-telephone', text: 'Téléphone' }),
    el('input', { id: 'f-telephone', name: 'telephone', type: 'tel', maxlength: 30, value: valeur || '',
      autocomplete: 'off', inputmode: 'tel' }));
}

/** Adresse + arrondissement (déduit automatiquement de l'adresse, modifiable). */
export function champsLieu({ adresse = '', arrondissement = '', obligatoire = false } = {}) {
  const champAdresse = el('input', { id: 'f-adresse-saisie', name: 'adresse', type: 'text', maxlength: 200,
    value: adresse || '', placeholder: 'Ex. 12 rue de Rivoli, 75004 Paris' });
  const codes = Object.keys(ARRONDISSEMENTS).sort((a, b) => (a.length - b.length) * -1 || a.localeCompare(b));
  // obligatoire : il faut choisir (« Non précisé » = valeur « np », enregistrée vide)
  const choix = el('select', { id: 'f-arrondissement', name: 'arrondissement', required: obligatoire },
    el('option', { value: '', text: obligatoire ? '— Choisir —' : 'À préciser' }),
    obligatoire && el('option', { value: 'np', text: 'Non précisé' }),
    codes.map((c) => el('option', { value: c, text: ARRONDISSEMENTS[c], selected: c === arrondissement })));
  let auto = !arrondissement;
  choix.addEventListener('change', () => { auto = !choix.value; });
  const deduire = () => { if (auto) choix.value = arrondissementDepuisAdresse(champAdresse.value); };
  champAdresse.addEventListener('input', deduire);
  deduire();
  return el('div', { class: 'champs-lieu' },
    el('label', { for: 'f-arrondissement', text: obligatoire ? 'Arrondissement *' : 'Arrondissement' }), choix,
    el('label', { for: 'f-adresse-saisie', text: 'Adresse' }), champAdresse);
}

/** Arrondissement saisi (« Non précisé » → vide). */
export const lireArrondissement = (v) => (v.arrondissement === 'np' ? '' : (v.arrondissement || ''));

/** Met l'adresse trouvée dans le champ, sauf si le bénévole l'a déjà modifiée. */
export function remplirAdresse(form, adresse) {
  const champ = form?.querySelector('#f-adresse-saisie');
  if (!champ || !adresse || champ.value.trim()) return;
  champ.value = adresse;
  champ.dispatchEvent(new Event('input'));
}

/** Ligne « Homme · 26-45 ans · 📞 06… » et adresse d'une fiche (rien si vide). */
export function blocIdentite(p) {
  const morceaux = [SEXES[p.sexe], libelleAge(p.age)].filter(Boolean);
  const lieu = [p.adresse, !p.adresse?.includes(String(p.arrondissement)) && ARRONDISSEMENTS[p.arrondissement]]
    .filter(Boolean).join(' · ');
  if (!morceaux.length && !p.telephone && !lieu) return null;
  return el('div', { class: 'bloc-identite' },
    (morceaux.length || p.telephone) && el('p', {},
      morceaux.join(' · '),
      p.telephone && morceaux.length ? ' · ' : '',
      p.telephone && el('a', { href: `tel:${p.telephone.replace(/[^\d+]/g, '')}`, text: `📞 ${p.telephone}` })),
    lieu && el('p', { class: 'doux', text: `📍 ${lieu}` }));
}

/** Lit les valeurs d'un formulaire (cases à cocher multiples → tableau). */
export function lireFormulaire(form) {
  const fd = new FormData(form);
  const res = {};
  for (const [k, v] of fd.entries()) {
    const cases = form.querySelectorAll(`input[type=checkbox][name="${k}"]`);
    if (cases.length > 1) (res[k] ||= []).push(v);
    else if (cases.length === 1) res[k] = true;
    else res[k] = typeof v === 'string' ? v.trim() : v;
  }
  form.querySelectorAll('input[type=checkbox]').forEach((c) => {
    const n = form.querySelectorAll(`input[type=checkbox][name="${c.name}"]`).length;
    if (!(c.name in res)) res[c.name] = n > 1 ? [] : false;
  });
  return res;
}

export { vider };
