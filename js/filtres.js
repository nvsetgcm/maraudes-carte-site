// Filtres de la carte (bénévoles et admin) : jauge « vus depuis moins de… »,
// arrondissements, type de point, dernière visite, besoins en cours,
// « pas encore visitée ce soir » ; et l'affichage en bulles numérotées (« 12 ») ou point par point.
// Tout se passe dans le navigateur ; les choix sont retenus sur l'appareil.
import { CONFIG, el, heuresDepuis, ARRONDISSEMENTS, CATEGORIES_BESOIN } from './commun.js';
import { libelleVert, libelleOrange, libelleGris, seuilsCourts, besoinsAFaire, choisirBulles } from './carte-base.js';
import { ouvrirPanneau, fermerPanneau } from './ui.js';
import { dureeEnMots, dureeCourte, dureeValide, enHeures, fonctionActive } from './parametres.js';

// `bulles` : points proches regroupés en bulles « 12 » (fonction « regroupement » des Paramètres) ;
// un choix d'affichage, pas un filtre : non compté, gardé par « Tout afficher »
const VIDE = () => ({ vuDepuis: null, vuDepuisLe: null, arrondissements: [], types: [], visite: [], besoins: [], pasVueCeSoir: false,
  bulles: true });

// Crans de la jauge « Vus il y a moins de… » : en jours jusqu'à une semaine, puis en
// semaines jusqu'à un mois, en mois jusqu'à un an, puis en années. Tout à droite : sans limite.
const serie = (unite, ...nombres) => nombres.map((nombre) => ({ nombre, unite }));
export const CRANS_VUS = [
  ...serie('jours', 1, 2, 3, 4, 5, 6),
  ...serie('semaines', 1, 2, 3),
  ...serie('mois', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11),
  ...serie('annees', 1, 2, 3, 4, 5),
];
const memeDuree = (a, b) => a.nombre === b.nombre && a.unite === b.unite;
const UN = { jours: 'd\'un jour', semaines: 'd\'une semaine', mois: 'd\'un mois', annees: 'd\'un an' };
/** « Vus il y a moins de 3 jours », « … moins d'une semaine », « Tous les points (sans limite) ». */
export const libelleVusDepuis = (d) => (!d ? 'Tous les points (sans limite)'
  : `Vus il y a moins ${d.nombre === 1 ? UN[d.unite] : `de ${dureeEnMots(d)}`}`);
/**
 * Cran de la jauge retenu sur l'appareil : gardé pendant la soirée (rechargement, appli
 * rouverte), puis le curseur revient au maximum (« Tous les points ») à la soirée suivante.
 */
function cranRetenu(f) {
  const d = dureeValide(f.vuDepuis);
  const le = new Date(f.vuDepuisLe || 0);
  return d && CRANS_VUS.some((c) => memeDuree(c, d)) && le >= debutSoiree() ? d : null;
}

export const TYPES = { personne: '🧍 Personnes suivies', spot: '📌 Lieux habituels', attente: '🔵 Signalements en attente' };
// libellés calculés à l'affichage : les seuils se règlent dans « Paramètres »
export const VISITES = {
  get recent() { return libelleVert(); },
  get semaine() { return libelleOrange(); },
  get ancien() { return libelleGris(); },
  jamais: 'Jamais vue',
};
const BESOINS = {
  tous: 'Au moins un besoin', urgent: 'Urgent',
  soin: CATEGORIES_BESOIN.soin, vetements: CATEGORIES_BESOIN.vetements, renseignements: CATEGORIES_BESOIN.renseignements,
};
const COURTS = { // libellés courts pour le résumé
  ...Object.fromEntries(Object.keys(ARRONDISSEMENTS).map((c) => [c, c.startsWith('75') ? `${Number(c.slice(3))}${c === '75001' ? 'er' : 'e'}` : c])),
  np: 'arr. non précisé', personne: 'personnes', spot: 'lieux habituels', attente: 'en attente',
  get recent() { return seuilsCourts().vert; },
  get semaine() { return seuilsCourts().orange; },
  get ancien() { return seuilsCourts().gris; },
  jamais: 'jamais vue',
  tous: 'besoins', urgent: 'urgent', soin: 'soins', vetements: 'vêtements', renseignements: 'renseignements',
};

/** Début de la soirée en cours : midi aujourd'hui (ou midi la veille avant midi). */
export function debutSoiree(maintenant = new Date()) {
  const d = new Date(maintenant);
  if (d.getHours() < 12) d.setDate(d.getDate() - 1);
  d.setHours(12, 0, 0, 0);
  return d;
}

export function chargerFiltres(cle) {
  try {
    const f = { ...VIDE(), ...JSON.parse(localStorage.getItem(cle) || '{}') };
    const vuDepuis = cranRetenu(f);
    return { ...f, vuDepuis, vuDepuisLe: vuDepuis ? f.vuDepuisLe : null };
  } catch { return VIDE(); }
}

function sauverFiltres(cle, f) {
  try { localStorage.setItem(cle, JSON.stringify(f)); } catch { /* navigation privée : non retenu */ }
}

