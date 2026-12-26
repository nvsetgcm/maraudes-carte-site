// Fonctions partagées par toutes les pages : connexion Supabase, rôles,
// affichage sécurisé, messages, dates.
import { CONFIG } from './config.js';

export { CONFIG };

export const configOk =
  !CONFIG.supabaseUrl.includes('VOTRE-PROJET') && !CONFIG.supabaseKey.includes('VOTRE-CLE');

export const sb = configOk
  ? window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;

// ---------------------------------------------------------------------
// Libellés
// ---------------------------------------------------------------------
export const DONS = {
  repas: 'Repas',
  boisson: 'Boisson chaude',
  vetements: 'Vêtements',
  couverture: 'Couverture / duvet',
  hygiene: 'Kit hygiène',
  orientation: 'Fourniture de renseignements / flyer',
  soins: 'Soin secouriste',
  appel_115: 'Signalement au 115',
  autre: 'Autre',
};

// Main courante : catégories de besoins (requête, suite à donner)
export const CATEGORIES_BESOIN = {
  vetements: 'Fournitures, vêtements, duvet...',
  soin: 'Soin secouriste ou médical',
  renseignements: 'Renseignements, suivi',
  autre: 'Autre',
};

export const SEXES = { homme: 'Homme', femme: 'Femme' };

export const AGES = { moins_25: 'Moins de 25 ans', '26_45': '26-45 ans', plus_45: '+ de 45 ans' };

/** Libellé d'un âge : tranche connue ou texte libre (« Autre »). */
export const libelleAge = (age) => AGES[age] || age || '';

/** Arrondissements de Paris (75001…75020) et petite couronne. */
export const ARRONDISSEMENTS = {
  ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [
    `750${String(i + 1).padStart(2, '0')}`, `Paris ${i + 1}${i === 0 ? 'er' : 'e'}`])),
  92: 'Hauts-de-Seine (92)',
  93: 'Seine-Saint-Denis (93)',
  94: 'Val-de-Marne (94)',
};

/** Arrondissement déduit d'une adresse (code postal), ou '' si inconnu. */
export function arrondissementDepuisAdresse(adresse) {
  const cp = String(adresse || '').match(/\b(75\d{3}|9[234]\d{3})\b/)?.[1];
  if (!cp) return '';
  if (cp.startsWith('75')) return cp === '75116' ? '75016' : (ARRONDISSEMENTS[cp] ? cp : '');
  return cp.slice(0, 2);
}

export const TYPES_PASSAGE = {
  visite: 'Visite (contact)',
  apercu: 'Aperçue sans contact',
  absent: 'Personne absente',
};

export const TYPES_PROPOSITION = {
  nouveau_point: 'Nouvelle personne',
  passage: 'Passage',
  modification: 'Modification',
  archivage: 'Départ / archivage',
  besoin: 'Besoin',
};

/** Guides à télécharger (aide de la carte, menu de l'admin) : le guide administrateur
 *  n'est proposé qu'aux administrateurs (ni aux coordinateurs, ni aux bénévoles). */
export const guidesPour = (role) => [
  { id: 'guide-benevoles', texte: '📘 Guide des bénévoles (PDF)', fichier: 'aide/guide-benevoles.pdf' },
  { id: 'fiche-memo', texte: '🗒 Fiche mémo (PDF)', fichier: 'aide/fiche-memo.pdf' },
  role === 'admin' && { id: 'guide-admin', texte: '📕 Guide administrateur (PDF)', fichier: 'aide/guide-admin.pdf' },
].filter(Boolean);

/** Lien de téléchargement d'un guide (fichier du site). */
export const lienGuide = (g, classe) => el('a', { class: classe, id: `lien-${g.id}`, href: g.fichier,
  download: g.fichier.split('/').pop(), text: g.texte });

export const ROLES = {
  en_attente: 'En attente',
  equipier: 'Équipier',
  maraudeur: 'Chef', // rôle interne « maraudeur » : chef de maraude
  coordinateur: 'Coordinateur',
  admin: 'Administrateur',
  desactive: 'Désactivé',
};

