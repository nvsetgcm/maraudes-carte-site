// « Février 2027 en chiffres » : bas de l'onglet Harmonisation du planning (planning.js). Tout vient du résultat
// déjà reçu (champs `chiffres` et `indicateurs`) : aucune lecture de plus. Une seule couleur de série (bleu), le mois de l'an
// dernier en gris, le rouge réservé aux postes à pourvoir ; chaque graphique a ses valeurs au toucher (<title>). Chaque carte s'envoie ou se copie en image (PNG fabriqué ici, toujours
// sur fond clair) ; le bilan complet ne contient aucun nom : il est fait pour les groupes de maraudeurs.
import { el, vider } from './commun.js';

const svg = (nom, attributs = {}, ...contenu) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', nom);
  for (const [k, v] of Object.entries(attributs)) e.setAttribute(k, String(v));
  e.append(...contenu.map((c) => (c instanceof Node ? c : String(c))));
  return e;
};
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/** Titre de colonne qui trie (flèche seulement sur la colonne active) : partagé avec le Classement. */
export const colonneTri = (cle, titre, tri, choisir, long = titre) => el('th', { class: cle === 'nom' ? '' : 'nombre',
  'aria-sort': tri.col === cle ? (tri.sens < 0 ? 'descending' : 'ascending') : 'none' },
el('button', { type: 'button', class: 'tri', title: `Trier : ${long}`, 'aria-label': `Trier : ${long}`, text: `${titre}${tri.col === cle ? (tri.sens < 0 ? ' ↓' : ' ↑') : ''}`,
  onclick: () => choisir(tri.col === cle ? { col: cle, sens: -tri.sens } : { col: cle, sens: cle === 'nom' ? 1 : -1 }) }));

function tableauPersonnes(personnes) {
  const zone = el('div', {});
  zone.lignes = () => tries.slice(0, tous ? 80 : 8);
  let tries = [];
  let tri = { col: 'total', sens: -1 }; let tous = false;
  const COLONNES = [['nom', 'Nom'], ['chef', 'Chef'], ['chauffeur', 'Chauf.', 'Chauffeur'], ['equipier', 'Équip.', 'Équipier'], ['total', 'Total']];
  function dessiner() {
    tries = [...personnes].sort((a, b) => (tri.col === 'nom' ? a.nom.localeCompare(b.nom) : a[tri.col] - b[tri.col]) * tri.sens
      || b.total - a.total || a.nom.localeCompare(b.nom));
    vider(zone).append(el('table', { class: 'tableau-planning classement compact personnes-harmo' },
      el('thead', {}, el('tr', {}, COLONNES.map(([c, court, long]) => colonneTri(c, court, tri, (t) => { tri = t; dessiner(); }, long)))),
      el('tbody', {}, (tous ? tries : tries.slice(0, 8)).map((p) => el('tr', {},
        el('td', { class: 'nom-classement' }, p.nom, p.vise ? el('span', { title: 'Visé par une suggestion', text: ' ⚠' }) : null),
        ['chef', 'chauffeur', 'equipier'].map((c) => el('td', { class: `nombre${p[c] ? '' : ' doux'}`, text: p[c] ? String(p[c]) : '–' })),
        el('td', { class: 'nombre' }, el('strong', { text: String(p.total) }))))))
    );
    if (personnes.length > 8) {
      zone.append(el('button', { type: 'button', class: 'secondaire voir-tous-harmo', text: tous ? 'Réduire' : `Voir les ${personnes.length} maraudeurs`,
        onclick: () => { tous = !tous; dessiner(); } }));
    }
  }
  dessiner();
  return zone;
}

