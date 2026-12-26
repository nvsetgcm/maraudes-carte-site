// Carte Leaflet + OpenStreetMap (gratuit, sans clé ni API payante).
// Politique d'usage des tuiles OSM : https://operations.osmfoundation.org/policies/tiles/
import { CONFIG, sb, el, vider, heuresDepuis, toast, dureeDepuis } from './commun.js';
import { fonctionActive, PARAMETRES, dureeEnMots, dureeCourte, enHeures } from './parametres.js';
import { ligneLegendeZones } from './zones.js';

/** Seuils de couleur (réglables dans « Paramètres », avec leur unité), en mots. */
const orangeUneSemaine = () => enHeures(PARAMETRES.couleurs.orange) === 24 * 7;
export const libelleVert = () => `Vue il y a moins de ${dureeEnMots(PARAMETRES.couleurs.vert)}`;
export const libelleOrange = () => (orangeUneSemaine() ? 'Vue cette semaine'
  : `Vue il y a moins de ${dureeEnMots(PARAMETRES.couleurs.orange)}`);
export const libelleGris = () => `Pas vue depuis plus de ${dureeEnMots(PARAMETRES.couleurs.orange)}`;
/** Pour le résumé des filtres : « < 48 h », « cette semaine », « > 7 j ». */
export const seuilsCourts = () => ({
  vert: `< ${dureeCourte(PARAMETRES.couleurs.vert)}`,
  orange: orangeUneSemaine() ? 'cette semaine' : `< ${dureeCourte(PARAMETRES.couleurs.orange)}`,
  gris: `> ${dureeCourte(PARAMETRES.couleurs.orange)}`,
});

export const LIMITES_PARIS = [[48.70, 2.10], [49.00, 2.60]]; // identiques au schéma SQL

const COULEURS = {
  rouge: '#c62828',
  vert: '#2e7d32',
  orange: '#e46c0a',
  gris: '#7a828e',
  bleu: '#1e88e5',
  spot: '#ffffff',
};

export function creerCarte(idConteneur, { rotation = false } = {}) {
  const carte = L.map(idConteneur, {
    // rotation (complément leaflet-rotate, chargé seulement par carte.html)
    rotate: rotation, touchRotate: rotation, shiftKeyRotate: rotation, rotateControl: false, bearing: 0,
    zoomControl: false,
    maxBounds: LIMITES_PARIS,
    maxBoundsViscosity: 0.8,
    minZoom: 11,
    doubleClickZoom: false, // remplacé ci-dessous : le double toucher n'arrive pas sur tous les téléphones
  }).setView(CONFIG.centre, CONFIG.zoom);

  L.control.zoom({ position: 'topright' }).addTo(carte);

  // Deux touchers (ou clics) rapprochés n'importe où sur la carte : on zoome à cet endroit.
  let dernier = null;
  carte.on('click', (e) => {
    const maintenant = Date.now();
    if (dernier && maintenant - dernier.quand < 350 && e.containerPoint.distanceTo(dernier.point) < 40) {
      dernier = null;
      if (carte.getZoom() < carte.getMaxZoom()) carte.setZoomAround(e.latlng, carte.getZoom() + 1);
      return;
    }
    dernier = { quand: maintenant, point: e.containerPoint };
  });

  // Taille des points selon le zoom : petits quand on voit tout Paris, normaux de près
  const conteneur = carte.getContainer();
  const tailleSelonZoom = (z) => { conteneur.dataset.taillePoints = z <= 12 ? 'mini' : z <= 13 ? 'petit' : z <= 14 ? 'moyen' : 'normal'; };
  carte.on('zoomanim', (e) => tailleSelonZoom(e.zoom));
  carte.on('zoomend', () => tailleSelonZoom(carte.getZoom()));
  tailleSelonZoom(carte.getZoom());
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(carte);

  return carte;
}

/**
 * Couleur et libellé d'un point : rouge « ! » dès qu'un besoin est à faire,
 * sinon selon la dernière fois que la personne a été vue.
 */
export function etatPoint(p) {
  if (p.statut === 'archive') return { cle: 'gris', libelle: 'Archivé' };
  const besoins = besoinsAFaire(p);
  if (besoins.length || p.urgent) {
    const texte = p.urgent || besoins.some((b) => b.urgent) ? 'Besoin urgent' : 'Besoin à faire';
    return { cle: 'rouge', libelle: p.nature === 'spot' ? `Lieu habituel · ${texte.toLowerCase()}` : texte };
  }
  if (p.nature === 'spot') return { cle: 'spot', libelle: '📌 Lieu habituel (pas encore rencontré)' };
  const h = heuresDepuis(p.vu_le);
  if (h < CONFIG.seuilRecentHeures) return { cle: 'vert', libelle: 'Vue récemment' };
  if (h < CONFIG.seuilAncienHeures) return { cle: 'orange', libelle: libelleOrange() };
  return { cle: 'gris', libelle: p.vu_le ? `Pas vue depuis ${dureeDepuis(p.vu_le)}` : 'Jamais vue' };
}

