// Paramètres de l'association (page « Paramètres » de l'admin) : couleurs des
// points, durées de conservation, dons, motifs de refus, fonctions activées,
// maraudes du soir et leurs arrondissements.
// Lus dans la base au démarrage ; sans réseau, les derniers connus ; sans
// rien, les valeurs par défaut ci-dessous. Jamais de donnée sur une personne.
import { CONFIG, DONS, sb, ARRONDISSEMENTS } from './commun.js';

const CLE = 'maraudes_parametres';

export const DONS_PAR_DEFAUT = { ...DONS };

export const MOTIFS_REFUS_PAR_DEFAUT = [
  'Doublon : personne déjà sur la carte',
  'Déjà signalé par une autre équipe',
  'Informations insuffisantes',
  'Erreur de saisie',
  'Hors de la zone couverte',
];

/** Fonctions que l'association peut désactiver (toutes actives par défaut). */
export const FONCTIONS = {
  autour: ['Autour de moi et itinéraire du soir', 'Bouton 👥 des bénévoles : personnes les plus proches, itinéraire.'],
  google_maps: ['Liens « Google Maps »', 'Itinéraire vers une personne ou une étape : seules ses coordonnées sont envoyées à Google.'],
  passage_express: ['Passage express', 'Boutons ⚡ préréglés sur les fiches (réglés dans l\'onglet Soirée).'],
  regroupement: ['Regroupement des points', 'Carte vue de loin : une bulle « 12 » remplace 12 personnes proches '
    + '(rouge si l\'une a un besoin à faire) ; la toucher rapproche la carte.'],
};

export const MAX_HEURES_MODIFICATION = 168; // une semaine (public.delai_modification_heures)
export const LIMITES = { dons: 20, motifs: 10, libelle: 40, motif: 80 };

// Colonnes de la main courante (Paramètres) : titres renommés et colonnes ajoutées. Mêmes règles dans
// public.main_courante_copie (CTE aj, affiches) : clés et titres d'origine dans cet ordre, 10 colonnes
// ajoutées au plus (identifiant « c1 »…, titre non vide, format connu), titres de 60 caractères au plus.
export const COLONNES_BASE = [
  ['signale_par', 'Signalé par (nom et prénom)'], ['mail', 'Signalé par (adresse mail)'], ['horodateur', 'Horodateur'],
  ['arrondissement', 'Arrondissement'], ['adresse', 'Adresse, description du lieu'], ['sexe', 'Sexe'], ['age', 'Âge'],
  ['prenom', 'Prénom ou signe particulier'], ['telephone', 'Téléphone'], ['action', 'Action initiée (éventuellement)'],
  ['requete', 'Requête, suite à donner'], ['precisions', 'Précisions'], ['statut', 'Statut'], ['regle', 'Réglé'], ['fiche', 'Fiche'],
];
/** Formats de réponse d'une colonne ajoutée : [libellé, explication]. */
export const FORMATS_COLONNE = {
  texte: ['Texte court', 'Une ligne (200 caractères au plus).'],
  texte_long: ['Texte long', 'Plusieurs lignes (500 caractères au plus).'],
  nombre: ['Nombre', 'Un nombre entier ou décimal.'],
  date: ['Date', 'Un jour (calendrier).'],
  oui_non: ['Oui / Non', 'Deux boutons : Oui ou Non.'],
  choix: ['Liste de choix (une réponse)', 'Une seule réponse parmi celles que vous écrivez.'],
  choix_multiples: ['Liste de choix (plusieurs réponses)', 'Une ou plusieurs réponses parmi celles que vous écrivez.'],
};
export const LIMITES_COLONNES = { colonnes: 10, titre: 60, aide: 150, choix: 20, libelle_choix: 40 };
const nettoye = (t, max) => (typeof t === 'string' ? t.trim().replace(/\s+/g, ' ').slice(0, max) : '');

