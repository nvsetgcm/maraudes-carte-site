// Retrouver un emplacement à partir d'une adresse ou d'un lien Google Maps.
// Deux services gratuits et sans clé :
// - IGN Géoplateforme (Base Adresse Nationale, service public) : adresses
//   françaises, et numéro le plus proche d'une position ;
// - Nominatim (OpenStreetMap), en secours et pour les noms de lieux.
//   Règles d'usage : https://operations.osmfoundation.org/policies/nominatim/
//   (une recherche à la fois, déclenchée par l'utilisateur, jamais en continu).
// Seule l'adresse tapée ou la position est envoyée, jamais les données des personnes.
import { sb, arrondir } from './commun.js';
import { LIMITES_PARIS, dansParis } from './carte-base.js';

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const IGN = 'https://data.geopf.fr/geocodage';
const SCORE_MINIMUM_IGN = 0.6; // en dessous, l'IGN propose des adresses trop éloignées du texte
const [[SUD, OUEST], [NORD, EST]] = LIMITES_PARIS;

let derniereRequete = 0;
async function appelNominatim(chemin, params) {
  if (!navigator.onLine) throw new Error('Pas de réseau : la recherche d\'adresse est impossible pour l\'instant.');
  const attente = derniereRequete + 1100 - Date.now(); // 1 requête par seconde maximum
  if (attente > 0) await new Promise((r) => setTimeout(r, attente));
  derniereRequete = Date.now();
  const url = `${NOMINATIM}/${chemin}?${new URLSearchParams({ format: 'jsonv2', 'accept-language': 'fr', ...params })}`;
  let rep;
  try { rep = await fetch(url); } catch { throw new Error('Le service de recherche d\'adresse ne répond pas. Réessayez.'); }
  if (!rep.ok) throw new Error('Le service de recherche d\'adresse est indisponible. Réessayez dans un instant.');
  return rep.json();
}

/** Appel au service d'adresses de l'IGN ; renvoie la liste des adresses trouvées. */
async function appelIgn(chemin, params) {
  if (!navigator.onLine) throw new Error('Pas de réseau : la recherche d\'adresse est impossible pour l\'instant.');
  const rep = await fetch(`${IGN}/${chemin}?${new URLSearchParams({ index: 'address', ...params })}`);
  if (!rep.ok) throw new Error(`IGN ${rep.status}`);
  const { features = [] } = await rep.json();
  return features
    .filter((f) => f?.geometry?.coordinates && f.properties)
    .map((f) => {
      const [lon, lat] = f.geometry.coordinates;
      const p = f.properties;
      const ville = [p.postcode, p.city].filter(Boolean).join(' ');
      return {
        lat: arrondir(Number(lat)), lng: arrondir(Number(lon)),
        adresse: [p.name, ville].filter(Boolean).join(', ') || p.label,
        score: Number(p.score ?? 1),
      };
    })
    .filter((r) => dansParis(r.lat, r.lng));
}

/** Recherche IGN ; null si le service ne répond pas (on passe alors à OpenStreetMap). */
async function rechercheIgn(q, scoreMinimum = SCORE_MINIMUM_IGN) {
  try {
    const resultats = await appelIgn('search', { q, limit: 5, lat: 48.8566, lon: 2.3522 });
    return resultats.filter((r) => r.score >= scoreMinimum).map(({ score, ...r }) => r);
  } catch { return null; }
}

/** Adresse courte et lisible à partir d'un résultat Nominatim. */
function adresseCourte(r) {
  const a = r.address || {};
  const rue = [a.house_number, a.road || a.pedestrian || a.square || a.footway].filter(Boolean).join(' ');
  const lieu = r.name && r.name !== a.road ? r.name : '';
  const ville = [a.postcode, a.city || a.town || a.village || a.municipality].filter(Boolean).join(' ');
  const morceaux = [lieu, rue, ville].filter(Boolean);
  return morceaux.length ? morceaux.join(', ') : r.display_name;
}

/**
 * Variantes d'une recherche, de la plus précise à la plus simple. Google Maps
 * met souvent le nom du lieu devant l'adresse (« Café X, 12 rue Y, 75015 Paris »),
 * ce qu'OpenStreetMap ne retrouve pas toujours : on réessaie sans ce nom.
 */