export const nombreFiltres = (f) => (f.vuDepuis ? 1 : 0) + f.arrondissements.length + f.types.length + f.visite.length
  + f.besoins.length + (f.pasVueCeSoir ? 1 : 0);

export function resumeFiltres(f) {
  return (f.vuDepuis ? [`vus < ${dureeCourte(f.vuDepuis)}`] : [])
    .concat([...f.arrondissements, ...f.types, ...f.visite, ...f.besoins].map((x) => COURTS[x] || x))
    .concat(f.pasVueCeSoir ? ['pas visitée ce soir'] : []).join(' · ');
}

export function categorieVisite(p) {
  if (!p.vu_le) return 'jamais';
  const h = heuresDepuis(p.vu_le);
  if (h < CONFIG.seuilRecentHeures) return 'recent';
  if (h < CONFIG.seuilAncienHeures) return 'semaine';
  return 'ancien';
}

/**
 * Le point correspond-il aux filtres ? Champs utilisés : arrondissement,
 * nature ('personne' | 'spot' | 'attente'), vu_le (signale_le pour un signalement
 * en attente), besoinsOuverts, visiteCeSoir.
 * Dans une même rubrique, il suffit d'un critère coché (« ou ») ; entre
 * rubriques, tous doivent être vrais (« et »).
 */
export function correspond(p, f) {
  // la jauge ne s'applique pas aux lieux habituels (jamais vus, ils n'ont pas de date)
  if (f.vuDepuis && p.nature !== 'spot') {
    const vu = p.vu_le || p.signale_le;
    if (!vu || heuresDepuis(vu) > enHeures(f.vuDepuis)) return false;
  }
  if (f.arrondissements.length && !f.arrondissements.includes(p.arrondissement || 'np')) return false;
  if (f.types.length && !f.types.includes(p.nature || 'personne')) return false;
  if (f.visite.length && !f.visite.includes(categorieVisite(p))) return false;
  if (f.besoins.length) {
    // même règle que la couleur : validés et signalés en attente, moins ceux dont le règlement attend
    const b = besoinsAFaire(p);
    const ok = f.besoins.some((x) => (x === 'tous' ? b.length > 0
      : x === 'urgent' ? b.some((y) => y.urgent) : b.some((y) => y.categorie === x)));
    if (!ok) return false;
  }
  if (f.pasVueCeSoir && p.visiteCeSoir) return false;
  return true;
}

/** Un besoin correspond-il à la rubrique « Besoins en cours » des filtres ? */
export function correspondBesoin(b, f) {
  if (!f.besoins.length) return true;
  return f.besoins.some((x) => x === 'tous' || (x === 'urgent' ? b.urgent : b.categorie === x));
}

/** Un signalement en attente, vu comme un point pour les filtres (vu le jour où il a été signalé). */
export const pointDepuisAttente = (prop) => ({
  arrondissement: prop.donnees?.arrondissement || '',
  nature: 'attente',
  vu_le: null,
  signale_le: prop.donnees?.fait_le || prop.propose_le || null,
  besoinsOuverts: prop.donnees?.besoins_nouveaux || [],
  // signalé ce soir avec une rencontre : déjà vu
  visiteCeSoir: ['visite', 'apercu'].includes(prop.donnees?.passage_type)
    && (prop.donnees?.fait_le || prop.propose_le || '') >= debutSoiree().toISOString(),
});

/**
 * Bouton « ⚙ Filtres » sur la carte (avec le résumé des filtres actifs) et
 * panneau de choix. `appliquer(f)` est appelé à chaque changement.
 */