/** Comptes qui voient la carte ; parmi eux, ceux qui valident et suivent les besoins. */
export const ROLES_ACTIFS = ['maraudeur', 'coordinateur', 'admin'];
/**
 * Équipier : membre d'une équipe sans chefferie. Carte réduite (zones des maraudes du soir,
 * sans surnom ni description) ; chacune de ses saisies est validée d'abord par le chef
 * de sa maraude. Il n'est pas un compte « actif » pour la base (aucune table lisible).
 */
export const ROLES_CARTE = [...ROLES_ACTIFS, 'equipier'];
export const estEquipier = (role) => role === 'equipier';
export const peutCoordonner = (role) => role === 'coordinateur' || role === 'admin';

/**
 * « Maraude médicale » : elle passe voir des personnes, mais personne n'y a de compte. L'administrateur
 * peut la désigner comme auteur d'un passage, d'un signalement ou d'un règlement (même numéro dans schema.sql).
 */
export const MARAUDE_MEDICALE = '0000d0c0-0000-4000-8000-000000000001';
export const NOM_MEDICALE = 'Maraude médicale';

/** Auteurs à proposer : [{id, texte}], la maraude médicale d'abord, puis les comptes actifs, puis les désactivés (`desactives`). */
export function auteursPossibles(comptes, { desactives = false, sauf = null } = {}) {
  const nom = (c) => c.nom_affiche || c.email || '(sans nom)';
  return [{ id: MARAUDE_MEDICALE, texte: `🩺 ${NOM_MEDICALE}` },
    ...(comptes || []).filter((c) => c.id !== MARAUDE_MEDICALE && c.id !== sauf
      && (ROLES_ACTIFS.includes(c.role) || (desactives && c.role === 'desactive')))
      .sort((a, b) => Number(a.role === 'desactive') - Number(b.role === 'desactive') || nom(a).localeCompare(nom(b), 'fr'))
      .map((c) => ({ id: c.id, texte: `${nom(c)}${c.role === 'desactive' ? ' (désactivé)' : ''}` }))];
}

// ---------------------------------------------------------------------
// Session et rôle
// ---------------------------------------------------------------------
const CLE_PROFIL = 'maraudes_profil';

/** Retourne { session, profil } ou null si non connecté. */
export async function sessionEtProfil() {
  if (!sb) return null;
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;

  const { data, error } = await sb.from('profils').select('*').eq('id', session.user.id).maybeSingle();
  if (!error && data) {
    localStorage.setItem(CLE_PROFIL, JSON.stringify(data));
    return { session, profil: data };
  }
  // réponse sans profil : cet appareil a été déconnecté à distance (téléphone perdu)
  if (!error) { await sessionRevoquee(); return new Promise(() => {}); }
  // Hors ligne : on réutilise le dernier profil connu pour ce compte
  try {
    const cache = JSON.parse(localStorage.getItem(CLE_PROFIL) || 'null');
    if (cache && cache.id === session.user.id) return { session, profil: cache, horsLigne: true };
  } catch { /* ignore */ }
  return { session, profil: null };
}

// Lien interne vers une fiche : carte.html#point=<identifiant> (aucune donnée dans le lien)
export const CLE_APRES_CONNEXION = 'maraudes_apres_connexion';
export const LIEN_FICHE = /^carte\.html#point=[0-9a-f-]{36}$/;

/** Redirige vers la page de connexion si le rôle n'est pas autorisé. */
export async function exigerRole(rolesAutorises) {
  if (!configOk) { location.replace('index.html'); return new Promise(() => {}); }
  const res = await sessionEtProfil();
  if (!res || !res.profil || !rolesAutorises.includes(res.profil.role)) {
    // pas connecté : le lien vers une fiche est retenu pour après la connexion
    const lien = `carte.html${location.hash}`;
    if (!res && LIEN_FICHE.test(lien)) { try { sessionStorage.setItem(CLE_APRES_CONNEXION, lien); } catch { /* ignore */ } }
    location.replace('index.html');
    return new Promise(() => {}); // stoppe la suite du script
  }
  return res;
}

export function pageAccueilPour(role) {
  return peutCoordonner(role) ? 'admin.html' : 'carte.html';
}