function graphiqueSoirs(soirs) {
  const L = 334; const G = 58; const pas = (L - G) / Math.max(1, soirs.length); const w = Math.max(3, pas - 2);
  const y = (v) => 92 - v * 16;
  const s = svg('svg', { viewBox: `0 0 ${L} 150`, role: 'img', 'aria-label': 'Places prises chaque soir, sur 5, et postes de chef ou de chauffeur à pourvoir' },
    svg('text', { x: G - 6, y: y(0), 'text-anchor': 'end' }, '0'), svg('text', { x: G - 6, y: y(5) + 8, 'text-anchor': 'end' }, '5'),
    svg('text', { x: 0, y: 108 }, 'Chef'), svg('text', { x: 0, y: 123 }, 'Chauffeur'));
  soirs.forEach((q, i) => {
    const x = G + i * pas; const c = x + w / 2;
    const g = svg('g', {}, svg('title', {}, `${q.j} : ${pluriel(q.n, 'place')} sur 5${q.chef ? '' : ', sans chef'}${q.chauffeur ? '' : ', sans chauffeur'}`),
      svg('rect', { class: 'piste', x, y: y(5), width: w, height: 80, rx: 2 }));
    if (q.n) g.append(svg('rect', { class: 'serie', x, y: y(q.n), width: w, height: q.n * 16, rx: 2 }));
    if (!q.chef) g.append(svg('circle', { class: 'manque', cx: c, cy: 104, r: 3.4 }));
    if (!q.chauffeur) g.append(svg('circle', { class: 'manque', cx: c, cy: 119, r: 3.4 }));
    g.append(svg('text', { class: 'petit', x: c, y: 134, 'text-anchor': 'middle' }, 'DLMMJVS'[q.js] || ''));
    if (q.js === 1 || i === 0) g.append(svg('text', { x: c, y: 147, 'text-anchor': 'middle' }, q.j)); // le 1er et chaque lundi
    s.append(g);
  });
  return s;
}