function variantesRecherche(q) {
  const variantes = [q];
  const morceaux = q.split(',').map((m) => m.trim()).filter(Boolean);
  for (let i = 1; i < morceaux.length - 1; i++) variantes.push(morceaux.slice(i).join(', '));
  const numeroEtRue = q.match(/\b\d+\s*(bis|ter)?\s*,?\s*(rue|avenue|av\.?|boulevard|bd|place|quai|square|impasse|passage|allée|allee|cours|chemin|villa|cité|cite|porte|pont|route|esplanade|parvis|rond-point)\b.*$/i);
  if (numeroEtRue) variantes.push(numeroEtRue[0]);
  return [...new Set(variantes)].slice(0, 3);
}

/** Cherche une adresse dans Paris et la petite couronne. Renvoie jusqu'à 5 lieux. */
export async function chercherAdresse(texte) {
  const q = String(texte || '').trim();
  if (q.length < 3) throw new Error('Saisissez une adresse plus complète.');
  const variantes = variantesRecherche(q);

  // 1. Adresse française : IGN (le plus précis pour « 12 rue … »)
  const ign = await rechercheIgn(q);
  if (ign?.length) return ign;

  // 2. Noms de lieux (gare, commerce…) et secours : OpenStreetMap
  for (const variante of variantes) {
    const resultats = (await appelNominatim('search', {
      q: variante, countrycodes: 'fr', addressdetails: 1, limit: 5, bounded: 1,
      viewbox: `${OUEST},${NORD},${EST},${SUD}`,
    }))
      .map((r) => ({ lat: arrondir(Number(r.lat)), lng: arrondir(Number(r.lon)), adresse: adresseCourte(r) }))
      .filter((r) => dansParis(r.lat, r.lng));
    if (resultats.length) return resultats;
  }

  // 3. Dernier essai : IGN sans le nom du lieu, un peu moins exigeant
  for (const variante of variantes.slice(1)) {
    const resultats = await rechercheIgn(variante, 0.5);
    if (resultats?.length) return resultats;
  }
  return [];
}

/**
 * Adresse approximative d'une position (ou null si introuvable / hors ligne). La même
 * position demandée deux fois de suite (point confirmé avant la réponse) ne fait qu'une
 * demande : les 5 dernières sont gardées en mémoire le temps de la page, jamais enregistrées.
 */
const adressesRecentes = new Map();
export function adresseDe(lat, lng) {
  const cle = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  if (!adressesRecentes.has(cle)) {
    adressesRecentes.set(cle, chercherAdresseDe(lat, lng).then((a) => { if (!a) adressesRecentes.delete(cle); return a; }));
    if (adressesRecentes.size > 5) adressesRecentes.delete(adressesRecentes.keys().next().value);
  }
  return adressesRecentes.get(cle);
}

/**
 * Adresse d'une position par le seul service public de l'IGN (ou null), sans attendre plus
 * de 8 s : pour une recherche faite d'office (saisie sans réseau envoyée au retour du réseau),
 * OpenStreetMap n'est pas sollicité.
 */
export async function adresseIgnDe(lat, lng) {
  const minuterie = new Promise((resolve) => { setTimeout(() => resolve([]), 8000); });
  try {
    const [plusProche] = await Promise.race([appelIgn('reverse', { lat, lon: lng, limit: 1 }), minuterie]);
    return plusProche?.adresse || null;
  } catch { return null; }
}