/**
 * Besoins à faire d'une personne : ceux validés (`besoinsOuverts`) sauf ceux dont
 * le règlement attend une validation (`reglesEnAttente`), plus ceux signalés et
 * pas encore validés (`besoinsEnAttente`). Les deux derniers sont calculés par la
 * page à partir des propositions en attente.
 */
export function besoinsAFaire(p) {
  const regles = new Set(p.reglesEnAttente || []);
  return [...(p.besoinsOuverts || []).filter((b) => !regles.has(b.id)), ...(p.besoinsEnAttente || [])];
}

/** Ce que les propositions en attente d'un point ajoutent ou règlent comme besoins. */
export function besoinsDesPropositions(propositions) {
  return {
    besoinsEnAttente: propositions.flatMap((a) => a.donnees?.besoins_nouveaux || []),
    // réglés, ou clos car la personne était absente : plus à faire dès la saisie
    reglesEnAttente: propositions.flatMap((a) => [...(a.donnees?.besoins_regles || []), ...(a.donnees?.besoins_absents || [])]),
  };
}

// ---------------------------------------------------------------------
// Besoins à faire : une petite pastille par catégorie, toujours au même coin du
// point (soins en haut à droite, vêtements en haut à gauche, renseignements en
// bas à droite). « Autre » n'a pas de pastille.
// ---------------------------------------------------------------------
export const CATEGORIES_PASTILLE = ['soin', 'vetements', 'renseignements'];
const NOMS_PASTILLE = { soin: 'Soins', vetements: 'Vêtements', renseignements: 'Renseignements', autre: 'Autre' };
const CLASSE_PASTILLE = { soin: 'pastille-soin', vetements: 'pastille-vetements', renseignements: 'pastille-renseignements' };
const TEXTE_PASTILLE = { soin: '✚', renseignements: 'i' };
const T_SHIRT = 'M8.5 3 3 6l-1.5 4.5L5 12l1-2.2V21h12V9.8l1 2.2 3.5-1.5L21 6l-5.5-3c-.6 1.6-2 2.6-3.5 2.6S9.1 4.6 8.5 3z';

/** Pastille en texte HTML pour les repères (contenu fixe, jamais de texte saisi) ; `croix-soin` : celle des soins. */
const htmlPastille = (c) => `<span class="pastille-besoin ${CLASSE_PASTILLE[c]}${c === 'soin' ? ' croix-soin' : ''}" aria-hidden="true">${c === 'vetements'
  ? `<svg viewBox="0 0 24 24"><path fill="currentColor" d="${T_SHIRT}"/></svg>` : TEXTE_PASTILLE[c]}</span>`;