// ---------------------------------------------------------------------
// Affichage (js/affichage.js) : mode nuit et taille du texte, dans le menu ☰
// ---------------------------------------------------------------------
const THEMES = { auto: ['automatique', 'nuit'], nuit: ['activé', 'jour'], jour: ['désactivé', 'auto'] };
const TAILLES = { normale: ['normale', 'grande'], grande: ['grande', 'tres-grande'], 'tres-grande': ['très grande', 'normale'] };

export function brancherAffichage(menu) {
  const a = window.affichage;
  const avant = menu?.querySelector('#menu-deconnexion');
  if (!a || !avant) return;
  const theme = el('button', { type: 'button', id: 'menu-theme' });
  const taille = el('button', { type: 'button', id: 'menu-taille' });
  const maj = () => {
    theme.textContent = `🌙 Mode nuit : ${(THEMES[a.lire('theme')] || THEMES.auto)[0]}`;
    taille.textContent = `🔠 Taille du texte : ${(TAILLES[a.lire('taille')] || TAILLES.normale)[0]}`;
  };
  theme.addEventListener('click', () => { a.choisir('theme', (THEMES[a.lire('theme')] || THEMES.auto)[1]); maj(); });
  taille.addEventListener('click', () => { a.choisir('taille', (TAILLES[a.lire('taille')] || TAILLES.normale)[1]); maj(); });
  avant.before(theme, taille);
  maj();
}

export async function deconnexion() {
  const { fileAttente, saisiesRefusees } = await import('./hors-ligne.js');
  const n = fileAttente().length + saisiesRefusees().length;
  const avertissement = n > 1
    ? `${n} saisies n'ont pas encore été envoyées.\nSi vous vous déconnectez maintenant, elles seront perdues. Continuer ?`
    : 'Une saisie n\'a pas encore été envoyée.\nSi vous vous déconnectez maintenant, elle sera perdue. Continuer ?';
  if (n > 0 && !confirm(avertissement)) return;
  await effacerAppareil();
  await sb.auth.signOut().catch(() => {});
  location.replace('index.html');
}

/** E-mail et mot de passe du planning des maraudes (admin, planning.js) : retenus sur l'appareil, effacés à la déconnexion. */
export const CLE_ACCES_PLANNING = 'maraudes_planning_acces';
/** Tout ce que l'écran du planning garde sur l'appareil commence ainsi (accès, historique, noms, planning et journal récents…). */
export const PREFIXE_PLANNING = 'maraudes_planning_';
/** Efface de l'appareil tout ce qui vient du planning des maraudes. */
export function effacerPlanningAppareil() {
  for (const cle of Object.keys(localStorage)) if (cle.startsWith(PREFIXE_PLANNING)) localStorage.removeItem(cle);
}

/** Compte rendu de maraude en cours de saisie (admin, compte-rendu.js) : 24 h, effacé à la déconnexion. */
export const CLE_COMPTE_RENDU = 'maraudes_compte_rendu';

/** Rien ne reste sur le téléphone : saisies, brouillon, itinéraire, consignes lues, profil, paramètres, accès au planning. */
async function effacerAppareil() {
  const { effacerSaisies } = await import('./hors-ligne.js');
  effacerSaisies();
  for (const cle of ['maraudes_brouillon', 'maraudes_itineraire', 'maraudes_consignes_lues', 'maraudes_parametres', CLE_PROFIL,
    'maraudes_chef', 'maraudes_accueil_equipier', CLE_ACCES_PLANNING, CLE_COMPTE_RENDU,
    CLE_ERREURS]) {
    localStorage.removeItem(cle);
  }
  effacerPlanningAppareil();
}

export const CLE_DECONNECTE = 'maraudes_deconnecte_a_distance';

/**
 * Un administrateur a « déconnecté partout » ce compte (téléphone perdu ou
 * volé) : tout ce qui reste sur l'appareil est effacé, sans question, puis
 * retour à la page de connexion, qui l'explique.
 */
export async function sessionRevoquee() {
  await effacerAppareil();
  try { sessionStorage.setItem(CLE_DECONNECTE, '1'); } catch { /* ignore */ }
  await sb.auth.signOut().catch(() => {});
  location.replace('index.html');
}

