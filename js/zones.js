// Zones de maraude (« Arrondissements mis en évidence ») : les arrondissements où
// tourne chaque maraude ce soir sont entourés d'une fine ligne de sa couleur, de
// midi le jour de la maraude à 9 h le lendemain (heures réglables). Les contours
// (contours.js, 20 Ko) ne sont chargés que s'il y a une zone à dessiner.
import { ARRONDISSEMENTS, el } from './commun.js';
import { PARAMETRES, JOURS } from './parametres.js';

/** Une couleur par maraude, toujours la même (ni rouge, ni vert, ni orange : couleurs des points). */
export const COULEURS_MARAUDES = { m1: '#1565c0', m2: '#7b1fa2', m3: '#00838f', m4: '#6d4c41' };

const deux = (n) => String(n).padStart(2, '0');
const minutes = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
/** Date du téléphone au format AAAA-MM-JJ. */
export const dateLocale = (d) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
/** 'lundi'… 'dimanche'. */
export const jourDe = (d) => JOURS[(d.getDay() + 6) % 7];

/** « 3e », « 1er », « 92 ». */
export const libelleZone = (code) => (code.startsWith('75') ? `${Number(code.slice(3))}${code === '75001' ? 'er' : 'e'}` : code);
/** 75001…75020 puis 92, 93, 94 (l'ordre des clés d'un objet mettrait 92 en premier). */
export const CODES_ZONES = Object.keys(ARRONDISSEMENTS).sort((a, b) => b.length - a.length || a.localeCompare(b));

/** « 19 h », « 19 h 30 », « minuit », « midi ». */
export function heureEnMots(h) {
  if (h === '00:00') return 'minuit';
  if (h === '12:00') return 'midi';
  return `${Number(h.slice(0, 2))} h${h.endsWith(':00') ? '' : ` ${h.slice(3)}`}`;
}
export const creneauEnMots = (m) => `${heureEnMots(m.debut)} – ${heureEnMots(m.fin)}`;

/**
 * Soirée dont les zones sont mises en évidence en ce moment (date à midi), ou null :
 * option désactivée, ou en dehors du créneau (par défaut de midi à 9 h le lendemain).
 */
export function soireeEnEvidence(maintenant = new Date()) {
  const e = PARAMETRES.mise_en_evidence;
  if (!e?.actif) return null;
  const de = minutes(e.de);
  const a = minutes(e.a);
  const m = maintenant.getHours() * 60 + maintenant.getMinutes();
  let decalage = null;
  if (a <= de) { // jusqu'au lendemain
    if (m >= de) decalage = 0;
    else if (m < a) decalage = -1;
  } else if (m >= de && m < a) decalage = 0;
  if (decalage === null) return null;
  const d = new Date(maintenant);
  d.setDate(d.getDate() + decalage);
  d.setHours(12, 0, 0, 0);
  return d;
}

/** Arrondissements d'une soirée, maraude par maraude : sa soirée différente (exception) s'il y en a une, sinon le
 *  planning de la semaine, ou rien si la maraude ne tourne pas ce jour-là (`inactifs` ; absent = tous les jours). */
export function journeeDu(date, zones = PARAMETRES.zones_maraudes) {
  const cle = dateLocale(date);
  const jour = jourDe(date);
  const semaine = zones.semaine[jour] || {};
  return Object.fromEntries(PARAMETRES.maraudes.map((m) => {
    const soirees = zones.exceptions[m.id] || {};
    if (Object.prototype.hasOwnProperty.call(soirees, cle)) return [m.id, soirees[cle]];
    return [m.id, (zones.inactifs?.[m.id] || []).includes(jour) ? [] : (semaine[m.id] || [])];
  }));
}

/** Maraudes d'une soirée qui ont des arrondissements, avec leur couleur. */
export function maraudesDu(date, zones = PARAMETRES.zones_maraudes) {
  const journee = journeeDu(date, zones);
  return PARAMETRES.maraudes.map((m) => ({ ...m, couleur: COULEURS_MARAUDES[m.id], codes: journee[m.id] || [] }))
    .filter((m) => m.codes.length);
}

// ---------------------------------------------------------------------
// Contours : chargés une fois, à la demande
// ---------------------------------------------------------------------
let contours = null;
export async function chargerContours() {
  if (!contours) {
    contours = import('./contours.js').then(({ CONTOURS, SOURCE_CONTOURS }) => ({
      source: SOURCE_CONTOURS,
      // anneaux décodés : [[x, y], …] en 1e-5 degré (x = longitude, y = latitude)
      anneaux: Object.fromEntries(Object.entries(CONTOURS).map(([code, liste]) => [code, liste.map((a) => {
        const r = [[a[0], a[1]]];
        for (let i = 2; i < a.length; i += 2) { const [x, y] = r[r.length - 1]; r.push([x + a[i], y + a[i + 1]]); }
        return r;
      })])),
    })).catch((err) => { contours = null; throw err; });
  }
  return contours;
}