/** La même pastille en élément (légende, bulle d'aperçu). */
export function pastilleBesoin(categorie) {
  const s = el('span', { class: `pastille-besoin ${CLASSE_PASTILLE[categorie]} pastille-texte`, 'aria-hidden': 'true' });
  if (categorie !== 'vetements') {
    s.textContent = TEXTE_PASTILLE[categorie];
    return s;
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const chemin = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  chemin.setAttribute('fill', 'currentColor');
  chemin.setAttribute('d', T_SHIRT);
  svg.append(chemin);
  s.append(svg);
  return s;
}

/** Catégories des besoins à faire d'une personne, dans un ordre fixe (`autre` seulement si demandé). */
export function categoriesAFaire(p, { avecAutre = false } = {}) {
  if (p.statut === 'archive') return [];
  const presentes = new Set(besoinsAFaire(p).map((b) => b.categorie));
  return [...CATEGORIES_PASTILLE, ...(avecAutre ? ['autre'] : [])].filter((c) => presentes.has(c));
}

/**
 * Repère attaché à la carte (il suit exactement zoom et déplacements). La zone
 * tactile fait 44 px ; la pastille visible change de taille selon le zoom (CSS).
 * `classes` ne contient que des valeurs internes, jamais de texte saisi.
 */
function repere(lat, lng, classes, { interactif = true, besoins = [] } = {}) {
  return L.marker([lat, lng], {
    icon: L.divIcon({
      className: 'marqueur-point',
      html: `<span class="point-carte ${classes}">${besoins.map(htmlPastille).join('')}</span>`,
      iconSize: [44, 44], iconAnchor: [22, 22], tooltipAnchor: [0, -14],
    }),
    interactive: interactif, keyboard: interactif, riseOnHover: true,
  });
}

// ---------------------------------------------------------------------
// Regroupement des points : vue de loin, une bulle « 12 » remplace 12 personnes
// proches (fonction « regroupement » des Paramètres, bibliothèque Leaflet.markercluster)
// ---------------------------------------------------------------------
const OPTIONS_REGROUPEMENT = {
  // en pixels : vue de loin, les personnes d'un même quartier ; de près, seulement les points qui se chevauchent
  maxClusterRadius: (zoom) => (zoom <= 14 ? 40 : 22),
  disableClusteringAtZoom: 18,       // tout près : chaque personne a son point (même endroit : liste de choix)
  showCoverageOnHover: false,
  spiderfyOnMaxZoom: false,
  removeOutsideVisibleBounds: false, // carte tournée : tout garder (quelques centaines de points au plus)
  animate: false,
  iconCreateFunction: iconeGroupe,
};

/** Bulle d'un groupe : nombre de personnes, rouge si l'une a un besoin à faire, croix si l'un est médical (seule pastille). */
function iconeGroupe(groupe) {
  const enfants = groupe.getAllChildMarkers();
  const besoin = enfants.some((m) => m.options.etatPoint === 'rouge');
  const soin = enfants.some((m) => m.options.soin);
  const n = Number(groupe.getChildCount()); // seul contenu de la bulle : un nombre, jamais de texte saisi
  return L.divIcon({
    className: 'marqueur-groupe',
    html: `<span class="groupe-points${besoin ? ' groupe-besoin' : ''}" title="${n} personnes proches : touchez pour rapprocher">`
      + `${n}${soin ? htmlPastille('soin') : ''}</span>`,
    iconSize: [44, 44],
  });
}

// choix de l'appareil (Filtres, « Regrouper les points proches ») : décoché, chaque point est montré seul
let bullesChoisies = true;
export const choisirBulles = (oui) => { bullesChoisies = oui !== false; };

const regroupementVoulu = () => bullesChoisies && fonctionActive('regroupement') && typeof L.markerClusterGroup === 'function';

/**
 * Calque des personnes, vidé (sauf `garder`) : en bulles si la fonction « regroupement »
 * est active et que l'appareil ne l'a pas décochée (Filtres), sinon simple. Le calque est remplacé si le réglage a changé depuis le dernier dessin.
 */
export function calquePersonnes(carte, actuel = null, { garder = false } = {}) {
  const voulu = regroupementVoulu();
  const enBulles = !!actuel && typeof L.MarkerClusterGroup === 'function' && actuel instanceof L.MarkerClusterGroup;
  if (actuel && voulu === enBulles) { if (!garder) actuel.clearLayers(); return actuel; }
  if (actuel) carte.removeLayer(actuel);
  return (voulu ? L.markerClusterGroup(OPTIONS_REGROUPEMENT) : L.layerGroup()).addTo(carte);
}

/** Ajoute les repères d'un coup (bien plus rapide qu'un par un pour les bulles). */
export function remplirCalque(calque, marqueurs) {
  if (typeof calque.addLayers === 'function') calque.addLayers(marqueurs);
  else marqueurs.forEach((m) => calque.addLayer(m));
}

export function viderCalque(calque, marqueurs) {
  if (typeof calque.removeLayers === 'function') calque.removeLayers(marqueurs);
  else marqueurs.forEach((m) => calque.removeLayer(m));
}

/**
 * Cercles « en attente » (signalements pas encore validés) : posés dans le calque des
 * personnes, ils se regroupent avec elles dans les bulles « 12 ». `suivi` (`attenteVide()`)
 * retient ceux déjà posés, retirés au dessin suivant.
 */
export const attenteVide = () => ({ calque: null, marqueurs: [] });
export function poserAttente(calque, suivi, marqueurs) {
  if (suivi.calque === calque) viderCalque(calque, suivi.marqueurs);
  remplirCalque(calque, marqueurs);
  Object.assign(suivi, { calque, marqueurs });
}

/** Tout ce que lit `marqueurPoint` : deux points de même signature ont le même repère. */
function signatureRepere(p) {
  return [p.lat, p.lng, etatPoint(p).cle, categoriesAFaire(p).join(','), p.nature, p.statut, p.surnom].join('|');
}

/** Repères déjà dessinés (un objet par carte), pour `dessinerPersonnes`. */
export const reperesVides = () => ({ calque: null, parId: new Map(), affiches: new Set() });

/**
 * Dessine les personnes par différence (jauge « Vus récemment », filtres, rechargement) :
 * un repère n'est refait que si son aspect change, et seuls les repères qui apparaissent
 * ou disparaissent sont ajoutés ou retirés du calque. `creer(p)` fait le repère d'un point
 * (son action au toucher doit retrouver le point par son identifiant : le repère peut
 * servir encore après un rechargement). Renvoie le calque (remplacé si le réglage
 * « regroupement » a changé).
 */
export function dessinerPersonnes(carte, calque, reperes, points, visible, creer) {
  const actuel = calquePersonnes(carte, calque, { garder: true });
  if (actuel !== reperes.calque) Object.assign(reperes, reperesVides(), { calque: actuel });
  const voulus = new Set();
  const presents = new Set();
  for (const p of points) {
    presents.add(p.id);
    if (!visible(p)) continue;
    const signature = signatureRepere(p);
    let r = reperes.parId.get(p.id);
    if (!r || r.signature !== signature) {
      r = { signature, marqueur: creer(p) };
      reperes.parId.set(p.id, r);
    }
    voulus.add(r.marqueur);
  }
  viderCalque(actuel, [...reperes.affiches].filter((m) => !voulus.has(m)));
  remplirCalque(actuel, [...voulus].filter((m) => !reperes.affiches.has(m)));
  reperes.affiches = voulus;
  for (const id of reperes.parId.keys()) if (!presents.has(id)) reperes.parId.delete(id);
  return actuel;
}

export function marqueurPoint(p, auClic) {
  const { cle } = etatPoint(p);
  // une pastille par catégorie de besoin à faire (croix bleue : soins)
  const besoins = categoriesAFaire(p);
  const soin = besoins.includes('soin');
  const m = repere(p.lat, p.lng, `point-${cle}${p.nature === 'spot' ? ' spot' : ''}`, { besoins });
  Object.assign(m.options, { etatPoint: cle, soin }); // pour la couleur des bulles
  // texte brut (jamais de HTML) : un surnom ne doit pas pouvoir injecter de code
  const nom = p.surnom || 'Sans surnom';
  m.bindTooltip(el('span', { text: nom }), { direction: 'top' });
  // nom lu par les lecteurs d'écran (setAttribute : texte brut)
  m.on('add', () => m.getElement()?.setAttribute('aria-label', nom));
  if (auClic) brancherToucher(m, () => auClic(p));
  return m;
}

// ---------------------------------------------------------------------
// Bulle d'aperçu : un toucher sur un point montre l'essentiel ; la fiche
// s'ouvre avec « Ouvrir la fiche » (cartes des bénévoles et de l'admin).
// ---------------------------------------------------------------------

/** « il y a 3 h », « aujourd'hui », « hier », « il y a 3 jours », « il y a 2 semaines », « il y a 4 mois »… */
export function depuisQuand(date) {
  const min = Math.round((Date.now() - new Date(date).getTime()) / 60000);
  if (min < 1) return 'à l\'instant';
  if (min < 60) return `il y a ${min} min`;
  if (min < 60 * 12) return `il y a ${Math.round(min / 60)} h`;
  const jour = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const j = Math.round((jour(new Date()) - jour(new Date(date))) / 864e5);
  if (j <= 0) return 'aujourd\'hui';
  if (j === 1) return 'hier';
  if (j < 14) return `il y a ${j} jours`;
  if (j < 60) return `il y a ${Math.round(j / 7)} semaines`;
  if (j < 365) return `il y a ${Math.round(j / 30)} mois`;
  return 'il y a plus d\'un an';
}

const RESULTAT_PASSAGE = { visite: 'rencontrée', apercu: 'aperçue', absent: 'absente' };
const plusRecent = (a, b) => (!a ? b : !b ? a : (b.le > a.le ? b : a));

/**
 * Dernier passage (quel qu'en soit le résultat) et dernier besoin signalé d'une
 * personne : deux petites demandes, faites seulement à l'ouverture de l'aperçu.
 * `enAttente` : ses propositions pas encore validées (ou pas encore envoyées),
 * peut-être plus récentes. Sans réseau : ce que sait le téléphone (`horsLigne`).
 */
export async function derniersEvenements(p, enAttente = []) {
  let passage = null;
  let signalement = null;
  for (const a of enAttente) {
    const d = a.donnees || {};
    const le = d.fait_le || a.propose_le || new Date().toISOString();
    if (d.passage_type && !d.hors_maraude) passage = plusRecent(passage, { type: d.passage_type, le });
    if (d.besoins_nouveaux?.length) signalement = plusRecent(signalement, { le });
  }
  if (p.id && navigator.onLine) {
    try {
      const [rp, rb] = await Promise.all([
        sb.from('passages').select('type, fait_le').eq('point_id', p.id).order('fait_le', { ascending: false }).limit(1),
        sb.from('besoins').select('signale_le').eq('point_id', p.id).order('signale_le', { ascending: false }).limit(1),
      ]);
      if (!rp.error && !rb.error) {
        const dp = rp.data[0];
        const db = rb.data[0];
        return {
          passage: plusRecent(passage, dp && { type: dp.type, le: dp.fait_le }),
          signalement: plusRecent(signalement, db && { le: db.signale_le }),
        };
      }
    } catch { /* pas de réseau : ce que sait le téléphone */ }
  }
  for (const b of besoinsAFaire(p)) if (b.signale_le) signalement = plusRecent(signalement, { le: b.signale_le });
  return { passage, signalement, vue: p.vu_le || null, horsLigne: true };
}

/**
 * Ouvre la bulle d'aperçu au-dessus d'un point : surnom, état, dernier passage et
 * dernier signalement (`evenements`, promesse de `derniersEvenements`), besoins à
 * faire (pastilles ; « Autre » en texte), bouton « Ouvrir la fiche ». Tout en texte brut.
 */
export function ouvrirApercu(carte, { lat, lng, nom, etat = '', groupe = '', besoins = [], evenements = null, ouvrir }) {
  const contenu = el('div', { class: 'apercu-point' }, el('strong', { class: 'apercu-nom', text: nom }));
  if (etat) contenu.append(el('div', { class: 'apercu-etat', text: etat }));
  if (groupe) contenu.append(el('div', { class: 'apercu-groupe', text: groupe }));
  if (evenements) {
    const ligne = (texte) => el('div', { class: 'apercu-date', text: texte });
    const lignes = el('div', { class: 'apercu-dates' }, ligne('Passage : …'), ligne('Signalement : …'));
    contenu.append(lignes);
    evenements.then(({ passage, signalement, vue, horsLigne }) => {
      vider(lignes);
      if (horsLigne && !passage) lignes.append(ligne(`Vue : ${vue ? depuisQuand(vue) : 'jamais'} (sans réseau)`));
      else lignes.append(ligne(`Passage : ${passage ? `${depuisQuand(passage.le)}, ${RESULTAT_PASSAGE[passage.type] || 'noté'}` : 'aucun'}`));
      if (signalement || !horsLigne) lignes.append(ligne(`Signalement : ${signalement ? depuisQuand(signalement.le) : 'aucun'}`));
    }).catch(() => lignes.remove());
  }
  if (besoins.length) {
    contenu.append(el('div', { class: 'apercu-besoins' }, besoins.map((c) =>
      el('span', { class: 'apercu-besoin' }, c === 'autre' ? null : pastilleBesoin(c), NOMS_PASTILLE[c]))));
  }
  contenu.append(el('button', { type: 'button', class: 'ouvrir-fiche', text: 'Ouvrir la fiche ›',
    onclick: () => { carte.closePopup(); ouvrir(); } }));
  return L.popup({ closeButton: false, offset: [0, -12], className: 'bulle-apercu',
    autoPanPaddingTopLeft: [10, 70], autoPanPaddingBottomRight: [10, 90] })
    .setLatLng([lat, lng]).setContent(contenu).openOn(carte);
}

/**
 * Un toucher ouvre l'aperçu ; deux touchers rapprochés (double-clic) zooment
 * sur le point au lieu de l'ouvrir. L'aperçu s'ouvre donc après un court délai,
 * le temps de savoir si un second toucher suit.
 */
const DELAI_DOUBLE = 280; // millisecondes
function brancherToucher(marqueur, action) {
  let attente = null;
  marqueur.on('click', () => {
    const carte = marqueur._map;
    if (attente) {
      clearTimeout(attente);
      attente = null;
      if (carte && carte.getZoom() < carte.getMaxZoom()) {
        carte.setView(marqueur.getLatLng(), carte.getZoom() + 1);
      } else action(); // déjà au plus près : on ouvre la fiche
      return;
    }
    if (zoomerSiLoin(marqueur)) return;
    attente = setTimeout(() => { attente = null; action(); }, DELAI_DOUBLE);
  });
}

/**
 * Carte vue de très loin (tout Paris) : les points sont minuscules et serrés.
 * Un toucher rapproche d'abord la carte du secteur au lieu d'ouvrir une fiche
 * (souvent la mauvaise). Renvoie vrai si la carte a été rapprochée.
 */
const ZOOM_LOIN = 12;
function zoomerSiLoin(marqueur) {
  const carte = marqueur._map;
  if (!carte || carte.getZoom() > ZOOM_LOIN) return false;
  carte.setView(marqueur.getLatLng(), 15);
  return true;
}

export function marqueurAttente(lat, lng, titre, auClic, besoins = []) {
  const m = repere(lat, lng, 'point-attente');
  // dans une bulle « 12 » : rouge si un besoin est signalé, croix s'il est médical
  Object.assign(m.options, { etatPoint: besoins.length ? 'rouge' : 'attente', soin: besoins.some((b) => b.categorie === 'soin') });
  m.bindTooltip(el('span', { text: `${titre || 'Nouvelle personne'} (en attente)` }), { direction: 'top' });
  if (auClic) brancherToucher(m, () => auClic());
  return m;
}

/** Repère non cliquable (emplacement choisi, point mis en évidence…). */
export const repereFixe = (lat, lng, classes) => repere(lat, lng, classes, { interactif: false });

export function ajouterLegende(carte) {
  const Legende = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const SYMBOLES = { rouge: '!', vert: '✓' }; // comme sur la carte, pour les personnes daltoniennes
      const ligne = (cle, texte) => el('div', {},
        el('span', { class: 'puce', style: `background:${COULEURS[cle]}`, text: SYMBOLES[cle] || '' }), texte);
      // seuils réglables (« Paramètres ») : textes recalculés à chaque ouverture de la légende
      const vert = el('span');
      const orange = el('span');
      const gris = el('span');
      const groupe = el('div', {}, el('span', { class: 'puce-groupe', text: '3' }),
        'Bulle : plusieurs personnes proches (rouge si l\'une a un besoin) ; touchez-la pour rapprocher');
      const majSeuils = () => {
        vert.textContent = libelleVert();
        orange.textContent = libelleOrange();
        gris.textContent = libelleGris();
        groupe.hidden = !regroupementVoulu();
      };
      majSeuils();
      const d = el('details', { class: 'legende', ontoggle: majSeuils },
        el('summary', { text: 'Légende' }),
        ligne('rouge', 'Un besoin est à faire'),
        el('div', { class: 'legende-pastilles' }, CATEGORIES_PASTILLE.map((c) =>
          el('span', { class: 'ligne-pastille' }, pastilleBesoin(c), NOMS_PASTILLE[c]))),
        ligne('vert', vert),
        ligne('orange', orange),
        ligne('gris', gris),
        el('div', {}, el('span', { class: 'puce spot' }), 'Lieu habituel (pas encore rencontré)'),
        el('div', {}, el('span', { class: 'puce attente' }), 'En attente de validation'),
        groupe,
        ligneLegendeZones(),
        el('div', {}, el('span', { class: 'puce ma-position-legende' }), 'Votre position'),
      );
      L.DomEvent.disableClickPropagation(d);
      return d;
    },
  });
  new Legende().addTo(carte);
}

