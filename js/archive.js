// Ancienne main courante (Google Sheet) : lecture d'un fichier CSV téléchargé
// depuis Google Sheets ou Excel, entièrement dans le navigateur. Le fichier
// n'est envoyé nulle part ailleurs que dans la base de l'association.
import { sansAccents } from './commun.js';

/** Texte d'un fichier : UTF-8 (Google Sheets), sinon Windows-1252 (ancien Excel). */
export function decoderFichier(octets) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(octets).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(octets);
  }
}

/** Séparateur le plus fréquent sur la première ligne (hors guillemets) : « , », « ; » ou tabulation. */
function separateur(texte) {
  const compte = { ',': 0, ';': 0, '\t': 0 };
  let guillemets = false;
  for (const c of texte) {
    if (c === '"') guillemets = !guillemets;
    else if (!guillemets && (c === '\n' || c === '\r')) break;
    else if (!guillemets && c in compte) compte[c] += 1;
  }
  return Object.entries(compte).sort((a, b) => b[1] - a[1])[0][0];
}

/** Lignes d'un CSV (guillemets, retours à la ligne dans une cellule, « "" » pour un guillemet). */
export function lireCsv(texte) {
  const sep = separateur(texte);
  const lignes = [];
  let ligne = [];
  let cellule = '';
  let guillemets = false;
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (guillemets) {
      if (c === '"' && texte[i + 1] === '"') { cellule += '"'; i += 1; } else if (c === '"') guillemets = false;
      else cellule += c;
    } else if (c === '"') guillemets = true;
    else if (c === sep) { ligne.push(cellule); cellule = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texte[i + 1] === '\n') i += 1;
      ligne.push(cellule);
      lignes.push(ligne);
      ligne = [];
      cellule = '';
    } else cellule += c;
  }
  if (cellule !== '' || ligne.length) { ligne.push(cellule); lignes.push(ligne); }
  return lignes;
}

/** Décalage de l'heure de Paris (minutes) à un instant donné. */
const PARTIES_PARIS = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const partiesParis = (t) => Object.fromEntries(PARTIES_PARIS.formatToParts(new Date(t)).map((e) => [e.type, Number(e.value)]));
function decalageParis(t) {
  const p = partiesParis(t);
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t) / 60000;
}

/** Date et heure lues à Paris (ex. « 03/12/2024 21:15:07 ») → instant exact ; null si la date n'existe pas (31/02…). */
function heureDeParis(an, mois, jour, h = 0, mi = 0, s = 0) {
  if (mois < 1 || mois > 12 || jour < 1 || jour > 31 || h > 23 || mi > 59 || s > 59) return null;
  const t = Date.UTC(an, mois - 1, jour, h, mi, s);
  // deux passages : le décalage dépend de la date (heure d'été / d'hiver)
  const essai = t - decalageParis(t) * 60000;
  const date = new Date(t - decalageParis(essai) * 60000);
  const p = partiesParis(date.getTime());
  return p.year === an && p.month === mois && p.day === jour ? date : null;
}

/**
 * Horodateur d'une ligne : « jj/mm/aaaa hh:mm:ss » (Google Sheets en français),
 * « jj/mm/aaaa », « aaaa-mm-jj hh:mm:ss », ou une date ISO avec fuseau. Sinon null.
 */
export function dateArchive(texte) {
  const t = String(texte || '').trim();
  let m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T,]+(\d{1,2})[:h](\d{2})(?::(\d{2}))?)?$/);
  if (m) return heureDeParis(+m[3], +m[2], +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/);
  if (m) return heureDeParis(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (/^\d{4}-\d{2}-\d{2}T.+(Z|[+-]\d{2}:?\d{2})$/.test(t)) {
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

const normaliser = (t) => sansAccents(t).replace(/[^a-z0-9]+/g, ' ').trim();

// Autres noms possibles d'une colonne (formulaire Google, export retouché…)
const AUTRES_NOMS = {
  // « Signalé par (compte) » (une seule colonne, avant la séparation) n'est pas renommée :
  // l'admin la sépare en nom et adresse mail à l'affichage (separerCompte, admin.js)
  'Signalé par (nom et prénom)': ['signale par', 'nom et prenom', 'prenom et nom', 'benevole'],
  'Signalé par (adresse mail)': ['adresse e mail', 'adresse mail', 'e mail', 'email', 'mail', 'nom d utilisateur'],
  Horodateur: ['horodatage', 'date', 'timestamp'],
  'Adresse, description du lieu': ['adresse description lieu', 'adresse', 'lieu'],
  'Prénom ou signe particulier': ['prenom', 'prenom ou surnom', 'surnom'],
  'Action initiée (éventuellement)': ['action initiee', 'action'],
  'Requête, suite à donner': ['requete', 'suite a donner'],
};

/** Colonne de la main courante correspondant à un en-tête du fichier, ou null. */
export function colonneConnue(entete, titres) {
  const n = normaliser(entete);
  if (!n) return null;
  for (const titre of titres) {
    const noms = [normaliser(titre), ...(AUTRES_NOMS[titre] || [])];
    if (noms.includes(n) || n.startsWith(`${normaliser(titre)} `)) return titre;
  }
  return null;
}

const LONGUEUR_MAX = 1500; // caractères par cellule (une ligne doit rester petite en base)

/**
 * Prépare l'import : chaque ligne devient { ligne (n° dans la feuille), horodateur,
 * donnees: { colonne: texte } }. Les colonnes reconnues prennent le nom de la
 * main courante ; les autres sont gardées telles quelles. Une ligne sans date
 * lisible est écartée (elle ne pourrait jamais être effacée à temps).
 */
export function preparerArchive(lignesCsv, titres) {
  const [entetes = [], ...corps] = lignesCsv;
  const vus = new Map();
  const colonnes = entetes.map((e) => {
    const nom = colonneConnue(e, titres) || String(e || '').trim() || 'Sans titre';
    const n = (vus.get(nom) || 0) + 1;
    vus.set(nom, n);
    return n > 1 ? `${nom} (${n})` : nom;
  });
  const iHorodateur = colonnes.indexOf('Horodateur');
  if (iHorodateur < 0) {
    return { erreur: 'Colonne « Horodateur » introuvable : est-ce bien la feuille des réponses au formulaire ?' };
  }
  const lignes = [];
  const ignorees = [];
  corps.forEach((cellules, i) => {
    const numero = i + 2; // la ligne 1 est l'en-tête
    if (!cellules.some((c) => String(c).trim())) return; // ligne vide
    const horodateur = dateArchive(cellules[iHorodateur]);
    if (!horodateur) { ignorees.push(numero); return; }
    const donnees = {};
    colonnes.forEach((col, j) => {
      const v = String(cellules[j] ?? '').trim();
      if (v && j !== iHorodateur) donnees[col] = v.slice(0, LONGUEUR_MAX);
    });
    lignes.push({ ligne: numero, horodateur, donnees });
  });
  const dates = lignes.map((l) => l.horodateur.getTime());
  const borne = (choix) => (dates.length ? new Date(dates.reduce((a, b) => choix(a, b))) : null);
  return {
    lignes,
    ignorees,
    reconnues: colonnes.filter((c) => titres.includes(c)),
    autres: colonnes.filter((c) => !titres.includes(c)),
    du: borne(Math.min),
    au: borne(Math.max),
  };
}