/**
 * Réglage des colonnes vérifié : { titres: { cle: titre }, ajoutees: [{ id, titre, format, choix, rattachement,
 * obligatoire, aide }], dernier } — `dernier` : plus grand numéro d'identifiant déjà donné (une colonne retirée ne
 * prête jamais le sien à une nouvelle : ses anciennes réponses n'y apparaîtraient pas par erreur).
 */
export function colonnesValides(v) {
  const o = objet(v);
  const t = objet(o.titres);
  const titres = Object.fromEntries(COLONNES_BASE.map(([cle]) => [cle, nettoye(t[cle], LIMITES_COLONNES.titre)])
    .filter(([, titre]) => titre));
  const ids = new Set();
  const ajoutees = (Array.isArray(o.ajoutees) ? o.ajoutees : [])
    .filter((c) => c && /^c\d{1,2}$/.test(c.id) && !ids.has(c.id) && ids.add(c.id)
      && nettoye(c.titre, LIMITES_COLONNES.titre) && c.format in FORMATS_COLONNE)
    .slice(0, LIMITES_COLONNES.colonnes)
    .map((c) => ({
      id: c.id,
      titre: nettoye(c.titre, LIMITES_COLONNES.titre),
      format: c.format,
      choix: c.format.startsWith('choix')
        ? [...new Set((Array.isArray(c.choix) ? c.choix : []).map((x) => nettoye(x, LIMITES_COLONNES.libelle_choix)).filter(Boolean))]
          .slice(0, LIMITES_COLONNES.choix)
        : [],
      rattachement: c.rattachement === 'personne' ? 'personne' : 'signalement',
      obligatoire: c.obligatoire === true,
      aide: nettoye(c.aide, LIMITES_COLONNES.aide),
    }));
  const numeros = ajoutees.map((c) => Number(c.id.slice(1)));
  const dernier = Math.max(0, ...numeros, Number.isInteger(o.dernier) && o.dernier <= 99 ? o.dernier : 0);
  return { titres, ajoutees, dernier };
}

/** Titre affiché d'une colonne d'origine (renommée dans les Paramètres, sinon celui d'origine). */
export const titreColonne = (cle) => PARAMETRES.colonnes_main_courante.titres[cle]
  || COLONNES_BASE.find(([c]) => c === cle)?.[1] || cle;
/** Colonnes ajoutées en vigueur. */
export const colonnesAjoutees = () => PARAMETRES.colonnes_main_courante.ajoutees;

/**
 * Texte d'une réponse dans la main courante (public._texte_colonne, à garder identique) :
 * liste « a, b », oui/non « Oui » / « Non », date AAAA-MM-JJ « JJ/MM/AAAA ».
 */
export function texteColonne(v) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? 'Oui' : 'Non';
  if (typeof v === 'object') return ''; // réponse illisible
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v.split('-').reverse().join('/');
  return String(v);
}

/** Unités des seuils de couleur : [durée en heures, singulier, pluriel, abrégé]. */
export const UNITES_DUREE = {
  heures: [1, 'heure', 'heures', 'h'],
  jours: [24, 'jour', 'jours', 'j'],
  semaines: [24 * 7, 'semaine', 'semaines', 'sem.'],
  mois: [24 * 30, 'mois', 'mois', 'mois'],
  annees: [24 * 365, 'an', 'ans', 'an'],
};
export const MAX_NOMBRE_DUREE = 999;
const MAX_HEURES_SEUIL = 24 * 365 * 10;
const estUnite = (u) => typeof u === 'string' && Object.prototype.hasOwnProperty.call(UNITES_DUREE, u);
/** { nombre: 3, unite: 'mois' } → 2160 (heures). */
export const enHeures = (d) => d.nombre * UNITES_DUREE[d.unite][0];
/** « 48 heures », « 1 mois », « 2 ans ». */
export const dureeEnMots = (d) => `${d.nombre} ${UNITES_DUREE[d.unite][d.nombre > 1 ? 2 : 1]}`;
/** « 48 h », « 7 j », « 2 ans ». */
export const dureeCourte = (d) => (d.unite === 'annees' ? dureeEnMots(d) : `${d.nombre} ${UNITES_DUREE[d.unite][3]}`);
/** Durée valable, sinon null. */
export function dureeValide(v) {
  const d = v && typeof v === 'object' ? v : {};
  if (!estUnite(d.unite) || !Number.isInteger(d.nombre) || d.nombre < 1 || d.nombre > MAX_NOMBRE_DUREE) return null;
  const r = { nombre: d.nombre, unite: d.unite };
  return enHeures(r) <= MAX_HEURES_SEUIL ? r : null;
}