// ---------------------------------------------------------------------
// Position du téléphone (GPS du navigateur, gratuit). Elle reste sur le
// téléphone : elle n'est envoyée nulle part.
// ---------------------------------------------------------------------
const OPTIONS_GPS = { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 };

/** Point bleu + cercle de précision ; renvoie { lat, lng, precision }. */
function afficherMaPosition(carte, coords) {
  const ll = [coords.latitude, coords.longitude];
  // direction du déplacement (utile en camionnette, où la boussole est faussée)
  if (coords.heading != null && !Number.isNaN(coords.heading)) carte._surCapGps?.(coords.heading, coords.speed || 0);
  if (!carte._marqueurMoi) {
    carte._cercleMoi = L.circle(ll, {
      radius: coords.accuracy, color: '#1e88e5', weight: 1, opacity: 0.4,
      fillColor: '#1e88e5', fillOpacity: 0.1, interactive: false,
    }).addTo(carte);
    carte._marqueurMoi = L.marker(ll, {
      icon: L.divIcon({ className: '', html: '<div class="ma-position"></div>', iconSize: [18, 18] }),
      interactive: false,
      keyboard: false,
    }).addTo(carte);
  } else {
    carte._marqueurMoi.setLatLng(ll);
    carte._cercleMoi.setLatLng(ll).setRadius(coords.accuracy);
  }
  carte._dernierePosition = { lat: ll[0], lng: ll[1], precision: coords.accuracy, quand: Date.now() };
  return { lat: ll[0], lng: ll[1], precision: coords.accuracy };
}