function graphiqueVitesse({ cette, avant }, places) {
  const L = 334; const D = 40;
  const jours = Math.max(cette.length, avant?.length || 0, 8) - 1;
  const max = Math.max(places, ...cette, ...(avant || []));
  const X = (d) => 30 + (d * (L - 30 - D)) / jours; const Y = (v) => 150 - (v * 138) / max;
  const s = svg('svg', { viewBox: `0 0 ${L} 175`, role: 'img', 'aria-label': 'Places prises depuis la première inscription du mois' });
  for (const v of [...new Set([0, 50, 100, max])].filter((n) => n === max || n < max - 15)) {
    s.append(svg('line', { class: 'grille', x1: 30, x2: L - D, y1: Y(v), y2: Y(v) }), svg('text', { x: 24, y: Y(v) + 4, 'text-anchor': 'end' }, v));
  }
  const pas = jours > 20 ? 15 : jours > 10 ? 5 : 2;
  for (let d = 0; d <= jours; d += pas) s.append(svg('text', { x: X(d), y: 168, 'text-anchor': d ? 'middle' : 'start' }, d ? `${d} j` : 'ouverture'));
  const trait = (v, cls) => s.append(svg('path', { class: `trait ${cls}`, d: v.map((q, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(q).toFixed(1)}`).join('') }),
    ...v.map((q, i) => svg('circle', { class: i === v.length - 1 ? `bout ${cls}` : 'cible', cx: X(i), cy: Y(q), r: i === v.length - 1 ? 5 : 7 },
      svg('title', {}, `Après ${pluriel(i, 'jour')} : ${pluriel(q, 'place')}`))));
  if (avant?.length) {
    const fin = avant[avant.length - 1];
    trait(avant, 'contexte');
    s.append(svg('text', { x: X(avant.length - 1) + 9, y: Y(fin) + 4 }, fin));
  }
  const n = cette.length - 1; const aGauche = n > jours * 0.3;
  trait(cette, 'courant');
  // au-dessus à gauche du point (la courbe monte, cette place reste libre) ; au début du mois, en dessous à droite
  s.append(svg('text', { class: 'fort', x: aGauche ? X(n) - 7 : X(n) + 9, y: aGauche ? Math.max(12, Y(cette[n]) - 9) : Math.min(146, Y(cette[n]) + 17),
    'text-anchor': aGauche ? 'end' : 'start' }, `${cette[n]} après ${n} j`));
  return s;
}

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const virgule = (n) => String(n).replace('.', ',');
// ---------------------------------------------------------------------
// Répartition : des totaux seulement, les mêmes lignes à l'écran et sur l'image
// ---------------------------------------------------------------------
/** [[grand chiffre, texte]] : qui a la chance de marauder ce mois-ci. */
function lignesRepartition(i, c) {
  const d = i.demandees;
  return [
    [String(i.maraudeurs), `maraudeurs différents inscrits${i.actifs > i.maraudeurs ? `, sur ${i.actifs} venus depuis un an` : ''}`],
    [String(i.nouveaux), i.nouveaux > 1 ? 'font leur toute première maraude' : 'fait sa toute première maraude'],
    [`${pct(c.repartition[0] + c.repartition[1], i.maraudeurs)} %`, 'viennent 1 ou 2 fois dans le mois'],
    [virgule(i.moyenne), `soirées par maraudeur en moyenne (${i.max} au plus)`],
    d.places ? [String(d.maraudeurs), `maraudeurs se partagent les ${d.places} places très demandées`] : null,
    [`${i.parRole.chef} / ${i.parRole.chauffeur} / ${i.parRole.equipier}`, 'chefs / chauffeurs / équipiers différents'],
  ].filter(Boolean);
}
const BARRES_MOIS = ['1 soirée', '2 soirées', '3 soirées', '4 ou plus'];
const BARRES_DEMANDEES = ['aucune', '1 soirée', '2 soirées', '3 soirées', '4 ou plus'];
const barres = (titres, valeurs) => titres.map((t, i) => {
  const barre = el('i', {}); barre.style.width = `${Math.round((valeurs[i] / Math.max(1, ...valeurs)) * 85)}%`;
  return el('div', { class: 'ligne-repartition' }, t, el('span', {}, barre, el('strong', { text: String(valeurs[i]) })));
});

// ---------------------------------------------------------------------
// Images : morceaux SVG empilés, puis PNG (couleurs écrites en dur : une image n'a pas la feuille de style)
// ---------------------------------------------------------------------
const POLICE = 'Arial, Helvetica, sans-serif';
const LARGEUR = 374; const MARGE = 20; const CORPS = LARGEUR - 2 * MARGE;
const TON = { texte: '#1f1f1f', doux: '#5f5f5f', serie: '#257de0', contexte: '#8b8b8b', piste: '#cce3fd', manque: '#c62828', grille: '#e7e7e7', mieux: '#2e7d32', moins: '#b45309' };
const REGLES_IMAGE = { piste: { fill: TON.piste }, serie: { fill: TON.serie }, manque: { fill: TON.manque }, grille: { stroke: TON.grille },
  trait: { fill: 'none', 'stroke-width': 2, 'stroke-linejoin': 'round' }, bout: { stroke: '#fff', 'stroke-width': 2 } };
const mot = (x, y, texte, { taille = 12, ton = 'texte', gras = false, ancre = 'start' } = {}) => svg('text', { x, y, 'font-size': taille, fill: TON[ton],
  'font-weight': gras ? 700 : 400, 'text-anchor': ancre, 'font-family': POLICE }, texte);
/** Copie d'un graphique de l'écran, couleurs et tailles posées sur chaque élément. */
function figer(graphe, y) {
  const [, , l, h] = graphe.getAttribute('viewBox').split(' ').map(Number);
  const c = graphe.cloneNode(true);
  for (const [k, v] of Object.entries({ x: MARGE, y, width: CORPS, height: (h * CORPS) / l })) c.setAttribute(k, String(v));
  c.querySelectorAll('title, .cible').forEach((e) => e.remove());
  for (const e of c.querySelectorAll('*')) {
    const cl = e.classList;
    for (const [nom, attributs] of Object.entries(REGLES_IMAGE)) if (cl.contains(nom)) for (const [k, v] of Object.entries(attributs)) e.setAttribute(k, String(v));
    if (cl.contains('courant') || cl.contains('contexte')) e.setAttribute(cl.contains('trait') ? 'stroke' : 'fill', cl.contains('courant') ? TON.serie : TON.contexte);
    if (e.tagName === 'text') {
      const fort = cl.contains('fort');
      for (const [k, v] of Object.entries({ fill: fort ? TON.texte : TON.doux, 'font-size': fort ? 12 : cl.contains('petit') ? 9 : 11, 'font-weight': fort ? 700 : 400, 'font-family': POLICE })) e.setAttribute(k, String(v));
    }
  }
  return [c, (h * CORPS) / l];
}
const couper = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
/** Morceau « titre + corps » : (y) => [nœuds, hauteur]. */
const morceau = (titre, sous, corps) => (y) => {
  const noeuds = [mot(MARGE, y + 14, titre, { taille: 14, gras: true }), sous ? mot(MARGE, y + 29, sous, { taille: 10.5, ton: 'doux' }) : ''];
  const haut = y + (sous ? 38 : 24);
  const [suite, h] = corps(haut);
  return [[...noeuds, ...suite], haut - y + h];
};
const morceauGraphe = (titre, sous, graphe, legende) => morceau(titre, sous, (y) => {
  const [g, h] = figer(graphe, y);
  if (!legende) return [[g], h];
  const n = [g]; let x = MARGE;
  for (const [texte, ton] of legende) { n.push(svg('rect', { x, y: y + h + 5, width: 16, height: 3, rx: 1.5, fill: TON[ton] }), mot(x + 21, y + h + 10, texte, { taille: 11 })); x += 130; }
  return [n, h + 14];
});
const grille = (entetes, lignes, premiere) => (y) => { // tableau : première colonne à gauche, les autres centrées
  const n = []; const l = (CORPS - premiere) / (entetes.length - 1); const x = (i) => (i ? MARGE + premiere + l * (i - 0.5) : MARGE);
  entetes.forEach((t, i) => { // « Au départ (3/2) » sur deux lignes
    const [a, b] = t.split(' ('); const o = { taille: 10, ton: 'doux', ancre: i ? 'middle' : 'start' };
    n.push(mot(x(i), y + 9, a, o)); if (b) n.push(mot(x(i), y + 20, `(${b}`, o));
  });
  let bas = y + (entetes.some((t) => t.includes(' (')) ? 26 : 15);
  for (const cellules of lignes) {
    n.push(svg('line', { x1: MARGE, x2: LARGEUR - MARGE, y1: bas, y2: bas, stroke: TON.grille }));
    cellules.forEach((c, i) => { const { t, ...o } = typeof c === 'object' ? c : { t: c }; n.push(mot(x(i), bas + 15, t, { taille: 12, ancre: i ? 'middle' : 'start', ...o })); });
    bas += 22;
  }
  return [n, bas - y];
};
/** Coupe un texte en lignes de `n` caractères au plus, entre deux mots. */
const enLignes = (t, n) => t.split(' ').reduce((l, x) => {
  if (l.length && `${l[l.length - 1]} ${x}`.length <= n) l[l.length - 1] += ` ${x}`; else l.push(x);
  return l;
}, []);
const morceauChances = (i, c) => morceau('Qui a la chance de marauder ?', '', (y) => {
  const n = []; let h = y;
  for (const [v, t] of lignesRepartition(i, c)) {
    const lignes = enLignes(t, 45);
    n.push(mot(MARGE + 64, h + 16, v, { taille: v.length > 6 ? 11.5 : 17, gras: true, ancre: 'end' }), ...lignes.map((l, k) => mot(MARGE + 74, h + 15 + k * 14, l)));
    h += 11 + lignes.length * 14;
  }
  return [n, h - y];
});
const morceauPersonnes = (personnes) => morceau('Inscriptions par maraudeur', '', grille(['Nom', 'Chef', 'Chauffeur', 'Équipier', 'Total'],
  personnes.map((p) => [{ t: couper(p.nom, 20), gras: true }, ...['chef', 'chauffeur', 'equipier'].map((c) => (p[c] ? String(p[c]) : { t: '–', ton: 'doux' })), { t: String(p.total), gras: true }]), 140));
const morceauBarres = (titre, sous, titres, valeurs) => morceau(titre, sous, (y) => {
  const maxi = Math.max(1, ...valeurs); const n = [];
  titres.forEach((t, i) => {
    const w = (valeurs[i] / maxi) * 210; const h = y + i * 25;
    n.push(mot(MARGE, h + 14, t), w ? svg('rect', { x: 95, y: h + 2, width: w, height: 17, rx: 3, fill: TON.serie }) : '', mot(95 + w + 6, h + 15, String(valeurs[i]), { gras: true }));
  });
  return [n, titres.length * 25];
});

/** PNG (Blob) des morceaux empilés, avec le mois en tête et la date en pied. */
async function image(titre, morceaux) {
  const n = [mot(MARGE, 31, titre, { taille: 17, gras: true })]; let y = 48;
  for (const m of morceaux) { const [noeuds, h] = m(y); n.push(...noeuds.filter(Boolean)); y += h + 22; }
  n.push(mot(MARGE, y + 2, `Planning des maraudes, le ${new Date().toLocaleDateString('fr-FR')}`, { taille: 9.5, ton: 'doux' }));
  const H = Math.ceil(y + 16); const E = 3;
  const s = svg('svg', { xmlns: 'http://www.w3.org/2000/svg', width: LARGEUR * E, height: H * E, viewBox: `0 0 ${LARGEUR} ${H}` },
    svg('rect', { width: LARGEUR, height: H, fill: '#fff' }), svg('rect', { width: LARGEUR, height: 5, fill: '#bf2426' }), ...n);
  const img = new Image();
  await new Promise((ok, non) => { img.onload = ok; img.onerror = () => non(new Error('image impossible')); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(s))}`; });
  const c = document.createElement('canvas'); c.width = LARGEUR * E; c.height = H * E;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, non) => c.toBlob((b) => (b ? ok(b) : non(new Error('image impossible'))), 'image/png'));
}
function telecharger(blob, nom) {
  const url = URL.createObjectURL(blob); const a = el('a', { href: url, download: nom });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Copie une image PNG ; `promesse` (un Blob) est donnée au presse-papiers dans le geste même (exigé par Safari).
 *  Faux si le navigateur le refuse : à l'appelant d'enregistrer l'image. */
export const copierPng = async (promesse) => {
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': promesse })]); return true; } catch { return false; }
};

/** Bloc complet, ou null si le planning n'a pas envoyé ces chiffres (moteur plus ancien, mois vide).
 *  `prevenir(message, type)` : petit message à l'écran. */
export function blocChiffres(c, mois, indicateurs, prevenir = () => {}) {
  if (!c?.places || !Array.isArray(c.soirs)) return null;
  const nomFichier = (cle) => `maraudes-${mois}-${cle}.png`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9.]+/g, '-');
  const titreImage = `Maraudes de ${mois.toLowerCase()}`;
  const copierImage = async (cle, morceaux) => {
    const blob = image(titreImage, morceaux());
    if (await copierPng(blob)) prevenir('Image copiée : collez-la dans WhatsApp.', 'ok');
    else {
      try { telecharger(await blob, nomFichier(cle)); prevenir('Copie impossible ici : l\'image est enregistrée dans vos téléchargements.', 'ok'); } catch { prevenir('L\'image n\'a pas pu être fabriquée.', 'erreur'); }
    }
  };
  const envoyerImage = async (cle, morceaux) => {
    try {
      const fichier = new File([await image(titreImage, morceaux())], nomFichier(cle), { type: 'image/png' });
      if (navigator.canShare?.({ files: [fichier] })) {
        try { await navigator.share({ files: [fichier] }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      telecharger(fichier, fichier.name); prevenir('Image enregistrée dans vos téléchargements.', 'ok');
    } catch { prevenir('L\'image n\'a pas pu être fabriquée.', 'erreur'); }
  };
  const boutonsImage = (cle, titre, morceaux) => el('div', { class: 'outils-carte-stat' },
    el('button', { type: 'button', class: 'secondaire copier-image', title: 'Copier l\'image', 'aria-label': `Copier l'image : ${titre}`, text: '📋', onclick: () => copierImage(cle, morceaux) }),
    el('button', { type: 'button', class: 'secondaire envoyer-image', title: 'Envoyer ou enregistrer l\'image', 'aria-label': `Envoyer l'image : ${titre}`, text: '📤', onclick: () => envoyerImage(cle, morceaux) }));

  const nb = (f) => c.soirs.filter(f).length;
  const tuile = (valeur, texte) => el('div', { class: 'chiffre-stat' }, el('strong', { text: valeur }), el('span', { text: texte }));
  const carte = (cle, titre, sous, morceaux, ...corps) => el('article', { class: `carte-chiffres ${cle}` },
    el('div', { class: 'entete-carte-stat' }, el('div', {}, el('h4', { text: titre }), sous ? el('p', { class: 'doux', text: sous }) : null), boutonsImage(cle, titre, morceaux)), ...corps);
  const courbe = c.courbe?.cette?.length ? c.courbe : null;
  const personnes = tableauPersonnes(c.personnes || []);
  const grapheSoirs = graphiqueSoirs(c.soirs);
  const grapheVitesse = courbe && graphiqueVitesse(courbe, c.places);
  const d = indicateurs?.demandees?.places ? indicateurs.demandees : null;
  const TITRE_MOIS = ['Combien de soirées chacun ?', 'Nombre de maraudeurs selon leurs soirées du mois'];
  const TITRE_DEMANDEES = ['Et sur les soirées très demandées ?', 'Nombre de maraudeurs selon leurs soirées très demandées du mois'];
  const M = {
    chances: () => [morceauChances(indicateurs, c)],
    demandees: () => [morceauBarres(...TITRE_DEMANDEES, BARRES_DEMANDEES, d.repartition)],
    soirs: () => [morceauGraphe('Places prises, soir par soir', 'Sur 5 places. Points rouges : poste à pourvoir', grapheSoirs)],
    vitesse: () => [morceauGraphe('Vitesse de remplissage', 'Places prises depuis la première inscription du mois', grapheVitesse,
      courbe.avant ? [[mois, 'serie'], [courbe.moisAvant, 'contexte']] : null)],
    repartition: () => [morceauBarres(...TITRE_MOIS, BARRES_MOIS, c.repartition)],
    personnes: () => [morceauPersonnes(personnes.lignes())],
  };
  const complet = () => [indicateurs && M.chances, M.repartition, d && M.demandees, M.soirs, courbe && M.vitesse].filter(Boolean).flatMap((m) => m());
  return el('section', { class: 'chiffres-harmo' }, el('h3', { text: `📊 ${mois} en chiffres` }),
    el('p', { class: 'doux', text: 'Inscriptions connues au moment de l\'harmonisation' }),
    el('div', { class: 'tuiles-harmo' },
      tuile(`${c.prises} / ${c.places}`, `places prises (${pct(c.prises, c.places)} %)`),
      tuile(`${nb((s) => s.n >= 5)} / ${c.soirs.length}`, 'soirées complètes'),
      tuile(String(nb((s) => !s.chef)), 'sans chef'), tuile(String(nb((s) => !s.chauffeur)), 'sans chauffeur')),
    el('div', { class: 'bilan-image' }, el('strong', { text: '📤 Bilan à envoyer aux maraudeurs' }),
      el('p', { class: 'doux', text: 'Une seule image avec les indicateurs de répartition et les graphiques, sans aucun nom.' }),
      el('div', { class: 'rangee-boutons' },
        el('button', { type: 'button', class: 'envoyer-bilan', text: 'Envoyer l\'image', onclick: () => envoyerImage('bilan', complet) }),
        el('button', { type: 'button', class: 'secondaire copier-bilan', text: '📋 Copier l\'image', onclick: () => copierImage('bilan', complet) }))),
    indicateurs && carte('chances', 'Qui a la chance de marauder ?', '', M.chances, el('ul', { class: 'indicateurs-harmo' },
      lignesRepartition(indicateurs, c).map(([v, t]) => el('li', {}, el('strong', { text: v }), el('span', { text: t }))))),
    carte('repartition', ...TITRE_MOIS, M.repartition, ...barres(BARRES_MOIS, c.repartition)),
    d && carte('demandees', ...TITRE_DEMANDEES, M.demandees, ...barres(BARRES_DEMANDEES, d.repartition)),
    carte('personnes', 'Inscriptions par maraudeur', '⚠ : visé par une suggestion ci-dessus', M.personnes, personnes),
    carte('soirs', 'Places prises, soir par soir', 'Sur 5 places. Points rouges : poste à pourvoir', M.soirs, grapheSoirs),
    courbe && carte('vitesse', 'Vitesse de remplissage', `Places prises depuis la première inscription du mois${courbe.avant ? ''
      : ` (dates trop incertaines pour comparer à ${courbe.moisAvant})`}`, M.vitesse, grapheVitesse,
    courbe.avant ? el('p', { class: 'legende-harmo' }, el('span', { class: 'courant', text: mois }), el('span', { class: 'contexte', text: courbe.moisAvant })) : null));
}