// ---------------------------------------------------------------------
// Construction d'éléments (sans innerHTML pour les données saisies :
// protège contre l'injection de code par un texte malveillant)
// ---------------------------------------------------------------------
export function el(tag, attrs = {}, ...enfants) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const c of enfants.flat()) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

export function vider(e) { while (e.firstChild) e.firstChild.remove(); return e; }

/** « 1 proposition », « 2 propositions », « 0 proposition » (accord en français). */
export const nb = (n, singulier, pluriel = `${singulier}s`) => `${n} ${n > 1 ? pluriel : singulier}`;

/** Texte sans accents ni majuscules, pour chercher (« Elodie » trouve « Élodie »). */
export const sansAccents = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Mots d'une recherche, sans accents ni majuscules. */
export const motsRecherche = (q) => sansAccents(String(q ?? '').trim()).split(/\s+/).filter(Boolean);

/**
 * Recherche d'une personne : chaque mot doit se trouver quelque part. Rang du résultat :
 * 0 = tout est dans le surnom, 1 = surnom et lieu (adresse, code postal, arrondissement),
 * 2 = il faut aussi la description (ou le reste) ; -1 = un mot manque.
 */
export function rangRecherche(mots, p, autre = '') {
  const s = sansAccents(p.surnom);
  const lieu = `${s} ${sansAccents([p.adresse, p.arrondissement, ARRONDISSEMENTS[p.arrondissement]].join(' '))}`;
  const tout = `${lieu} ${sansAccents([p.description, autre].join(' '))}`;
  if (!mots.length || !mots.every((m) => tout.includes(m))) return -1;
  if (mots.every((m) => s.includes(m))) return 0;
  return mots.every((m) => lieu.includes(m)) ? 1 : 2;
}

/**
 * Trie des résultats de recherche : surnom d'abord (ceux qui commencent par le premier mot
 * en tête), puis lieu, puis description ; l'ordre d'origine est gardé à rang égal.
 * `fiche(x)` donne les champs de la personne. Renvoie les seuls résultats trouvés.
 */
export function trierRecherche(liste, mots, fiche = (x) => x, autre = () => '') {
  return liste.map((x, i) => {
    const p = fiche(x);
    const rang = rangRecherche(mots, p, autre(x));
    return { x, i, rang, debut: sansAccents(p.surnom).startsWith(mots[0] || '') ? 0 : 1 };
  }).filter((r) => r.rang >= 0)
    .sort((a, b) => a.rang - b.rang || a.debut - b.debut || a.i - b.i)
    .map((r) => r.x);
}