/**
 * Dernière position connue du point bleu, si elle a moins de `ageMax` ms :
 * évite d'attendre le GPS quand la carte sait déjà où l'on est.
 */
export function positionRecente(carte, ageMax = 30000) {
  const d = carte._dernierePosition;
  return d && Date.now() - d.quand < ageMax ? { lat: d.lat, lng: d.lng, precision: d.precision } : null;
}

/**
 * Suivi en direct : le point bleu suit le téléphone quand il bouge, sans
 * recentrer la carte. Arrêté quand l'application n'est pas à l'écran
 * (économie de batterie), repris à son retour.
 */
export function suivreEnDirect(carte) {
  if (!navigator.geolocation || carte._suiviDirect) return;
  carte._suiviDirect = true;
  const demarrer = () => {
    if (carte._idSuivi != null) return;
    carte._idSuivi = navigator.geolocation.watchPosition(
      (pos) => {
        const moi = afficherMaPosition(carte, pos.coords);
        // ouverture : la carte vient sur la camionnette (dans Paris), si personne ne l'a encore bougée
        if (carte._vueDeDepart) {
          const depart = carte._vueDeDepart;
          carte._vueDeDepart = null;
          // (à une dizaine de mètres près : la carte se recale d'un pixel en s'affichant)
          if (dansParis(moi.lat, moi.lng) && carte.getZoom() === depart.zoom && carte.getCenter().equals(depart.centre, 1e-4)) {
            carte.panTo([moi.lat, moi.lng], { animate: false });
          }
        }
      },
      (err) => { if (err.code === 1) arreter(); }, // autorisation retirée
      { ...OPTIONS_GPS, maximumAge: 5000, timeout: 30000 },
    );
  };
  const arreter = () => {
    if (carte._idSuivi != null) navigator.geolocation.clearWatch(carte._idSuivi);
    carte._idSuivi = null;
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') demarrer(); else arreter();
  });
  demarrer();
}

