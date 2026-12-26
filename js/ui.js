// Éléments d'interface partagés : panneau du bas, formulaires de saisie.
import {
  el, vider, TYPES_PASSAGE, CATEGORIES_BESOIN, SEXES, AGES, ARRONDISSEMENTS,
  libelleAge, arrondissementDepuisAdresse, dateRelative, sb, toast, messageErreur, auteursPossibles,
} from './commun.js';
import { donsProposes, colonnesAjoutees, texteColonne } from './parametres.js';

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
  legendeNote = 'Note sur cette rencontre', verbe = 'je signale', seulementMaintenant = false } = {}) {
  // équipier : toujours « Je suis en maraude » (ni a posteriori, ni hors maraude)
  if (seulementMaintenant) cadre = 'maintenant';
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
  const cadres = seulementMaintenant ? ['maintenant'] : avecHorsMaraude ? ['maintenant', 'apres', 'hors'] : ['maintenant', 'apres'];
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

/**
 * « Personne absente » : êtes-vous en maraude ? (rien de coché d'avance) Oui, ou non : j'étais
 * en maraude et je le signale a posteriori (date et heure) ; avec `remontee` (administrateur),
 * aussi « un bénévole m'a fait remonter son absence » :
 * date et heure, et `qui` (le choix du bénévole, montré seulement là). Note facultative.
 * Lire avec lireAbsence().
 */
export function champAbsence({ remontee = false, qui = null, seulementMaintenant = false } = {}) {
  const libelles = {
    maintenant: ['Oui, je suis ', 'en maraude'],
    apres: ['Non, j\'étais en maraude, je signale ', 'a\u00a0posteriori'],
    remontee: ['Non, un bénévole m\'a fait ', 'remonter son absence'],
  };
  const cadres = seulementMaintenant ? ['maintenant'] : remontee ? ['maintenant', 'apres', 'remontee'] : ['maintenant', 'apres'];
  const date = el('input', { id: 'f-absence-date', name: 'quand_date', type: 'date' });
  const heure = el('input', { id: 'f-absence-heure', name: 'quand_heure', type: 'time' });
  const legendeQuand = el('legend', { text: 'Quand ? (à peu près) *' });
  const blocQuand = el('fieldset', { class: 'bloc-quand' }, legendeQuand,
    el('div', { class: 'quand' },
      el('div', {}, el('label', { for: 'f-absence-date', text: 'Date' }), date),
      el('div', {}, el('label', { for: 'f-absence-heure', text: 'Heure' }), heure)));
  const blocQui = qui && el('div', { class: 'bloc-qui' }, qui);
  const champ = el('fieldset', { class: 'groupe-formulaire champ-absence' },
    el('legend', { text: 'L\'absence' }),
    // pas de réponse cochée d'avance : le déclarant dit s'il est en maraude
    el('fieldset', {}, el('legend', { text: 'Êtes-vous en maraude ? *' }),
      el('div', { class: 'choix-cadre' }, cadres.map((c) => el('label', { class: 'inline' },
        el('input', { type: 'radio', name: 'cadre', value: c, required: true, checked: seulementMaintenant }),
        el('span', {}, libelles[c][0], el('strong', { text: libelles[c][1] })))))),
    blocQui, blocQuand,
    el('label', { for: 'f-absence-note', text: 'Note (facultatif)' }),
    el('textarea', { id: 'f-absence-note', name: 'note', maxlength: 500,
      placeholder: 'Ex. abri vide, affaires encore là, voisin interrogé…' }));

  const maj = () => {
    const c = champ.querySelector('input[name=cadre]:checked')?.value || '';
    const avecDate = c === 'apres' || c === 'remontee';
    blocQuand.hidden = !avecDate;
    legendeQuand.textContent = c === 'remontee' ? 'Quand la personne était-elle absente ? (à peu près) *'
      : 'Date et heure approximatives du passage *';
    date.disabled = heure.disabled = !avecDate;
    date.required = heure.required = avecDate;
    const aujourdhui = new Date();
    date.max = jourLocal(aujourdhui);
    date.min = jourLocal(new Date(aujourdhui.getTime() - JOURS_APRES_COUP * 864e5));
    if (blocQui) {
      blocQui.hidden = c !== 'remontee';
      blocQui.querySelectorAll('select').forEach((s) => {
        s.disabled = c !== 'remontee';
        s.required = c === 'remontee';
      });
    }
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

/** Données d'un passage « Personne absente » (cf. lireRencontre : `fait_le`, `saisi_le` si daté). */
export function lireAbsence(v) {
  const datee = (v.cadre === 'apres' || v.cadre === 'remontee') && v.quand_date && v.quand_heure;
  return {
    ...(datee ? { fait_le: new Date(`${v.quand_date}T${v.quand_heure}`).toISOString(), saisi_le: new Date().toISOString() } : {}),
    passage_type: 'absent',
    dons: [],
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
// catégorie dont les précisions sont obligatoires même dans un simple passage
export const PRECISIONS_OBLIGATOIRES = 'autre';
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
 * attendu (contrôlé à l'envoi par le formulaire). `valeurs` : besoins déjà
 * saisis (correction par l'administrateur), cochés et remplis.
 * `precisions` : true (par défaut : Signaler, 📋 Besoin) = précisions obligatoires pour chaque
 * besoin coché ; 'autre' (✅ Passage) = seulement pour « Autre » ; false = jamais (correction
 * par l'administrateur, anciennes saisies).
 */
export function champBesoins(titre = 'Besoins constatés (requête, suite à donner)',
  { obligatoire = false, aucun: avecAucun = true, valeurs = [], precisions: precisionsRequises = true } = {}) {
  const deja = new Map([...valeurs].reverse().map((b) => [b.categorie, b])); // le premier de chaque catégorie
  const champ = el('fieldset', { class: 'champ-besoins' }, legende(titre, obligatoire),
    Object.entries(CATEGORIES_BESOIN).map(([cat, lib]) => {
      const b = deja.get(cat);
      const requise = precisionsRequises === PRECISIONS_OBLIGATOIRES ? cat === PRECISIONS_OBLIGATOIRES : !!precisionsRequises;
      const texte = el('textarea', { name: `besoin_precisions_${cat}`, maxlength: 500, rows: 2, required: requise && !!b,
        'aria-label': `Précisions : ${lib}${requise ? ' (obligatoire)' : ''}`, placeholder: AIDES_BESOIN[cat],
        text: b?.precisions || '' });
      // des espaces seuls ne suffisent pas ; message en clair
      const verifierTexte = () => texte.setCustomValidity(texte.required && !texte.value.trim()
        ? 'Précisez le besoin : que faut-il faire ?' : '');
      texte.addEventListener('input', verifierTexte);
      verifierTexte();
      const details = el('div', { class: 'details-besoin', hidden: !b },
        requise && el('small', { class: 'doux', text: 'Précisions * (que faut-il faire ?)' }),
        texte,
        el('label', { class: 'inline' }, el('input', { type: 'checkbox', name: `besoin_urgent_${cat}`, checked: !!b?.urgent }),
          'Urgent (à voir sous 24-48 h)'),
        cat === 'soin' && el('p', { class: 'aide', text: 'Danger immédiat : appelez le 15.' }));
      return el('div', { class: 'besoin-choix' },
        el('label', { class: 'inline' },
          el('input', { type: 'checkbox', name: 'besoin_categorie', value: cat, checked: !!b,
            onchange: (e) => { details.hidden = !e.target.checked; texte.required = requise && e.target.checked; verifierTexte(); } }),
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
/** `par` : qui l'a signalé (nom affiché aux administrateurs et coordinateurs seulement). */
export function ligneBesoin(b, { mention = null, action = null, aFaire = false, enCours = '▶ En cours', par = null, auteur = null,
  modifier = null } = {}) {
  return el('li', { class: `besoin ${b.urgent ? 'urgent' : ''}` },
    modifier,
    el('div', {},
      el('strong', { text: `${b.categorie === 'soin' ? '🩺 ' : ''}${CATEGORIES_BESOIN[b.categorie] || b.categorie}` }),
      b.urgent && el('span', { class: 'etiquette rouge', text: 'Urgent' }),
      aFaire && (b.en_cours_le
        ? el('span', { class: 'etiquette bleu', text: enCours })
        : el('span', { class: 'etiquette orange', text: 'À faire' })),
      mention && el('span', { class: 'etiquette bleu', text: mention })),
    b.precisions && el('div', { class: 'texte-libre', text: b.precisions }),
    (b.signale_le || par) && el('small', { class: 'doux signale-par',
      text: ['Signalé', b.signale_le && dateRelative(b.signale_le), par && `par ${par}`].filter(Boolean).join(' ') }),
    auteur,
    action);
}

// ---------------------------------------------------------------------
// « 👤 Qui et quand » (administrateurs, à tout moment) : le bénévole qui a fait un
// signalement ou un passage, et la date de la rencontre. Le passage, les besoins
// et la main courante (feuille Google comprise) suivent ; la base garde qui a saisi.
// Le bouton est posé à côté de chaque « par X » : main courante, À valider,
// fiches (carte et admin), chronologie.
// ---------------------------------------------------------------------
const TYPES_AUTEUR = ['nouveau_point', 'passage', 'besoin'];

/** Bouton « 👤 Qui et quand » ; `ouvrir` est appelé au toucher. */
export const boutonQuiEtQuand = (ouvrir) => el('button', { type: 'button', class: 'secondaire petit qui-et-quand',
  text: '👤 Qui et quand', title: 'Changer le bénévole qui l\'a fait, ou la date',
  onclick: (e) => { e.stopPropagation(); ouvrir(e.currentTarget); } });

/** La saisie peut-elle changer d'auteur ? (signalement, passage, besoin ; pas refusée, déjà envoyée) */
export const auteurModifiable = (prop) => !!prop && !prop.locale && TYPES_AUTEUR.includes(prop.type) && prop.statut !== 'refusee';

/**
 * Ouvre « Qui et quand » d'une saisie connue seulement par son id (passage ou besoin
 * d'une fiche) : la proposition est relue d'abord. `options` : voir formulaireAuteur.
 */
export async function ouvrirQuiEtQuand(propositionId, options, bouton = null) {
  if (bouton) bouton.disabled = true;
  const { data, error } = await sb.from('propositions')
    .select('id, type, statut, propose_par, saisi_par, propose_le, donnees').eq('id', propositionId).maybeSingle();
  if (bouton) bouton.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  if (!auteurModifiable(data)) { toast('Cette saisie ne peut pas changer d\'auteur (introuvable ou refusée).', 'erreur'); return; }
  ouvrirPanneau(formulaireAuteur(data, options));
}

/**
 * Formulaire « Qui et quand ». `comptes` : [{id, nom_affiche, email?, role}] ;
 * `nomCompte(id)` : nom affiché ; `apres(par)` : appelé après l'enregistrement.
 */
export function formulaireAuteur(prop, { comptes, nomCompte, apres }) {
  const quand = new Date(prop.donnees?.fait_le || prop.propose_le);
  const choix = auteursPossibles(comptes, { desactives: true });
  const connu = choix.some((c) => c.id === prop.propose_par);
  const form = el('form', { class: 'formulaire-auteur', 'data-saisie': '' },
    el('h2', { text: prop.type === 'nouveau_point' ? 'Qui a fait ce signalement, et quand ?' : 'Qui a fait ce passage, et quand ?' }),
    el('p', { class: 'aide', text: 'Par exemple pour une saisie faite par quelqu\'un d\'autre que le bénévole qui a rencontré la personne. '
      + '« Signalé par » de la main courante (et de la feuille Google), le passage et les besoins suivent. '
      + 'Le changement est noté dans la chronologie.' }),
    prop.saisi_par && el('p', { class: 'doux', text: `Saisi par ${nomCompte(prop.saisi_par)}.` }),
    el('label', { for: 'qa-par', text: 'Fait par' }),
    el('select', { id: 'qa-par', name: 'par' },
      !connu && el('option', { value: '', text: prop.propose_par ? nomCompte(prop.propose_par) : 'compte supprimé', selected: true }),
      choix.map((c) => el('option', { value: c.id, selected: c.id === prop.propose_par, text: c.texte }))),
    el('label', { for: 'qa-jour', text: 'Date et heure de la rencontre' }),
    el('div', { class: 'ligne-date-heure' },
      el('input', { type: 'date', id: 'qa-jour', name: 'jour', value: jourLocal(quand), max: jourLocal(new Date()), required: true }),
      el('input', { type: 'time', name: 'heure', value: heureLocale(quand), required: true, 'aria-label': 'Heure' })),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', class: 'succes', text: 'Enregistrer' }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler',
        onclick: () => { if (abandonnerSaisie()) fermerPanneau(true); } })));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = lireFormulaire(form);
    const par = v.par && v.par !== prop.propose_par ? v.par : null;
    let nouvelle = null;
    if (v.jour !== jourLocal(quand) || v.heure !== heureLocale(quand)) {
      nouvelle = new Date(`${v.jour}T${v.heure}`);
      if (Number.isNaN(nouvelle.getTime())) { toast('Date ou heure illisible.', 'erreur'); return; }
      if (nouvelle > new Date()) { toast('La rencontre ne peut pas être dans le futur.', 'erreur'); return; }
    }
    if (!par && !nouvelle) { toast('Rien n\'a été changé.'); return; }
    const bouton = form.querySelector('button[type=submit]');
    bouton.disabled = true;
    const { error } = await sb.rpc('corriger_auteur', { p_id: prop.id, p_par: par, p_quand: nouvelle?.toISOString() ?? null });
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    fermerPanneau(true);
    toast(par ? `Enregistré : fait par ${nomCompte(par)}.` : 'Date enregistrée.', 'ok');
    await apres?.(par);
  });
  return form;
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

/** « 👥 Combien de personnes ? » : 1 = une personne seule ; `valeur` : le dernier nombre connu de la fiche. */
export function champPersonnes(valeur = 1) {
  const champ = el('input', { type: 'number', name: 'nombre', id: 'f-nombre', min: '1', max: '99', step: '1', inputmode: 'numeric', required: true,
    'aria-label': 'Nombre de personnes', value: String(valeur || 1), autocomplete: 'off' });
  return el('fieldset', { class: 'champ-personnes' }, el('legend', { text: '👥 Combien de personnes ?' }),
    compteur(champ, 1, 99, el('small', { text: '1 = une personne seule. Gardé sur la fiche.' })));
}

/** Champ nombre entre deux gros boutons − et +. */
export function compteur(champ, min, max, aide = null) {
  const pas = (n) => el('button', { type: 'button', class: 'secondaire', text: n > 0 ? '+' : '−', 'aria-label': n > 0 ? 'Un de plus' : 'Un de moins',
    onclick: () => {
      const v = parseInt(champ.value, 10);
      champ.value = String(Math.min(max, Math.max(min, (Number.isFinite(v) ? v : 0) + n)));
      champ.dispatchEvent(new Event('input', { bubbles: true }));
    } });
  return el('div', { class: 'compteur' }, pas(-1), champ, pas(1), aide);
}

/** Nombre saisi dans champPersonnes(), de 1 à 99. */
export const lireNombre = (v) => Math.min(99, Math.max(1, parseInt(v.nombre, 10) || 1));

/** « 👥 Groupe de 4 personnes » (rien pour une personne seule). */
export const texteGroupe = (n) => (n > 1 ? `👥 Groupe de ${n} personnes` : '');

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
  const groupe = texteGroupe(p.nombre);
  if (!morceaux.length && !p.telephone && !lieu && !groupe) return null;
  return el('div', { class: 'bloc-identite' },
    groupe && el('p', { class: 'groupe' }, el('strong', { text: groupe })),
    (morceaux.length || p.telephone) && el('p', {},
      morceaux.join(' · '),
      p.telephone && morceaux.length ? ' · ' : '',
      p.telephone && el('a', { href: `tel:${p.telephone.replace(/[^\d+]/g, '')}`, text: `📞 ${p.telephone}` })),
    lieu && el('p', { class: 'doux', text: `📍 ${lieu}` }));
}

// ---------------------------------------------------------------------
// Colonnes ajoutées à la main courante (Paramètres) : une question chacune dans
// les signalements. Réponse du signalement (`colonnes`) ou de la personne
// (`colonnes_personne`, reportée sur sa fiche à la validation).
// ---------------------------------------------------------------------

/** Valeur d'une réponse pour un champ du formulaire (oui/non → « oui »/« non »). */
const valeurChamp = (c, v) => (c.format === 'oui_non' ? (v === true ? 'oui' : v === false ? 'non' : '') : (v ?? ''));

/**
 * Questions des colonnes ajoutées. `valeurs` : réponses déjà données ({ c1: … }), signalement et
 * personne confondus ; `personne` : ne montrer que les questions sur la personne (modification d'une fiche).
 * Rien si aucune colonne n'a été ajoutée.
 */
export function champsColonnes(valeurs = {}, { personne = false } = {}) {
  const colonnes = colonnesAjoutees().filter((c) => !personne || c.rattachement === 'personne');
  if (!colonnes.length) return null;
  return el('fieldset', { class: 'champs-colonnes' },
    el('legend', { text: personne ? 'Autres informations sur la personne' : 'Autres questions' }),
    colonnes.map((c) => {
      const nom = `col_${c.id}`;
      const id = `f-${nom}`;
      const v = valeurChamp(c, valeurs[c.id]);
      const titre = `${c.titre}${c.obligatoire ? ' *' : ''}`;
      const note = [c.rattachement === 'personne' && !personne && 'gardé sur la fiche de la personne', c.aide]
        .filter(Boolean).join(' — ');
      const aide = note && el('small', { class: 'aide', text: note });
      let champ;
      if (c.format === 'oui_non' || c.format === 'choix_multiples') {
        const options = c.format === 'oui_non' ? [['oui', 'Oui'], ['non', 'Non']]
          : [...c.choix, ...(Array.isArray(valeurs[c.id]) ? valeurs[c.id].filter((x) => !c.choix.includes(x)) : [])]
            .map((x) => [x, x]);
        const cases = options.map(([val, lib]) => el('label', { class: 'inline' },
          el('input', c.format === 'oui_non'
            ? { type: 'radio', name: nom, value: val, checked: val === v, required: c.obligatoire }
            : { type: 'checkbox', name: nom, value: val, checked: Array.isArray(v) && v.includes(val) }), lib));
        if (c.format === 'oui_non' && !c.obligatoire) {
          cases.push(el('label', { class: 'inline' }, el('input', { type: 'radio', name: nom, value: '', checked: v === '' }), 'Non précisé'));
        }
        champ = el('fieldset', { class: 'champ-colonne', 'data-colonne': c.id, 'data-format': c.format },
          el('legend', { text: titre }), aide, el('div', { class: 'grille-cases' }, cases));
        if (c.format === 'choix_multiples' && c.obligatoire) {
          // au moins une case cochée
          const verifier = () => {
            const premiere = champ.querySelector('input');
            premiere?.setCustomValidity(champ.querySelector('input:checked') ? '' : 'Cochez au moins une réponse.');
          };
          champ.addEventListener('change', verifier);
          verifier();
        }
        return champ;
      }
      if (c.format === 'choix') {
        const choix = [...c.choix, ...(v && !c.choix.includes(v) ? [v] : [])];
        champ = el('select', { id, name: nom, required: c.obligatoire },
          el('option', { value: '', text: c.obligatoire ? '— Choisir —' : 'Non précisé' }),
          choix.map((x) => el('option', { value: x, text: x, selected: x === v })));
      } else if (c.format === 'texte_long') {
        champ = el('textarea', { id, name: nom, maxlength: 500, required: c.obligatoire, text: String(v) });
      } else {
        champ = el('input', { id, name: nom, required: c.obligatoire, value: String(v), ...{
          texte: { type: 'text', maxlength: 200 },
          nombre: { type: 'number', step: 'any', inputmode: 'decimal' },
          date: { type: 'date' },
        }[c.format] });
      }
      return el('div', { class: 'champ-colonne', 'data-colonne': c.id, 'data-format': c.format },
        el('label', { for: id, text: titre }), aide, champ);
    }));
}

/**
 * Réponses saisies dans les questions des colonnes ajoutées : { colonnes, colonnes_personne }
 * (seulement les réponses données ; `effacer` : une question sur la personne laissée vide vaut null,
 * pour effacer la réponse de sa fiche).
 */
export function lireColonnes(form, { effacer = false } = {}) {
  const res = { colonnes: {}, colonnes_personne: {} };
  for (const c of colonnesAjoutees()) {
    const bloc = form.querySelector(`.champ-colonne[data-colonne="${c.id}"]`);
    if (!bloc) continue;
    let v;
    if (c.format === 'choix_multiples') v = [...bloc.querySelectorAll('input:checked')].map((x) => x.value);
    else if (c.format === 'oui_non') {
      const coche = bloc.querySelector('input:checked')?.value;
      v = coche === 'oui' ? true : coche === 'non' ? false : '';
    } else {
      v = String(bloc.querySelector('input, select, textarea')?.value ?? '').trim();
      if (c.format === 'nombre' && v !== '' && Number.isFinite(Number(v))) v = Number(v);
    }
    const vide = v === '' || (Array.isArray(v) && !v.length);
    const cible = c.rattachement === 'personne' ? res.colonnes_personne : res.colonnes;
    if (!vide) cible[c.id] = v;
    else if (effacer && c.rattachement === 'personne') cible[c.id] = null;
  }
  return res;
}

/** Réponses (sur la personne) d'une fiche : « Chien : Oui » ; rien s'il n'y en a pas. */
export function blocColonnes(reponses = {}) {
  const lignes = colonnesAjoutees().filter((c) => c.rattachement === 'personne')
    .map((c) => [c.titre, texteColonne(reponses?.[c.id])]).filter(([, t]) => t);
  return lignes.length ? el('ul', { class: 'bloc-colonnes' },
    lignes.map(([titre, t]) => el('li', {}, el('span', { class: 'doux', text: `${titre} : ` }), t))) : null;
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

// ---------------------------------------------------------------------
// « 📲 Installer l'application » (menu ☰) : la carte s'installe sur l'écran
// d'accueil du téléphone (icône, plein écran, sans réseau). Rien n'est envoyé
// nulle part : c'est le navigateur qui installe. L'application installée ouvre
// le même site : les mises à jour arrivent toutes seules (sw.js).
// Android (Chrome, Edge, Samsung) : le navigateur propose l'installation
// (« beforeinstallprompt ») → un toucher. iPhone : Apple ne le permet pas,
// on montre les gestes (Partager → « Sur l'écran d'accueil »).
// ---------------------------------------------------------------------
const CLE_INSTALLATION_PROPOSEE = 'maraudes_installation_proposee';
let invitationInstallation = null; // proposition du navigateur, gardée pour le bouton
const surInstallationPossible = new Set();

// écouté dès le chargement du module : le navigateur peut le proposer très tôt
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // pas la petite barre du navigateur : notre bouton à la place
  invitationInstallation = e;
  surInstallationPossible.forEach((f) => f());
});
window.addEventListener('appinstalled', () => {
  invitationInstallation = null;
  document.getElementById('menu-installer')?.remove();
  document.getElementById('bandeau-installer')?.remove();
  toast('Application installée : retrouvez l\'icône « Maraudes » sur l\'écran d\'accueil.', 'ok');
});

/** Ouverte depuis l'icône de l'écran d'accueil (déjà installée) ? */
export function applicationInstallee() {
  return ['standalone', 'fullscreen', 'minimal-ui'].some((m) => window.matchMedia(`(display-mode: ${m})`).matches)
    || navigator.standalone === true;
}

/** iPhone ou iPad (un iPad récent se présente comme un Mac, mais tactile). */
export function appareilApple(ua = navigator.userAgent) {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

const telephone = () => window.matchMedia('(pointer: coarse)').matches;

/** Le bouton du menu a-t-il un sens sur cet appareil ? */
function installationProposable() {
  if (applicationInstallee()) return false;
  return !!invitationInstallation || appareilApple() || telephone();
}

/** Lance l'installation (Android) ou montre comment faire (iPhone, autres navigateurs). */
export async function installerApplication() {
  localStorage.setItem(CLE_INSTALLATION_PROPOSEE, '1');
  document.getElementById('bandeau-installer')?.remove();
  if (invitationInstallation) {
    const invitation = invitationInstallation;
    invitationInstallation = null; // une proposition ne sert qu'une fois
    try {
      await invitation.prompt();
      const choix = await invitation.userChoice;
      if (choix?.outcome !== 'accepted') toast('Installation annulée. Vous pourrez la refaire depuis le menu ☰.');
    } catch { ouvrirPanneau(aideInstallation()); }
    return;
  }
  ouvrirPanneau(aideInstallation());
}

/** Les gestes à faire, quand le navigateur ne sait pas installer d'un toucher. */
export function aideInstallation(apple = appareilApple()) {
  const etapes = apple
    ? ['Touchez le bouton Partager (un carré avec une flèche vers le haut) : en bas de l\'écran, ou en haut à '
        + 'droite sur iPad. Si vous ne le voyez pas, touchez d\'abord « ⋯ ».',
      'Faites défiler puis touchez « Sur l\'écran d\'accueil ».',
      'Touchez « Ajouter » : l\'icône « Maraudes » apparaît sur l\'écran d\'accueil.']
    : ['Ouvrez le menu du navigateur (⋮, en haut à droite dans Chrome).',
      'Touchez « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».',
      'Confirmez : l\'icône « Maraudes » apparaît sur l\'écran d\'accueil.'];
  return el('div', { class: 'aide-installation' },
    el('h2', { text: '📲 Installer l\'application' }),
    el('p', { text: 'Elle s\'ouvrira d\'un toucher, en plein écran, même sans réseau. Les mises à jour se font toutes seules.' }),
    el('ol', {}, etapes.map((t) => el('li', { text: t }))),
    apple
      ? el('p', { class: 'message info', text: 'Lien ouvert depuis WhatsApp ou un e-mail ? Ouvrez-le d\'abord dans Safari '
          + '(« ⋯ » ou ↗, « Ouvrir dans Safari »). Ensuite, dans l\'application, il faudra vous connecter une fois ; '
          + 'si des saisies attendent d\'être envoyées, laissez-les partir avant.' })
      : null,
    el('div', { class: 'rangee-boutons' }, el('button', { type: 'button', text: 'Compris', onclick: () => fermerPanneau() })));
}

/**
 * Bouton « 📲 Installer l'application » dans le menu ☰ (caché une fois installée),
 * et, sur téléphone, une seule proposition à la première ouverture (bandeau en haut).
 */
export function brancherInstallation(menu) {
  const avant = menu?.querySelector('#menu-deconnexion');
  if (!avant || applicationInstallee()) return;
  const bouton = el('button', { type: 'button', id: 'menu-installer', text: '📲 Installer l\'application', hidden: true,
    onclick: () => { menu.hidden = true; installerApplication(); } });
  avant.before(bouton);
  const maj = () => { bouton.hidden = !installationProposable(); };
  maj();
  surInstallationPossible.add(maj);
  // proposée une seule fois, sur téléphone, quand l'installation est vraiment possible
  if (!telephone() || localStorage.getItem(CLE_INSTALLATION_PROPOSEE)) return;
  let essais = 0;
  const proposer = () => {
    if (localStorage.getItem(CLE_INSTALLATION_PROPOSEE) || applicationInstallee()) return;
    if (!invitationInstallation && !appareilApple()) return; // Android : attendre la proposition du navigateur
    // pas par-dessus une fenêtre ouverte ni un autre bandeau du haut : on réessaie un peu plus tard
    if (document.getElementById('panneau') || document.getElementById('bandeau-mise-a-jour')) {
      if (++essais < 20) setTimeout(proposer, 3000);
      return;
    }
    if (document.getElementById('bandeau-installer')) return;
    const fermer = () => { localStorage.setItem(CLE_INSTALLATION_PROPOSEE, '1'); bandeau.remove(); };
    const bandeau = el('div', { class: 'bandeau-mise-a-jour bandeau-installer', id: 'bandeau-installer', role: 'status' },
      el('span', { text: '📲 Installez l\'application sur votre téléphone : un toucher pour l\'ouvrir, même sans réseau.' }),
      el('span', { class: 'boutons-installer' },
        el('button', { type: 'button', text: 'Installer', onclick: installerApplication }),
        el('button', { type: 'button', class: 'secondaire', text: 'Plus tard', onclick: fermer })));
    document.body.append(bandeau);
  };
  setTimeout(proposer, 2500);
  surInstallationPossible.add(() => setTimeout(proposer, 2500));
}