/** Contour du groupe : les bords communs à deux arrondissements du groupe sont retirés, le reste est chaîné. */
export function lignesDuGroupe(anneaux, codes) {
  const cle = (p) => `${p[0]},${p[1]}`;
  const arete = (a, b) => (a < b ? `${a};${b}` : `${b};${a}`);
  const compte = new Map();
  for (const code of codes) {
    for (const r of anneaux[code] || []) {
      for (let i = 0; i + 1 < r.length; i += 1) {
        const k = arete(cle(r[i]), cle(r[i + 1]));
        compte.set(k, (compte.get(k) || 0) + 1);
      }
    }
  }
  const voisins = new Map();
  const restants = new Set();
  for (const [k, n] of compte) {
    if (n !== 1) continue;
    restants.add(k);
    const [a, b] = k.split(';');
    for (const [x, y] of [[a, b], [b, a]]) { if (!voisins.has(x)) voisins.set(x, []); voisins.get(x).push(y); }
  }
  const lignes = [];
  while (restants.size) {
    const [k] = restants;
    restants.delete(k);
    const ligne = k.split(';');
    for (let sens = 0; sens < 2; sens += 1) {
      for (;;) {
        const bout = ligne[ligne.length - 1];
        const suite = (voisins.get(bout) || []).find((n) => restants.has(arete(bout, n)));
        if (!suite) break;
        restants.delete(arete(bout, suite));
        ligne.push(suite);
      }
      ligne.reverse();
    }
    lignes.push(ligne.map((s) => { const [x, y] = s.split(',').map(Number); return [y / 1e5, x / 1e5]; }));
  }
  return lignes;
}

/** Vrai si la position est dans l'un des arrondissements (contours déjà chargés). */
function dansLesContours(anneaux, codes, lat, lng) {
  const x = lng * 1e5;
  const y = lat * 1e5;
  return codes.some((code) => (anneaux[code] || []).some((r) => {
    let dedans = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i, i += 1) {
      const [xi, yi] = r[i];
      const [xj, yj] = r[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dedans = !dedans;
    }
    return dedans;
  }));
}

/**
 * Vrai si une personne est dans la zone : son arrondissement s'il est connu,
 * sinon sa position sur la carte (contours chargés).
 */
export function dansLaZone(p, codes, charges) {
  if (p.arrondissement) return codes.includes(p.arrondissement);
  return !!charges && Number.isFinite(p.lat) && Number.isFinite(p.lng) && dansLesContours(charges.anneaux, codes, p.lat, p.lng);
}

// ---------------------------------------------------------------------
// Dessin sur la carte (une seule couche de zones par carte)
// ---------------------------------------------------------------------
const couches = new WeakMap(); // carte → { calque, numero, rendu }

/**
 * Rendu propre aux zones de chaque carte. Pendant un zoom à deux doigts, Leaflet se
 * contente d'agrandir ou de rétrécir l'image du tracé (ligne épaisse, morceaux
 * manquants) et ne le redessine qu'au lâcher : ici, il est redessiné à chaque image
 * du geste (quelques centaines de points, c'est léger). Marge large (padding) : le
 * tracé reste entier quand on fait glisser la carte.
 */
function renduZones(carte, etatCarte) {
  if (!etatCarte.rendu) {
    const rendu = L.svg({ padding: 0.5 });
    etatCarte.rendu = rendu;
    carte.on('zoom', (e) => {
      if ((e.pinch || e.flyTo) && rendu._map && etatCarte.calque) rendu._reset();
    });
  }
  return etatCarte.rendu;
}

/** Entoure les zones des maraudes données (liste vide : retire tout). */
export async function dessinerZones(carte, maraudes) {
  const etatCarte = couches.get(carte) || { calque: null, numero: 0, rendu: null };
  couches.set(carte, etatCarte);
  etatCarte.numero += 1;
  const numero = etatCarte.numero;
  let calque = null;
  if (maraudes.length) {
    let charges;
    try { charges = await chargerContours(); } catch { return; } // contours indisponibles (hors ligne, jamais chargés)
    if (numero !== etatCarte.numero) return; // un autre dessin a été demandé entre-temps
    const rendu = renduZones(carte, etatCarte);
    calque = L.layerGroup(maraudes.map((m) => L.polyline(lignesDuGroupe(charges.anneaux, m.codes), {
      color: m.couleur, weight: 3, opacity: 0.9, interactive: false, className: `zone-maraude zone-${m.id}`,
      attribution: charges.source, renderer: rendu,
    })));
  }
  etatCarte.calque?.remove();
  etatCarte.calque = calque;
  calque?.addTo(carte);
  carte.getContainer().querySelectorAll('.legende-zones').forEach((e) => { e.hidden = !calque; });
}

/** Ligne de la légende (masquée tant qu'aucune zone n'est dessinée). */
export const ligneLegendeZones = () => el('div', { class: 'legende-zones', hidden: true },
  el('span', { class: 'trait-zone', 'aria-hidden': 'true' }), 'Zone d\'une maraude ce soir');

/** Pastille de couleur d'une maraude. */
export const puceMaraude = (m) => el('span', { class: `puce-maraude puce-${m.id}`, 'aria-hidden': 'true' });