/**
 * Si la localisation a déjà été autorisée, affiche le point bleu dès l'ouverture ;
 * avec `centrer`, la carte s'ouvre sur la position (dans Paris), sans changer le zoom.
 */
export async function suivreSiAutorise(carte, { centrer = false } = {}) {
  try {
    const vue = { centre: carte.getCenter(), zoom: carte.getZoom() };
    const etat = await navigator.permissions?.query({ name: 'geolocation' });
    if (etat?.state !== 'granted') return;
    if (centrer) carte._vueDeDepart = vue;
    suivreEnDirect(carte);
  } catch { /* navigateur sans cette fonction : le bouton ◎ suffit */ }
}

/** Position actuelle (recentre la carte), puis suivi en direct. */
export function suivrePosition(carte, { centrer = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Géolocalisation indisponible sur cet appareil.')); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const moi = afficherMaPosition(carte, pos.coords);
        if (centrer) carte.setView([moi.lat, moi.lng], Math.max(carte.getZoom(), 17));
        suivreEnDirect(carte);
        resolve(moi);
      },
      (err) => reject(new Error(err.code === 1
        ? 'Autorisez la localisation pour ce site dans les réglages du téléphone.'
        : 'Position introuvable. Réessayez ou touchez la carte.')),
      OPTIONS_GPS,
    );
  });
}