// Maraudes du soir (4 au plus, chacune sa couleur sur la carte) et arrondissements où elles tournent
export const MAX_MARAUDES = 4;
export const IDS_MARAUDES = ['m1', 'm2', 'm3', 'm4'];
export const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export const LONGUEUR_NOM_MARAUDE = 30;
// taille maximale du planning enregistré (caractères ; la base refuse au-delà de 100 000 octets)
export const TAILLE_MAX_ZONES = 90000;
export const heureValide = (h) => typeof h === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(h);
export const dateValide = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

const defaut = () => ({
  couleurs: {
    vert: { nombre: CONFIG.seuilRecentHeures, unite: 'heures' },
    orange: { nombre: Math.round(CONFIG.seuilAncienHeures / 24), unite: 'jours' },
  },
  conservation: { archivage_jours: 30, purge_jours: 365 },
  dons: Object.entries(DONS_PAR_DEFAUT).map(([cle, libelle]) => ({ cle, libelle, actif: true })),
  motifs_refus: [...MOTIFS_REFUS_PAR_DEFAUT],
  fonctions: Object.fromEntries(Object.keys(FONCTIONS).map((f) => [f, true])),
  // « Absente lors des 3 derniers passages » : signalé à l'admin (et sur la fiche), rien d'automatique
  absences: { seuil: 3 },
  // le chef modifie son propre passage ou besoin pendant ce nombre d'heures après l'envoi (0 = jamais)
  modification_chef: { heures: 12 },
  maraudes: [{ id: 'm1', nom: 'Maraude', debut: '19:00', fin: '00:00' }],
  // { semaine: { lundi: { m1: ['75003', …] }, … }, exceptions: { m1: { 'AAAA-MM-JJ': ['75003', …] }, … } }
  // (exceptions : une liste de soirées par maraude ; [] = pas de cette maraude ce soir-là)
  zones_maraudes: { semaine: {}, exceptions: {}, inactifs: {} },
  // « Arrondissements mis en évidence » : zone entourée et bandeau, de midi le jour de la maraude à 9 h le lendemain
  mise_en_evidence: { actif: true, de: '12:00', a: '09:00' },
  // titres renommés et colonnes ajoutées de la main courante (questions posées dans les signalements)
  colonnes_main_courante: { titres: {}, ajoutees: [], dernier: 0 },
});

export const PAR_DEFAUT = defaut();
/** Valeurs en vigueur (mises à jour par appliquerParametres). */
export const PARAMETRES = defaut();
/** Clés enregistrées dans la base (les autres sont aux valeurs par défaut). */
export const personnalises = new Set();