// ---------------------------------------------------------------------
// Messages éphémères
// ---------------------------------------------------------------------
export function toast(message, type = '') {
  let zone = document.getElementById('toasts');
  if (!zone) { zone = el('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(zone); }
  const t = el('div', { class: `toast ${type}` }, el('span', { text: message }));
  if (type === 'erreur') {
    // un message d'erreur reste affiché jusqu'à ce qu'on le touche : il doit pouvoir être lu
    t.setAttribute('role', 'alert');
    t.append(el('span', { class: 'fermer-toast', 'aria-hidden': 'true', text: '✕' }));
    t.addEventListener('click', () => t.remove());
  } else {
    setTimeout(() => t.remove(), 4000);
  }
  zone.append(t);
  while (zone.children.length > 3) zone.firstChild.remove();
}

export function messageErreur(err) {
  const m = (err && (err.message || err.error_description)) || String(err);
  if (/Invalid login credentials/i.test(m)) return 'E-mail ou mot de passe incorrect.';
  if (/Email not confirmed/i.test(m)) return 'Adresse e-mail pas encore confirmée : cliquez sur le lien reçu par e-mail.';
  if (/User already registered/i.test(m)) return 'Un compte existe déjà avec cet e-mail.';
  if (/Password should be at least/i.test(m)) return 'Mot de passe trop court (8 caractères minimum).';
  if (/rate limit/i.test(m)) return 'Trop de tentatives. Réessayez dans quelques minutes.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Pas de connexion réseau.';
  if (/row-level security|permission denied/i.test(m)) return 'Action non autorisée pour votre compte.';
  return m;
}

// ---------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------
const fmtHeure = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fmtComplet = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

export function heuresDepuis(date) {
  if (!date) return Infinity;
  return (Date.now() - new Date(date).getTime()) / 36e5;
}

/** « il y a 3 h », « hier à 21:30 », « lun. 3 déc. » */
export function dateRelative(date) {
  if (!date) return 'jamais';
  const d = new Date(date);
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 1) return 'à l\'instant';
  if (min < 60) return `il y a ${min} min`;
  if (min < 60 * 12) return `il y a ${Math.round(min / 60)} h`;
  const hier = new Date(); hier.setDate(hier.getDate() - 1);
  if (d.toDateString() === new Date().toDateString()) return `aujourd'hui à ${fmtHeure.format(d)}`;
  if (d.toDateString() === hier.toDateString()) return `hier à ${fmtHeure.format(d)}`;
  return `${jourLisible(d)} à ${fmtHeure.format(d)}`;
}

/**
 * « lun. 3 déc. », avec l'année si ce n'est pas l'année en cours (« lun. 3 déc. 2025 ») ;
 * `long` : « lundi 3 décembre ». Une date seule (« 2026-12-03 ») est lue à midi.
 */
export function jourLisible(date, { long = false } = {}) {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T12:00:00` : date);
  return d.toLocaleDateString('fr-FR', { weekday: long ? 'long' : 'short', day: 'numeric', month: long ? 'long' : 'short',
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}

/** Temps écoulé, en mots : « 30 heures », « 12 jours », « 3 semaines », « 4 mois », « 2 ans ». */
export function dureeDepuis(date) {
  const h = (Date.now() - new Date(date).getTime()) / 36e5;
  const j = Math.floor(h / 24);
  const pluriel = (n, mot) => `${n} ${mot}${n > 1 && !mot.endsWith('s') ? 's' : ''}`;
  if (h < 48) return pluriel(Math.max(1, Math.floor(h)), 'heure');
  if (j < 14) return pluriel(j, 'jour');
  if (j < 61) return pluriel(Math.floor(j / 7), 'semaine');
  if (j < 365) return pluriel(Math.floor(j / 30.44), 'mois');
  return pluriel(Math.floor(j / 365.25), 'an');
}

/** Range des lignes par la valeur d'une colonne : Map valeur → [lignes] (bien plus rapide qu'un filter par élément). */
export function grouperPar(lignes, colonne) {
  const groupes = new Map();
  for (const l of lignes) {
    const cle = l[colonne];
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(l);
  }
  return groupes;
}

export function dateComplete(date) { return date ? fmtComplet.format(new Date(date)) : '—'; }

// ---------------------------------------------------------------------
// Application installable / hors ligne
// ---------------------------------------------------------------------
export function enregistrerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
  const dejaControle = !!navigator.serviceWorker.controller;
  // « updateViaCache: none » : la nouvelle version de l'application est cherchée à chaque ouverture
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((r) => r.update()).catch(() => {});
  // Nouvelle version installée : on propose de recharger (jamais d'office, pour
  // ne pas faire perdre une saisie en cours)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!dejaControle || document.getElementById('bandeau-mise-a-jour')) return;
    document.body.append(el('div', { class: 'bandeau-mise-a-jour', id: 'bandeau-mise-a-jour', role: 'status' },
      el('span', { text: 'Nouvelle version de l\'application disponible.' }),
      el('button', { type: 'button', text: 'Recharger', onclick: () => location.reload() })));
  });
}

export function arrondir(coord) { return Math.round(coord * 1e5) / 1e5; } // ≈ 1 m

// ---------------------------------------------------------------------
// Journal d'erreurs interne (sans traceur) : une erreur technique survenue
// sur un appareil est notée dans la base pour être corrigée vite — la page,
// le message (sans e-mail ni numéro), le fichier, la version du site et le
// type d'appareil. Jamais de compte, d'adresse ni de position. Sans réseau
// (ou avant la connexion), gardée sur l'appareil (10 au plus) et envoyée
// plus tard ; effacée à la déconnexion.
// ---------------------------------------------------------------------
/** Version du site : la même que VERSION dans sw.js (vérifié par les tests). */
export const VERSION_SITE = 'maraudes-v62';
const CLE_ERREURS = 'maraudes_erreurs';
const MAX_ERREURS_PAR_PAGE = 5;
const erreursVues = new Set();

/** « Android · Chrome » : le type d'appareil, rien de plus. */
export function typeAppareil(ua = navigator.userAgent) {
  const systeme = /iPhone|iPad|iPod/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux|CrOS/.test(ua) ? 'Linux' : 'Autre';
  const navigateur = /SamsungBrowser/.test(ua) ? 'Samsung' : /Edg\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /CriOS|Chrome|Chromium/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'autre';
  return `${systeme} · ${navigateur}`;
}

/** Retire d'un texte ce qui pourrait désigner quelqu'un (la base le fait aussi). */
export function sansDonneesPersonnelles(texte) {
  return String(texte ?? '')
    .replace(/[^\s@<>()"']+@[^\s@<>()"']+/g, '[e-mail]')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
    .replace(/\+?[0-9][0-9 .-]{4,}[0-9]/g, '[nombre]');
}

const lireErreurs = () => { try { return JSON.parse(localStorage.getItem(CLE_ERREURS) || '[]'); } catch { return []; } };
function garderErreurs(liste) {
  try {
    if (liste.length) localStorage.setItem(CLE_ERREURS, JSON.stringify(liste.slice(-10)));
    else localStorage.removeItem(CLE_ERREURS);
  } catch { /* stockage indisponible : tant pis */ }
}

let envoiEnCours = false;
async function envoyerErreurs() {
  if (!sb || envoiEnCours || !navigator.onLine) return;
  const file = lireErreurs();
  if (!file.length) return;
  envoiEnCours = true;
  const reste = [];
  try {
    for (const e of file) {
      const { error } = await sb.rpc('signaler_erreur', e);
      // pas encore connecté, ou réseau perdu : gardée pour plus tard (base pas à jour : abandonnée)
      if (error && !/signaler_erreur|function/i.test(error.message || '')) reste.push(e);
    }
  } catch { reste.push(...file); }
  garderErreurs(reste);
  envoiEnCours = false;
}

/** Note une erreur (5 par page au plus, une seule fois chacune). */
export function noterErreur(page, message, source = '') {
  try {
    const texte = sansDonneesPersonnelles(message).trim().slice(0, 300);
    // réseau absent : attendu sur le terrain, ce n'est pas un bogue
    if (!texte || /Failed to fetch|NetworkError|Load failed|network|ResizeObserver loop|^Script error/i.test(texte)) return;
    if (erreursVues.has(texte) || erreursVues.size >= MAX_ERREURS_PAR_PAGE) return;
    erreursVues.add(texte);
    garderErreurs([...lireErreurs(), { p_page: page, p_message: texte, p_source: sansDonneesPersonnelles(source).slice(0, 200),
      p_version: VERSION_SITE, p_appareil: typeAppareil() }]);
    envoyerErreurs();
  } catch { /* le journal d'erreurs ne doit jamais en provoquer */ }
}

/** « carte.js:120:7 » : le fichier du site et la ligne, sans l'adresse du site. */
const fichierLigne = (url, ligne, colonne) => {
  const m = String(url || '').match(/\/([\w.-]+\.js)(?:[?#].*)?$/);
  return m ? `${m[1]}${ligne ? `:${ligne}:${colonne || 0}` : ''}` : '';
};

/** Branche le journal d'erreurs sur une page (« carte », « admin », « connexion »). */
export function brancherErreurs(page) {
  window.addEventListener('error', (e) => {
    // fichier d'un autre site (extension du navigateur…) ou image introuvable : ignoré
    if (!e.message || (e.filename && !e.filename.startsWith(location.origin))) return;
    noterErreur(page, e.message, fichierLigne(e.filename, e.lineno, e.colno));
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    const pile = String(r?.stack || '').match(/\/([\w.-]+\.js):(\d+):(\d+)/);
    noterErreur(page, r?.message || String(r), pile ? `${pile[1]}:${pile[2]}:${pile[3]}` : '');
  });
  window.addEventListener('online', envoyerErreurs);
  setTimeout(envoyerErreurs, 3000); // celles d'une visite précédente (sans réseau, avant la connexion)
}