export function dansParis(lat, lng) {
  return lat >= LIMITES_PARIS[0][0] && lat <= LIMITES_PARIS[1][0]
      && lng >= LIMITES_PARIS[0][1] && lng <= LIMITES_PARIS[1][1];
}

// Lien « Ouvrir dans Google Maps » (gratuit, sans clé). Seules les
// coordonnées partent vers Google : jamais le surnom ni la description.
// Sur téléphone, le lien ouvre directement l'application Google Maps.
// L'association peut désactiver ces liens (« Paramètres ») : rien n'est alors affiché.
export function lienGoogleMaps(lat, lng) {
  if (lat == null || lng == null || !fonctionActive('google_maps')) return null;
  const position = `${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
  return el('a', {
    class: 'bouton secondaire',
    href: `https://www.google.com/maps/search/?api=1&query=${position}`,
    target: '_blank',
    rel: 'noopener noreferrer',
    text: '📍 Google Maps',
  });
}

// ---------------------------------------------------------------------
// Distances et directions (« Autour de moi », itinéraire) : calculées sur le
// téléphone, rien n'est envoyé.
// ---------------------------------------------------------------------
export const distanceEntre = (a, b) => L.latLng(a.lat, a.lng).distanceTo([b.lat, b.lng]);

/** Cap de a vers b, en degrés depuis le nord (0 = nord, 90 = est). */
export function capVers(a, b) {
  const rad = Math.PI / 180;
  const p1 = a.lat * rad;
  const p2 = b.lat * rad;
  const dl = (b.lng - a.lng) * rad;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}

const CARDINAUX = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
export const pointCardinal = (cap) => CARDINAUX[Math.round(cap / 45) % 8];

/** « 60 m vers le nord-est », « 1,7 km vers l'ouest » : un déplacement de a vers b. */
export function deplacementEnMots(a, b) {
  const direction = pointCardinal(capVers(a, b));
  return `${texteDistance(distanceEntre(a, b))} vers ${/^[eo]/.test(direction) ? 'l\'' : 'le '}${direction}`;
}

/** Au-delà, un déplacement est confirmé (« Est-ce bien la bonne personne ? »). */
export const DEPLACEMENT_LOIN = 300; // mètres