const DONS_MASQUES = new Set();
const entier = (v, min, max, sinon) => (Number.isInteger(v) && v >= min && v <= max ? v : sinon);
const objet = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** Applique les lignes { cle, valeur } lues dans la base (valeurs vérifiées, sinon par défaut). */
export function appliquerParametres(lignes) {
  const v = Object.fromEntries((Array.isArray(lignes) ? lignes : []).map((l) => [l.cle, l.valeur]));
  personnalises.clear();
  Object.keys(v).forEach((k) => personnalises.add(k));

  // Seuils de couleur : nombre et unité ; ancien format (vert_heures, orange_jours) encore lu
  const c = objet(v.couleurs);
  const vert = dureeValide(c.vert)
    || (entier(c.vert_heures, 1, 720, 0) ? { nombre: c.vert_heures, unite: 'heures' } : { ...PAR_DEFAUT.couleurs.vert });
  let orange = dureeValide(c.orange)
    || (entier(c.orange_jours, 1, 365, 0) ? { nombre: c.orange_jours, unite: 'jours' } : { ...PAR_DEFAUT.couleurs.orange });
  if (enHeures(orange) <= enHeures(vert)) orange = { nombre: Math.ceil(enHeures(vert) / 24) + 1, unite: 'jours' };
  PARAMETRES.couleurs = { vert, orange };
  CONFIG.seuilRecentHeures = enHeures(vert);
  CONFIG.seuilAncienHeures = enHeures(orange);

  const k = objet(v.conservation);
  PARAMETRES.conservation = {
    archivage_jours: entier(k.archivage_jours, 1, 3650, PAR_DEFAUT.conservation.archivage_jours),
    purge_jours: entier(k.purge_jours, 30, 3650, PAR_DEFAUT.conservation.purge_jours),
  };

  // Dons : l'ordre et les libellés choisis ; un don masqué reste lisible dans l'historique
  const liste = (Array.isArray(v.dons) ? v.dons : PAR_DEFAUT.dons)
    .filter((d) => d && /^[a-z0-9_]{1,30}$/.test(d.cle) && typeof d.libelle === 'string' && d.libelle.trim())
    .slice(0, LIMITES.dons);
  for (const cle of Object.keys(DONS)) delete DONS[cle];
  DONS_MASQUES.clear();
  for (const d of liste) {
    DONS[d.cle] = d.libelle.trim().slice(0, LIMITES.libelle);
    if (d.actif === false) DONS_MASQUES.add(d.cle);
  }
  for (const [cle, libelle] of Object.entries(DONS_PAR_DEFAUT)) {
    if (!(cle in DONS)) { DONS[cle] = libelle; DONS_MASQUES.add(cle); }
  }
  PARAMETRES.dons = Object.entries(DONS).map(([cle, libelle]) => ({ cle, libelle, actif: !DONS_MASQUES.has(cle) }));

  const motifs = (Array.isArray(v.motifs_refus) ? v.motifs_refus : PAR_DEFAUT.motifs_refus)
    .filter((m) => typeof m === 'string' && m.trim()).map((m) => m.trim().slice(0, LIMITES.motif)).slice(0, LIMITES.motifs);
  PARAMETRES.motifs_refus = motifs;

  const f = objet(v.fonctions);
  PARAMETRES.fonctions = Object.fromEntries(Object.keys(FONCTIONS).map((nom) => [nom, f[nom] !== false]));

  PARAMETRES.absences = { seuil: entier(objet(v.absences).seuil, 2, 20, PAR_DEFAUT.absences.seuil) };
  // même règle que public.delai_modification_heures : 0 à 168 h, sinon 12
  PARAMETRES.modification_chef = {
    heures: entier(objet(v.modification_chef).heures, 0, MAX_HEURES_MODIFICATION, PAR_DEFAUT.modification_chef.heures),
  };

  const ids = new Set();
  const maraudes = (Array.isArray(v.maraudes) ? v.maraudes : [])
    .filter((m) => m && IDS_MARAUDES.includes(m.id) && !ids.has(m.id) && ids.add(m.id)
      && typeof m.nom === 'string' && m.nom.trim() && heureValide(m.debut) && heureValide(m.fin))
    .slice(0, MAX_MARAUDES)
    .map((m) => ({ id: m.id, nom: m.nom.trim().slice(0, LONGUEUR_NOM_MARAUDE), debut: m.debut, fin: m.fin }));
  PARAMETRES.maraudes = maraudes.length ? maraudes : PAR_DEFAUT.maraudes.map((m) => ({ ...m }));
  PARAMETRES.zones_maraudes = zonesValides(v.zones_maraudes, PARAMETRES.maraudes);

  PARAMETRES.colonnes_main_courante = colonnesValides(v.colonnes_main_courante);

  const e = objet(v.mise_en_evidence);
  PARAMETRES.mise_en_evidence = {
    actif: e.actif !== false,
    de: heureValide(e.de) ? e.de : PAR_DEFAUT.mise_en_evidence.de,
    a: heureValide(e.a) ? e.a : PAR_DEFAUT.mise_en_evidence.a,
  };
}