async function chercherAdresseDe(lat, lng) {
  // IGN : numéro le plus proche (OpenStreetMap ne donne souvent que la rue)
  try {
    const [plusProche] = await appelIgn('reverse', { lat, lon: lng, limit: 1 });
    if (plusProche) return plusProche.adresse;
  } catch { /* on essaie OpenStreetMap */ }
  try {
    const r = await appelNominatim('reverse', { lat, lon: lng, zoom: 18, addressdetails: 1 });
    return r && !r.error ? adresseCourte(r) : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------
// Liens Google Maps
// ---------------------------------------------------------------------
const NOMBRE = '(-?\\d{1,3}(?:\\.\\d+)?)';
const HOTES_COURTS = /^(maps\.app\.goo\.gl|goo\.gl|g\.co)$/i;

const positionValide = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng)
  && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** « 48°51'23.8"N 2°21'08.6"E » → { lat, lng } */
function lireDegresMinutes(texte) {
  const m = texte.match(/(\d{1,2})°\s*(\d{1,2})['′]\s*([\d.]+)["″]?\s*([NS])[\s,]+(\d{1,3})°\s*(\d{1,2})['′]\s*([\d.]+)["″]?\s*([EOW])/i);
  if (!m) return null;
  const conv = (d, mi, s, h) => (Number(d) + Number(mi) / 60 + Number(s) / 3600) * (/[SWO]/i.test(h) ? -1 : 1);
  return { lat: conv(m[1], m[2], m[3], m[4]), lng: conv(m[5], m[6], m[7], m[8]) };
}

/**
 * Lit un texte collé (lien Google Maps long, ou coordonnées) sans appel réseau.
 * Renvoie { lat, lng } ou { recherche: 'texte à chercher' } ou null.
 */
export function analyserLienLocal(texte) {
  const brut = String(texte || '').trim();
  let decode = brut;
  try { decode = decodeURIComponent(brut.replace(/\+/g, ' ')); } catch { /* texte tel quel */ }

  // Ordre important : le lieu exact (!3d…!4d…) avant le centre de l'écran (@…).
  const motifs = [
    new RegExp(`!3d${NOMBRE}!4d${NOMBRE}`),
    new RegExp(`[?&](?:q|query|ll|destination|daddr|center|sll)=${NOMBRE}\\s*,\\s*${NOMBRE}`),
    new RegExp(`/(?:place|search|dir)/${NOMBRE}\\s*,\\s*${NOMBRE}`),
    new RegExp(`@${NOMBRE},${NOMBRE}`),
  ];
  for (const motif of motifs) {
    const m = decode.match(motif);
    if (m && positionValide(Number(m[1]), Number(m[2]))) return { lat: Number(m[1]), lng: Number(m[2]) };
  }

  const dms = lireDegresMinutes(decode);
  if (dms) return dms;

  const url = brut.match(/https?:\/\/\S+/)?.[0]; // texte brut : les « + » ne sont pas des espaces
  if (!url) {
    // Coordonnées seules, ex. « 48.85661, 2.35222 » (copiées depuis Google Maps)
    const m = decode.match(new RegExp(`^${NOMBRE}\\s*,\\s*${NOMBRE}$`));
    if (m && positionValide(Number(m[1]), Number(m[2]))) return { lat: Number(m[1]), lng: Number(m[2]) };
    return null;
  }

  // Lien sans coordonnées : ?q=adresse, ou /maps/place/Nom+du+lieu/
  let u;
  try { u = new URL(url); } catch { return null; }
  const q = u.searchParams.get('q') || u.searchParams.get('query') || u.searchParams.get('destination');
  // (searchParams décode déjà les « + » en espaces)
  if (q && q.trim()) return { recherche: q.trim() };
  const lieu = u.pathname.match(/\/maps\/(?:place|search)\/([^/@]+)/);
  if (lieu) return { recherche: decodeURIComponent(lieu[1]).replace(/\+/g, ' ').trim() };
  return null;
}

/** Vrai pour un lien court de partage (maps.app.goo.gl/…). */
export function estLienCourt(texte) {
  const url = String(texte || '').match(/https?:\/\/\S+/)?.[0];
  if (!url) return false;
  try { return HOTES_COURTS.test(new URL(url).hostname); } catch { return false; }
}

/**
 * Trouve l'emplacement désigné par un lien Google Maps (ou des coordonnées)
 * et son adresse. Renvoie { lat, lng, adresse }.
 */
export async function positionDepuisLien(texte) {
  let infos = null;
  if (estLienCourt(texte)) {
    // Le navigateur ne peut pas suivre lui-même un lien court (sécurité des
    // navigateurs) : une petite fonction Supabase le fait à sa place.
    const court = String(texte).match(/https?:\/\/\S+/)[0];
    const { data, error } = await sb.functions.invoke('resoudre-lien', { body: { url: court } });
    if (error || !data?.url) {
      throw new Error('Impossible de lire ce lien court. Dans Google Maps, appuyez longuement sur le lieu, '
        + 'copiez les coordonnées (ex. 48.85661, 2.35222) et collez-les ici.');
    }
    infos = analyserLienLocal(data.url);
  } else {
    infos = analyserLienLocal(texte);
  }
  if (!infos) throw new Error('Ce texte ne ressemble pas à un lien Google Maps ni à des coordonnées.');

  if (infos.recherche) {
    const trouves = await chercherAdresse(infos.recherche);
    if (!trouves.length) throw new Error(`Lieu « ${infos.recherche} » introuvable dans Paris et la petite couronne.`);
    return trouves[0];
  }
  const pos = { lat: arrondir(infos.lat), lng: arrondir(infos.lng) };
  if (!dansParis(pos.lat, pos.lng)) throw new Error('Cet endroit est en dehors de la zone couverte.');
  return { ...pos, adresse: await adresseDe(pos.lat, pos.lng) };
}