export function brancherFiltres(carte, cle, appliquer) {
  let f = chargerFiltres(cle);
  const libelle = el('span', {});
  const resume = el('div', { class: 'resume-filtres' });
  const bouton = el('button', { type: 'button', class: 'bouton-filtres', id: 'btn-filtres',
    onclick: () => ouvrirChoix() }, libelle);
  const Controle = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const div = el('div', { class: 'controle-filtres' }, bouton, resume);
      L.DomEvent.disableClickPropagation(div);
      return div;
    },
  });
  new Controle().addTo(carte);

  // `differer` (curseur qu'on fait glisser) : la carte n'est redessinée qu'une fois par image affichée
  let image = null;
  const appliquerMaintenant = () => {
    if (image) cancelAnimationFrame(image);
    image = null;
    sauverFiltres(cle, f);
    choisirBulles(f.bulles);
    appliquer(f);
  };
  const maj = (differer = false) => {
    const n = nombreFiltres(f);
    libelle.textContent = n ? `⚙ Filtres · ${n}` : '⚙ Filtres';
    bouton.classList.toggle('actif', n > 0);
    resume.textContent = n ? resumeFiltres(f) : '';
    resume.hidden = !n;
    if (!differer) appliquerMaintenant();
    else image ||= requestAnimationFrame(appliquerMaintenant);
  };

  // Jauge « Vus il y a moins de… » : la carte change pendant qu'on fait glisser le curseur
  function jaugeVus() {
    const max = CRANS_VUS.length; // dernier cran : sans limite
    const indice = f.vuDepuis ? CRANS_VUS.findIndex((c) => memeDuree(c, f.vuDepuis)) : max;
    const valeur = el('output', { class: 'valeur-jauge', id: 'valeur-jauge-vus' });
    const curseur = el('input', { type: 'range', min: 0, max, step: 1, value: indice < 0 ? max : indice,
      id: 'jauge-vus', 'aria-label': 'Vus il y a moins de' });
    const afficher = () => {
      const texte = libelleVusDepuis(f.vuDepuis);
      valeur.textContent = texte;
      curseur.setAttribute('aria-valuetext', texte);
    };
    const regler = (i, differer = false) => {
      const n = Math.max(0, Math.min(max, i));
      curseur.value = n;
      f.vuDepuis = n === max ? null : { ...CRANS_VUS[n] };
      f.vuDepuisLe = f.vuDepuis ? new Date().toISOString() : null;
      afficher();
      maj(differer);
    };
    curseur.addEventListener('input', () => regler(Number(curseur.value), true));
    curseur.addEventListener('change', () => regler(Number(curseur.value))); // curseur lâché : tout de suite
    // repères sous le curseur, placés au cran correspondant
    const reperes = el('div', { class: 'reperes-jauge', 'aria-hidden': 'true' },
      [['1 j', 0], ['1 mois', 9], ['1 an', 20], ['Tout', max]].map(([texte, i]) => {
        const r = el('span', { text: texte });
        r.style.left = `${(i / max) * 100}%`;
        return r;
      }));
    afficher();
    return el('div', { class: 'jauge-vus' }, valeur,
      el('div', { class: 'ligne-jauge' },
        el('button', { type: 'button', class: 'secondaire', text: '−', 'aria-label': 'Durée plus courte',
          onclick: () => regler(Number(curseur.value) - 1) }),
        el('div', { class: 'piste-jauge' }, curseur, reperes),
        el('button', { type: 'button', class: 'secondaire', text: '+', 'aria-label': 'Durée plus longue',
          onclick: () => regler(Number(curseur.value) + 1) })));
  }

  const cases = (rubrique, options) => el('div', { class: 'puces-filtres' },
    Object.entries(options).map(([v, lib]) => el('label', { class: 'puce-filtre' },
      el('input', { type: 'checkbox', value: v, checked: f[rubrique].includes(v),
        onchange: (e) => {
          f[rubrique] = e.target.checked ? [...f[rubrique], v] : f[rubrique].filter((x) => x !== v);
          maj();
        } }),
      el('span', { text: lib }))));

  function ouvrirChoix() {
    const arrondissements = { ...Object.fromEntries(Object.entries(ARRONDISSEMENTS)
      .sort(([a], [b]) => (b.length - a.length) || a.localeCompare(b))), np: 'Non précisé' };
    ouvrirPanneau(el('div', { class: 'panneau-filtres' },
      el('h2', { text: 'Filtrer la carte' }),
      el('p', { class: 'aide', text: 'Rien de coché dans une rubrique = tout est affiché.' }),
      el('h3', { text: 'Vus récemment' }), jaugeVus(),
      el('p', { class: 'aide', text: 'Faites glisser : seuls restent les points vus (ou signalés) depuis moins longtemps. '
        + 'Tout à droite : tout est affiché (position de départ de chaque soirée).' }),
      el('h3', { text: 'Arrondissements' }), cases('arrondissements', arrondissements),
      el('h3', { text: 'Type de point' }), cases('types', TYPES),
      el('h3', { text: 'Dernière visite' }), cases('visite', VISITES),
      el('h3', { text: 'Besoins en cours' }), cases('besoins', BESOINS),
      el('h3', { text: 'Tournée' }),
      el('label', { class: 'inline' },
        el('input', { type: 'checkbox', name: 'pas_vue_ce_soir', checked: f.pasVueCeSoir,
          onchange: (e) => { f.pasVueCeSoir = e.target.checked; maj(); } }),
        'Masquer les personnes déjà rencontrées ce soir (depuis midi ; les absentes restent, à repasser)'),
      fonctionActive('regroupement') && [
        el('h3', { text: 'Affichage' }),
        el('label', { class: 'inline' },
          el('input', { type: 'checkbox', name: 'bulles', checked: f.bulles !== false,
            onchange: (e) => { f.bulles = e.target.checked; maj(); } }),
          'Regrouper les points proches en bulles numérotées (« 12 »)'),
        el('p', { class: 'aide', text: 'Décochez pour voir chaque point séparément, même de loin. Choix retenu sur ce téléphone.' }),
      ],
      el('div', { class: 'rangee-boutons' },
        el('button', { type: 'button', text: 'Voir la carte', onclick: () => fermerPanneau() }),
        el('button', { type: 'button', class: 'secondaire', text: 'Tout afficher',
          onclick: () => { f = { ...VIDE(), bulles: f.bulles }; maj(); ouvrirChoix(); } })),
    ));
  }

  maj();
  return { filtres: () => f };
}