/** Arrondissements connus, sans doublon. */
const codesValides = (l) => [...new Set((Array.isArray(l) ? l : []).filter((c) => typeof c === 'string' && c in ARRONDISSEMENTS))];

/** Arrondissements d'une soirée : { m1: ['75003', …] } (maraudes connues, codes connus, sans doublon). */
function journeeValide(j, maraudes) {
  const o = objet(j);
  return Object.fromEntries(maraudes.map((m) => [m.id, codesValides(o[m.id])]).filter(([, codes]) => codes.length));
}

/** Planning de la semaine et soirées différentes (exceptions) de chaque maraude, vérifiés. */
export function zonesValides(z, maraudes = PARAMETRES.maraudes) {
  const o = objet(z);
  const semaine = objet(o.semaine);
  let exceptions = objet(o.exceptions);
  // ancienne forme { 'AAAA-MM-JJ': { m1: […] } } : l'exception valait pour toutes les maraudes de la soirée
  const anciennes = Object.keys(exceptions).filter(dateValide);
  if (anciennes.length) {
    const ancien = exceptions;
    exceptions = Object.fromEntries(maraudes.map((m) => [m.id, Object.fromEntries(anciennes.map((d) => [d, objet(ancien[d])[m.id]]))]));
  }
  return {
    semaine: Object.fromEntries(JOURS.map((j) => [j, journeeValide(semaine[j], maraudes)])
      .filter(([, journee]) => Object.keys(journee).length)),
    exceptions: Object.fromEntries(maraudes.map((m) => {
      const soirees = objet(exceptions[m.id]);
      return [m.id, Object.fromEntries(Object.keys(soirees).filter(dateValide).sort().map((d) => [d, codesValides(soirees[d])]))];
    }).filter(([, soirees]) => Object.keys(soirees).length)),
    // jours où la maraude ne tourne pas (absent : elle tourne tous les jours, comme avant ce réglage)
    inactifs: Object.fromEntries(maraudes.map((m) => {
      const jours = Array.isArray(objet(o.inactifs)[m.id]) ? objet(o.inactifs)[m.id] : [];
      return [m.id, JOURS.filter((j) => jours.includes(j))];
    }).filter(([, jours]) => jours.length)),
  };
}

/** Dons proposés dans les formulaires : les dons masqués n'y sont plus, sauf s'ils sont déjà cochés. */
export const donsProposes = (coches = []) => Object.entries(DONS).filter(([cle]) => !DONS_MASQUES.has(cle) || coches.includes(cle));

export const fonctionActive = (nom) => PARAMETRES.fonctions[nom] !== false;

/** Applique et retient (pour un démarrage sans réseau) les paramètres lus dans la base. */
export function retenirParametres(lignes) {
  appliquerParametres(lignes);
  try { localStorage.setItem(CLE, JSON.stringify(lignes)); } catch { /* non retenu */ }
}

/** Au démarrage : les derniers connus tout de suite, puis ceux de la base. */
export async function chargerParametres() {
  try { appliquerParametres(JSON.parse(localStorage.getItem(CLE) || 'null')); } catch { appliquerParametres(null); }
  if (!sb) return;
  const { data, error } = await sb.from('parametres').select('cle, valeur');
  if (!error && data) retenirParametres(data); // table absente (base pas encore à jour) ou hors ligne : on garde
}

/** Requête des paramètres, à joindre aux rechargements complets. */
export const requeteParametres = () => sb.from('parametres').select('cle, valeur');