/** « 40 m », « 1,2 km ». */
export function texteDistance(m) {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

/** Ordre de passage : depuis `depart`, toujours l'étape la plus proche de la précédente. */
export function ordonnerEtapes(depart, etapes) {
  const reste = [...etapes];
  const ordre = [];
  let ici = depart;
  while (reste.length) {
    let iMin = 0;
    let dMin = Infinity;
    reste.forEach((e, i) => { const d = distanceEntre(ici, e); if (d < dMin) { dMin = d; iMin = i; } });
    const [e] = reste.splice(iMin, 1);
    ordre.push({ ...e, depuisPrecedente: dMin });
    ici = e;
  }
  return ordre;
}

// Google Maps accepte 9 étapes intermédiaires + l'arrivée, mais seulement 3 + 1
// quand le lien s'ouvre dans le navigateur d'un iPhone sans l'application.
export const etapesParLien = (ua = navigator.userAgent) => (/iPhone|iPad|iPod/.test(ua) ? 4 : 10);

/**
 * Liens « itinéraire » Google Maps (gratuits, sans clé), par tranches : seules
 * les coordonnées des étapes partent vers Google, jamais un surnom. Le départ
 * est la position du téléphone (Google la connaît déjà) ; une tranche suivante
 * part de la dernière étape de la précédente.
 */
export function liensItineraire(etapes, parLien = etapesParLien()) {
  const coord = (e) => `${Number(e.lat).toFixed(5)},${Number(e.lng).toFixed(5)}`;
  const liens = [];
  for (let i = 0; i < etapes.length; i += parLien) {
    const tranche = etapes.slice(i, i + parLien);
    const params = new URLSearchParams({ api: '1' });
    if (i > 0) params.set('origin', coord(etapes[i - 1]));
    params.set('destination', coord(tranche[tranche.length - 1]));
    if (tranche.length > 1) params.set('waypoints', tranche.slice(0, -1).map(coord).join('|'));
    params.set('travelmode', 'driving');
    liens.push({ de: i + 1, a: i + tranche.length, url: `https://www.google.com/maps/dir/?${params}` });
  }
  return liens;
}

// ---------------------------------------------------------------------
// Orientation de la carte : nord en haut / suivre ma direction / rotation
// libre (deux doigts). L'autorisation « boussole » n'est demandée QUE si
// l'utilisateur choisit « Suivre ma direction ».
// ---------------------------------------------------------------------
const MODES_ORIENTATION = {
  nord: { icone: '⬆', texte: 'Nord', titre: 'Nord en haut' },
  suivre: { icone: '🧭', texte: 'Direction', titre: 'Suivre ma direction' },
  libre: { icone: '✋', texte: 'Libre', titre: 'Rotation libre (deux doigts)' },
};
const VITESSE_GPS = 1.5; // m/s : au-delà, la direction du GPS remplace la boussole

export function brancherOrientation(carte) {
  if (typeof carte.setBearing !== 'function') return null; // complément absent
  let mode = 'nord';
  let parProgramme = false;
  let dernierCapGps = 0;
  const evenement = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';

  const tourner = (degres) => { parProgramme = true; carte.setBearing(((degres % 360) + 360) % 360); parProgramme = false; };
  const angleEcran = () => (screen.orientation?.angle ?? window.orientation ?? 0);
  const orienterVers = (cap) => tourner(-(cap + angleEcran()));

  const surBoussole = L.Util.throttle((e) => {
    if (mode !== 'suivre' || Date.now() - dernierCapGps < 5000) return;
    let cap = e.webkitCompassHeading; // iPhone
    if (cap == null && e.alpha != null && (e.absolute || evenement === 'deviceorientationabsolute')) cap = 360 - e.alpha;
    if (cap != null) orienterVers(cap);
  }, 100);
  carte._surCapGps = (cap, vitesse) => {
    if (mode !== 'suivre' || vitesse < VITESSE_GPS) return;
    dernierCapGps = Date.now();
    orienterVers(cap);
  };

  const bouton = el('button', { type: 'button', class: 'bouton-orientation', id: 'btn-orientation',
    onclick: () => changerMode({ nord: 'suivre', suivre: 'libre', libre: 'nord' }[mode]) });
  const Controle = L.Control.extend({
    options: { position: 'topright' },
    onAdd() { L.DomEvent.disableClickPropagation(bouton); return bouton; },
  });
  new Controle().addTo(carte);

  const majBouton = () => {
    const m = MODES_ORIENTATION[mode];
    bouton.textContent = `${m.icone} ${m.texte}`;
    bouton.title = `${m.titre} (toucher pour changer)`;
    bouton.setAttribute('aria-label', `Orientation de la carte : ${m.titre}. Toucher pour changer.`);
    bouton.dataset.mode = mode;
  };

  async function changerMode(nouveau) {
    window.removeEventListener(evenement, surBoussole);
    if (nouveau === 'suivre') {
      // iPhone : l'autorisation est demandée ici, au toucher du bouton, et seulement ici
      if (typeof window.DeviceOrientationEvent?.requestPermission === 'function') {
        let reponse = 'denied';
        try { reponse = await window.DeviceOrientationEvent.requestPermission(); } catch { /* refus */ }
        if (reponse !== 'granted') {
          toast('Boussole non autorisée : la carte reste orientée nord.', 'erreur');
          nouveau = 'nord';
        }
      }
      if (nouveau === 'suivre') {
        window.addEventListener(evenement, surBoussole);
        toast('La carte suit votre direction. Touchez à nouveau pour la rotation libre.');
      }
    }
    mode = nouveau;
    if (mode === 'nord') tourner(0);
    majBouton();
  }

  // Rotation à deux doigts : on passe en rotation libre
  carte.on('rotate', () => { if (!parProgramme && mode !== 'libre') { window.removeEventListener(evenement, surBoussole); mode = 'libre'; majBouton(); } });
  majBouton();
  return { mode: () => mode };
}
