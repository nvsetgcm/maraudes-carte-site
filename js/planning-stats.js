// Statistiques du planning des maraudes (onglet « Classement » de planning.js, administrateurs seulement) :
// graphiques, chiffres, partage d'une statistique (WhatsApp…), image PNG d'un graphique, tableur CSV et
// rapport PDF. Mêmes cartes, descriptions et exports que l'application Google de planning ; tout est
// fait dans le navigateur à partir du résultat de statsFinaliser (rien n'est envoyé ailleurs).
// Chart.js (graphiques) et jsPDF (rapport) sont copiés dans vendor/ (licence MIT) et chargés à la
// première utilisation seulement : ni le reste de l'administration ni la carte ne les téléchargent.
// Aucun innerHTML : noms et textes passent par el() / textContent ; le dessin des graphiques n'utilise
// que des données (pas de HTML).
import { el, vider, toast } from './commun.js';
import { copierPng } from './planning-chiffres.js';

// ---------------------------------------------------------------------
// Bibliothèques chargées à la demande (même origine : permises par la règle de sécurité)
// ---------------------------------------------------------------------
const chargements = {};
function chargerScript(chemin, nomGlobal) {
  if (window[nomGlobal]) return Promise.resolve(window[nomGlobal]);
  if (!chargements[chemin]) {
    chargements[chemin] = new Promise((ok, echec) => {
      const s = el('script', { src: new URL(`../vendor/${chemin}`, import.meta.url).href });
      s.addEventListener('load', () => (window[nomGlobal] ? ok(window[nomGlobal]) : echec(new Error('Bibliothèque illisible.'))));
      s.addEventListener('error', () => { delete chargements[chemin]; s.remove(); echec(new Error('Bibliothèque introuvable : vérifiez le réseau.')); });
      document.head.append(s);
    });
  }
  return chargements[chemin];
}
export const chargerChart = () => chargerScript('chartjs/chart.umd.js', 'Chart');
const chargerJsPdf = () => chargerScript('jspdf/jspdf.umd.min.js', 'jspdf');

// ---------------------------------------------------------------------
// Couleurs et descriptions (identiques à l'application Google)
// ---------------------------------------------------------------------
const LIBELLES_ROLES = { chef: 'Chef', pilote: 'Chauffeur', equipier: 'Équipier' };
const COULEUR_ROLE = { chef: '#c23b22', pilote: '#2a7d6f', equipier: '#d99a2b' };
const SERIE = ['#c23b22', '#2a7d6f', '#d99a2b', '#5566aa', '#9c4f96', '#6b8e23', '#cc6677', '#8a8070'];
const GRIS_VIDE = '#cfc7b8';
const ENCRE_EXPORT = '#1a1a1a';
const DOUX_EXPORT = '#8a8070';

const DESCRIPTIONS = {
  kpi_maraudes: 'Jours avec au moins un inscrit',
  kpi_creneaux: 'Cases du planning remplies (5 par maraude complète)',
  kpi_maraudeurs: 'Personnes différentes inscrites sur la période',
  kpi_vides: 'Cases du planning restées vides',
  kpi_taux: 'Créneaux pourvus / créneaux totaux',
  kpi_moyenne: 'Nombre moyen d\'inscrits par jour de maraude',
  kpi_couverts: 'Part des jours du planning ayant au moins un inscrit',
  resume: 'Chiffres clés de la période : une « maraude » = un jour avec au moins un inscrit ; un « créneau » = une case du planning (5 par maraude : chef, chauffeur, 3 équipiers).',
  topchefs: 'Bénévoles ayant le plus souvent tenu le rôle de chef sur la période.',
  topchauffeurs: 'Bénévoles ayant le plus souvent tenu le rôle de chauffeur sur la période.',
  topequipiers: 'Bénévoles ayant le plus souvent été équipiers sur la période.',
  evolution: 'Pour chaque mois : nombre de maraudes (jours avec au moins un inscrit), nombre de maraudeurs différents et taux de remplissage des créneaux (%).',
  topmois: 'Pour chaque mois, le ou les bénévoles les plus inscrits dans chaque rôle.',
  parjour: 'Pour chaque jour de la semaine : nombre de maraudes, nombre de maraudeurs différents et taux de remplissage des créneaux (%).',
  repartition: 'Part de chaque rôle dans l\'ensemble des créneaux pourvus de la période.',
  topjour: 'Pour chaque jour de la semaine, le ou les bénévoles les plus inscrits dans chaque rôle.',
  heatmap: 'Part des places pourvues (%) par mois × jour de la semaine : plus la case est foncée, plus il y a eu de maraudeurs inscrits.',
  remplissage: 'Créneaux pourvus et créneaux vides pour chaque rôle : repère les postes difficiles à pourvoir.',
  churn: 'Mouvements enregistrés dans le journal sur la période : ajouts, remplacements, suppressions, annulations, préinscriptions.',
  couverture: 'Créneaux pourvus et trous (créneaux restés vides) mois par mois : mesure le remplissage du planning.',
  qualite: 'Maraudes complètes (5 inscrits sur 5) et partielles (1 à 4 inscrits) mois par mois : mesure la qualité des équipages.',
  tauxmois: 'Pourcentage de créneaux pourvus chaque mois (pourvus / total) : suit l\'évolution du remplissage dans le temps.',
  vitesse: 'Rang moyen auquel chaque jour de semaine se remplit dans son mois (1 = pris en premier), d\'après le journal.',
  cumul: 'Pour les derniers mois, cumul des inscriptions selon le nombre de jours écoulés depuis la première inscription du mois.',
  fidelite_historique: 'Nouveaux = jamais inscrits depuis le début des plannings ; récurrents = déjà venus au moins une fois auparavant.',
  fidelite_periode: 'Nouveaux = pas encore vus depuis le début de la période sélectionnée ; récurrents = déjà inscrits un mois précédent.',
  polyvalence: 'Bénévoles ayant occupé au moins deux rôles différents sur la période.',
  inactifs: 'Bénévoles dont la dernière participation est la plus ancienne : utile pour savoir qui relancer.',
};

// ---------------------------------------------------------------------
// Calculs simples (les mêmes que l'application Google)
// ---------------------------------------------------------------------
const nombre = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const tauxPourcent = (pourvus, trous) => { const t = nombre(pourvus) + nombre(trous); return t ? Math.round((nombre(pourvus) * 100) / t) : 0; };
const tauxRemplissage = (c) => tauxPourcent(c.creneauxPourvus, c.creneauxVides);
const moyenneParMaraude = (c) => (nombre(c.totalMaraudes) ? (nombre(c.creneauxPourvus) / c.totalMaraudes).toFixed(1).replace('.', ',') : '0');
const tauxJoursCouverts = (q) => (nombre(q.joursPlanifies) ? Math.round((nombre(q.joursCouverts) * 100) / q.joursPlanifies) : 0);
const topTexte = (o) => (o && o.noms && o.noms.length ? `${o.noms.join(', ')} (${o.n})` : '—');
const libellesAvecParts = (libelles, valeurs) => {
  const total = valeurs.reduce((a, b) => a + nombre(b), 0) || 1;
  return libelles.map((l, i) => `${l} · ${nombre(valeurs[i])} (${Math.round((nombre(valeurs[i]) * 100) / total)} %)`);
};
const dateFr = (iso) => String(iso || '').split('-').reverse().join('/');

/** Résultat normalisé : chaque liste ou objet attendu existe (un moteur plus ancien peut en omettre). */
function normaliser(s) {
  const r = { ...s };
  r.cles = { totalMaraudes: 0, nbMaraudeurs: 0, creneauxPourvus: 0, creneauxVides: 0, ...(s.cles || {}) };
  for (const cle of ['maraudesParMois', 'parJourSemaine', 'topParMoisRole', 'topJourRole', 'trousParMois', 'vitesseRemplissage']) {
    r[cle] = Array.isArray(s[cle]) ? s[cle] : [];
  }
  r.repartitionRoles = { chef: 0, pilote: 0, equipier: 0, ...(s.repartitionRoles || {}) };
  const vide = { pourvus: 0, vides: 0 };
  r.remplissage = { chef: { ...vide, ...(s.remplissage?.chef || {}) }, pilote: { ...vide, ...(s.remplissage?.pilote || {}) },
    equipier: { ...vide, ...(s.remplissage?.equipier || {}) } };
  if (s.qualite) r.qualite = { parMois: [], completes: 0, partielles: 0, sansChef: 0, sansPilote: 0, joursPlanifies: 0, joursCouverts: 0, ...s.qualite };
  if (s.topParRole) r.topParRole = { chef: [], pilote: [], equipier: [], ...s.topParRole };
  return r;
}

function descriptionStat(s, cle) {
  if (cle === 'fidelite') return s?.fideliteBaseline === 'historique' ? DESCRIPTIONS.fidelite_historique : DESCRIPTIONS.fidelite_periode;
  return DESCRIPTIONS[cle] || '';
}

// ---------------------------------------------------------------------
// Les cartes : titre, description, contenu (graphique ou tableau), chiffres et partage
// ---------------------------------------------------------------------
/** Définition des cartes, dans l'ordre de l'application Google. `graphe(s)` : configuration Chart.js. */
function cartes(s) {
  const liste = [];
  const barresNoms = (l, couleur) => ({
    type: 'bar',
    data: { labels: l.map((o) => o.nom), datasets: [{ data: l.map((o) => nombre(o.n)), backgroundColor: couleur }] },
    options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
      scales: { x: { beginAtZero: true, grid: { color: 'rgba(128,128,128,.15)' } }, y: { grid: { display: false } } } },
  });
  const combo = (lignes, libelle) => ({
    type: 'bar',
    data: { labels: lignes.map(libelle), datasets: [
      { type: 'bar', label: 'Maraudes', data: lignes.map((o) => nombre(o.n)), backgroundColor: SERIE[3], yAxisID: 'y' },
      { type: 'bar', label: 'Maraudeurs distincts', data: lignes.map((o) => nombre(o.maraudeurs)), backgroundColor: COULEUR_ROLE.pilote, yAxisID: 'y' },
      { type: 'line', label: 'Taux de remplissage (%)', data: lignes.map((o) => nombre(o.taux)), borderColor: COULEUR_ROLE.chef,
        backgroundColor: COULEUR_ROLE.chef, tension: 0.25, pointRadius: 3, yAxisID: 'y1' }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: true, position: 'bottom' } },
      scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: 'rgba(128,128,128,.15)' } },
        y1: { position: 'right', beginAtZero: true, max: 100, grid: { drawOnChartArea: false }, title: { display: true, text: '% remplissage' } } } },
  });
  const empile = (labels, series) => ({
    type: 'bar',
    data: { labels, datasets: series.map(([label, data, couleur]) => ({ label, data, backgroundColor: couleur })) },
    options: optionsEmpilees(),
  });
  const anneau = (libelles, valeurs, couleurs) => ({
    type: 'doughnut',
    data: { labels: libellesAvecParts(libelles, valeurs), datasets: [{ data: valeurs.map(nombre), backgroundColor: couleurs }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
  });
  const t = s.topParRole;
  if (t) {
    liste.push({ cle: 'topchefs', titre: 'Top chefs', graphe: () => barresNoms(t.chef, COULEUR_ROLE.chef),
      tableau: [['Nom', 'Maraudes'], t.chef.map((o) => [o.nom, o.n])] });
    liste.push({ cle: 'topchauffeurs', titre: 'Top chauffeurs', graphe: () => barresNoms(t.pilote, COULEUR_ROLE.pilote),
      tableau: [['Nom', 'Maraudes'], t.pilote.map((o) => [o.nom, o.n])] });
    liste.push({ cle: 'topequipiers', titre: 'Top équipiers', graphe: () => barresNoms(t.equipier, COULEUR_ROLE.equipier),
      tableau: [['Nom', 'Maraudes'], t.equipier.map((o) => [o.nom, o.n])] });
  }
  liste.push({ cle: 'evolution', titre: 'Évolution mensuelle des maraudes', large: true, graphe: () => combo(s.maraudesParMois, (o) => o.mois),
    tableau: [['Mois', 'Maraudes', 'Maraudeurs distincts', 'Remplissage'], s.maraudesParMois.map((o) => [o.mois, o.n, o.maraudeurs ?? '', `${nombre(o.taux)} %`])] });
  liste.push({ cle: 'topmois', titre: 'Maraudeurs les plus fréquents par mois', large: true,
    tableau: [['Mois', 'Chef', 'Chauffeur', 'Équipier'], s.topParMoisRole.map((r) => [r.mois, topTexte(r.chef), topTexte(r.pilote), topTexte(r.equipier)])] });
  liste.push({ cle: 'parjour', titre: 'Maraudes par jour de la semaine', graphe: () => combo(s.parJourSemaine, (o) => o.jour),
    tableau: [['Jour', 'Maraudes', 'Maraudeurs distincts', 'Remplissage'], s.parJourSemaine.map((o) => [o.jour, o.n, o.maraudeurs ?? '', `${nombre(o.taux)} %`])] });
  const r = s.repartitionRoles;
  const totalRoles = nombre(r.chef) + nombre(r.pilote) + nombre(r.equipier);
  liste.push({ cle: 'repartition', titre: 'Répartition des rôles',
    graphe: () => anneau(['Chef', 'Chauffeur', 'Équipier'], [r.chef, r.pilote, r.equipier], [COULEUR_ROLE.chef, COULEUR_ROLE.pilote, COULEUR_ROLE.equipier]),
    tableau: [['Rôle', 'Créneaux pourvus', 'Part'], ['chef', 'pilote', 'equipier'].map((k) => [LIBELLES_ROLES[k], r[k], `${tauxPourcent(r[k], totalRoles - nombre(r[k]))} %`])] });
  liste.push({ cle: 'topjour', titre: 'Qui maraude le plus, par jour et par rôle', large: true,
    tableau: [['Jour', 'Chef', 'Chauffeur', 'Équipier'], s.topJourRole.map((x) => [x.jour, topTexte(x.chef), topTexte(x.pilote), topTexte(x.equipier)])] });
  if (s.heatmapMoisJour?.mois?.length) liste.push({ cle: 'heatmap', titre: 'Remplissage mois × jour de la semaine', large: true, chaleur: s.heatmapMoisJour });
  const rp = s.remplissage;
  liste.push({ cle: 'remplissage', titre: 'Taux de remplissage des postes',
    graphe: () => empile(['Chef', 'Chauffeur', 'Équipier'], [
      ['Pourvus', [rp.chef.pourvus, rp.pilote.pourvus, rp.equipier.pourvus].map(nombre), COULEUR_ROLE.pilote],
      ['Vides', [rp.chef.vides, rp.pilote.vides, rp.equipier.vides].map(nombre), GRIS_VIDE]]),
    tableau: [['Rôle', 'Pourvus', 'Vides', 'Pourvus (%)'], ['chef', 'pilote', 'equipier'].map((k) => [LIBELLES_ROLES[k], rp[k].pourvus, rp[k].vides, `${tauxPourcent(rp[k].pourvus, rp[k].vides)} %`])] });
  if (s.churn) {
    const c = s.churn;
    const valeurs = [c.ajouts, c.remplacements, c.suppressions, c.annulations, c.preinscriptions];
    const noms = ['Ajouts', 'Remplacements', 'Suppressions', 'Annulations', 'Préinscriptions'];
    liste.push({ cle: 'churn', titre: 'Mouvements (journal)', graphe: () => anneau(noms, valeurs, SERIE),
      tableau: [['Type', 'Nombre'], noms.map((n, i) => [n, nombre(valeurs[i])])] });
  }
  liste.push({ cle: 'couverture', titre: 'Couverture par mois', large: true,
    graphe: () => empile(s.trousParMois.map((o) => o.mois), [['Pourvus', s.trousParMois.map((o) => nombre(o.pourvus)), COULEUR_ROLE.pilote],
      ['Trous', s.trousParMois.map((o) => nombre(o.trous)), GRIS_VIDE]]),
    tableau: [['Mois', 'Pourvus', 'Trous'], s.trousParMois.map((o) => [o.mois, o.pourvus, o.trous])] });
  if (s.qualite) {
    const q = s.qualite;
    liste.push({ cle: 'qualite', titre: 'Maraudes complètes vs partielles', large: true,
      note: `${q.sansChef} maraude${q.sansChef > 1 ? 's' : ''} sans chef · ${q.sansPilote} sans chauffeur sur la période`,
      graphe: () => empile(q.parMois.map((o) => o.mois), [['Complètes (5/5)', q.parMois.map((o) => nombre(o.completes)), COULEUR_ROLE.pilote],
        ['Partielles (1-4)', q.parMois.map((o) => nombre(o.partielles)), GRIS_VIDE]]),
      tableau: [['Mois', 'Complètes (5/5)', 'Partielles (1-4)'], [...q.parMois.map((o) => [o.mois, o.completes, o.partielles]),
        ['Toute la période', q.completes, q.partielles]]] });
  }
  liste.push({ cle: 'tauxmois', titre: 'Taux de remplissage par mois', large: true,
    graphe: () => {
      const options = optionsEmpilees({ empile: false, legende: false });
      options.scales.y.max = 100;
      options.scales.y.title = { display: true, text: '% de créneaux pourvus' };
      return { type: 'line', options, data: { labels: s.trousParMois.map((o) => o.mois), datasets: [{ data: s.trousParMois.map((o) => tauxPourcent(o.pourvus, o.trous)),
        borderColor: SERIE[3], backgroundColor: 'rgba(85,102,170,.12)', fill: true, tension: 0.25, pointRadius: 3 }] } };
    },
    tableau: [['Mois', 'Taux'], s.trousParMois.map((o) => [o.mois, `${tauxPourcent(o.pourvus, o.trous)} %`])] });
  liste.push({ cle: 'vitesse', titre: 'Jours qui se remplissent le plus vite', large: true,
    vide: 'Pas assez de données dans le journal pour calculer cette statistique.',
    tableau: [['#', 'Jour', 'Rang moyen', 'Échantillon'], s.vitesseRemplissage.map((v, i) => [i + 1, v.jour, String(v.rangMoyen).replace('.', ','), v.echantillon])] });
  if (s.remplissageCumule) {
    liste.push({ cle: 'cumul', titre: 'Dynamique de remplissage d\'un mois', large: true, haut: true,
      graphe: () => ({ type: 'line', data: { datasets: s.remplissageCumule.map((m, i) => ({ label: m.mois,
        data: (m.points || []).map((p) => ({ x: p.j, y: p.c })), borderColor: SERIE[i % SERIE.length], backgroundColor: SERIE[i % SERIE.length],
        tension: 0.2, pointRadius: 0, borderWidth: 2 })) },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } },
        scales: { x: { type: 'linear', title: { display: true, text: 'Jours depuis la 1re inscription du mois' }, grid: { display: false } },
          y: { beginAtZero: true, title: { display: true, text: 'Inscriptions cumulées' } } } } }),
      tableau: [['Mois', 'Inscriptions', 'En … jours'], s.remplissageCumule.map((m) => {
        const dernier = (m.points || []).at(-1);
        return [m.mois, dernier ? dernier.c : 0, dernier ? dernier.j : 0];
      })] });
  }
  if (s.fideliteParMois) {
    liste.push({ cle: 'fidelite', titre: 'Nouveaux vs récurrents par mois',
      graphe: () => empile(s.fideliteParMois.map((o) => o.mois), [['Récurrents', s.fideliteParMois.map((o) => nombre(o.recurrents)), COULEUR_ROLE.pilote],
        ['Nouveaux', s.fideliteParMois.map((o) => nombre(o.nouveaux)), COULEUR_ROLE.chef]]),
      tableau: [['Mois', 'Nouveaux', 'Récurrents'], s.fideliteParMois.map((o) => [o.mois, o.nouveaux, o.recurrents])] });
  }
  if (s.polyvalence) {
    liste.push({ cle: 'polyvalence', titre: 'Polyvalence', vide: 'Aucun maraudeur multi-rôles sur la période.',
      tableau: [['Maraudeur', 'Rôles', 'Total'], s.polyvalence.map((p) => [p.nom, (p.roles || []).map((x) => LIBELLES_ROLES[x] || x).join(', '), p.total])] });
  }
  if (s.inactifs) {
    liste.push({ cle: 'inactifs', titre: 'Maraudeurs les plus anciens',
      tableau: [['Maraudeur', 'Dernière maraude', 'Total'], s.inactifs.map((p) => [p.nom, p.derniereDate, p.nbTotal])] });
  }
  return liste;
}

function optionsEmpilees({ empile = true, legende = true } = {}) {
  const options = {
    responsive: true, maintainAspectRatio: false,
    plugins: { legend: { display: legende, position: 'bottom' } },
    scales: { x: { stacked: empile, grid: { display: false } }, y: { stacked: empile, beginAtZero: true, grid: { color: 'rgba(128,128,128,.15)' } } },
  };
  if (empile) {
    // « Pourvus : 120 (86 %) » au toucher (part du segment dans sa colonne)
    options.plugins.tooltip = { callbacks: { label: (ctx) => {
      const total = ctx.chart.data.datasets.reduce((t, ds) => t + nombre(ds.data[ctx.dataIndex]), 0);
      const v = ctx.parsed.y ?? ctx.parsed.x;
      return `${ctx.dataset.label} : ${v}${total ? ` (${Math.round((v * 100) / total)} %)` : ''}`;
    } } };
  }
  return options;
}

/** Texte prêt à coller dans WhatsApp d'une statistique (titre en gras, période en italique). */
function texteStat(s, cle, periode) {
  const lignes = [];
  let titre = '';
  const top = (l) => (l || []).forEach((o, i) => lignes.push(`${i + 1}. ${o.nom} — ${o.n}`));
  const parMois = (o) => (o.maraudeurs == null ? String(o.n) : `${o.n} maraudes · ${o.maraudeurs} maraudeurs · ${nombre(o.taux)}% de remplissage`);
  switch (cle) {
    case 'resume':
      titre = '📊 Maraudes — résumé';
      lignes.push(`• Maraudes (jours) : ${s.cles.totalMaraudes}`, `• Créneaux pourvus : ${s.cles.creneauxPourvus}`,
        `• Maraudeurs distincts : ${s.cles.nbMaraudeurs}`, `• Créneaux vides : ${s.cles.creneauxVides}`,
        `• Taux de remplissage : ${tauxRemplissage(s.cles)}%`);
      break;
    case 'topchefs': titre = '🏆 Top chefs'; top(s.topParRole?.chef); break;
    case 'topchauffeurs': titre = '🏆 Top chauffeurs'; top(s.topParRole?.pilote); break;
    case 'topequipiers': titre = '🏆 Top équipiers'; top(s.topParRole?.equipier); break;
    case 'evolution': titre = '📈 Évolution mensuelle des maraudes'; s.maraudesParMois.forEach((o) => lignes.push(`• ${o.mois} : ${parMois(o)}`)); break;
    case 'topmois':
      titre = '🗓️ Les plus fréquents par mois';
      s.topParMoisRole.forEach((x) => lignes.push(`• ${x.mois} — chef : ${topTexte(x.chef)} · chauffeur : ${topTexte(x.pilote)} · équipier : ${topTexte(x.equipier)}`));
      break;
    case 'parjour': titre = '📅 Maraudes par jour de la semaine'; s.parJourSemaine.forEach((o) => lignes.push(`• ${o.jour} : ${parMois(o)}`)); break;
    case 'repartition': {
      titre = '🥧 Répartition des rôles';
      const r = s.repartitionRoles; const tot = (nombre(r.chef) + nombre(r.pilote) + nombre(r.equipier)) || 1;
      for (const k of ['chef', 'pilote', 'equipier']) lignes.push(`• ${LIBELLES_ROLES[k]} : ${nombre(r[k])} (${Math.round((nombre(r[k]) * 100) / tot)}%)`);
      break;
    }
    case 'topjour':
      titre = '📅 Qui maraude le plus, par jour';
      s.topJourRole.forEach((x) => lignes.push(`• ${x.jour} — chef : ${topTexte(x.chef)} · chauffeur : ${topTexte(x.pilote)} · équipier : ${topTexte(x.equipier)}`));
      break;
    case 'heatmap': {
      titre = '🔥 Remplissage mois × jour';
      const h = s.heatmapMoisJour || { mois: [], jours: [], matrice: [] };
      h.mois.forEach((m, i) => lignes.push(`• ${m} : ${h.jours.map((j, k) => `${j.slice(0, 3)} ${h.matrice[i]?.[k] == null ? '—' : `${h.matrice[i][k]}%`}`).join(' · ')}`));
      break;
    }
    case 'remplissage':
      titre = '📊 Taux de remplissage des postes';
      for (const k of ['chef', 'pilote', 'equipier']) {
        const x = s.remplissage[k];
        lignes.push(`• ${LIBELLES_ROLES[k]} : ${x.pourvus} pourvus / ${x.vides} vides (${tauxPourcent(x.pourvus, x.vides)}%)`);
      }
      break;
    case 'churn':
      titre = '🔁 Mouvements (journal)';
      lignes.push(`• Ajouts : ${nombre(s.churn?.ajouts)}`, `• Remplacements : ${nombre(s.churn?.remplacements)}`, `• Suppressions : ${nombre(s.churn?.suppressions)}`,
        `• Annulations : ${nombre(s.churn?.annulations)}`, `• Préinscriptions : ${nombre(s.churn?.preinscriptions)}`);
      break;
    case 'couverture':
      titre = '🧩 Couverture par mois';
      s.trousParMois.forEach((o) => lignes.push(`• ${o.mois} : ${o.pourvus} pourvus, ${o.trous} trous (${tauxPourcent(o.pourvus, o.trous)}% pourvus)`));
      break;
    case 'qualite': {
      titre = '✅ Maraudes complètes vs partielles';
      const q = s.qualite || { parMois: [] };
      q.parMois.forEach((o) => lignes.push(`• ${o.mois} : ${o.completes} complètes, ${o.partielles} partielles (${tauxPourcent(o.completes, o.partielles)}% complètes)`));
      lignes.push(`• Sans chef : ${nombre(q.sansChef)} · sans chauffeur : ${nombre(q.sansPilote)}`,
        `• Jours couverts : ${nombre(q.joursCouverts)}/${nombre(q.joursPlanifies)} (${tauxJoursCouverts(q)}%)`);
      break;
    }
    case 'tauxmois': titre = '📈 Taux de remplissage par mois'; s.trousParMois.forEach((o) => lignes.push(`• ${o.mois} : ${tauxPourcent(o.pourvus, o.trous)}%`)); break;
    case 'vitesse':
      titre = '⚡ Jours qui se remplissent le plus vite';
      s.vitesseRemplissage.forEach((v, i) => lignes.push(`${i + 1}. ${v.jour} — rang moyen ${v.rangMoyen} (n=${v.echantillon})`));
      break;
    case 'cumul':
      titre = '📈 Dynamique de remplissage';
      (s.remplissageCumule || []).forEach((m) => { const d = (m.points || []).at(-1); if (d) lignes.push(`• ${m.mois} : ${d.c} inscriptions en ${d.j} jours`); });
      break;
    case 'fidelite':
      titre = '🤝 Nouveaux vs récurrents';
      (s.fideliteParMois || []).forEach((o) => lignes.push(`• ${o.mois} : ${o.nouveaux} nouveaux, ${o.recurrents} récurrents (${tauxPourcent(o.nouveaux, o.recurrents)}% de nouveaux)`));
      break;
    case 'polyvalence':
      titre = '🎭 Polyvalence';
      (s.polyvalence || []).forEach((p) => lignes.push(`• ${p.nom} : ${(p.roles || []).map((x) => LIBELLES_ROLES[x] || x).join(', ')} (${p.total})`));
      break;
    case 'inactifs':
      titre = '🕰️ Maraudeurs les plus anciens';
      (s.inactifs || []).forEach((p) => lignes.push(`• ${p.nom} — dernière maraude ${p.derniereDate} (${p.nbTotal} au total)`));
      break;
    default: return null;
  }
  if (!lignes.length) lignes.push('Aucune donnée.');
  return { titre, texte: `*${titre}*\n_${periode}_\n${lignes.join('\n')}` };
}

// ---------------------------------------------------------------------
// Affichage
// ---------------------------------------------------------------------
let graphes = []; // graphiques affichés (détruits au calcul suivant)
export function detruireGraphes() { for (const g of graphes) { try { g.destroy(); } catch { /* déjà détruit */ } } graphes = []; }

const tableau = ([titres, lignes], classe = '') => el('div', { class: 'tableau-defilant' }, el('table', { class: `tableau-planning ${classe}` },
  el('thead', {}, el('tr', {}, titres.map((t) => el('th', { scope: 'col', text: t })))),
  el('tbody', {}, lignes.map((cellules) => el('tr', {}, cellules.map((c) => el('td', { text: c == null ? '' : String(c) })))))));

function grilleChaleur(h) {
  return el('div', { class: 'tableau-defilant' }, el('table', { class: 'tableau-planning chaleur' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: 'Mois' }), h.jours.map((j) => el('th', { scope: 'col', class: 'centre', title: j, text: j.slice(0, 3) })))),
    el('tbody', {}, h.mois.map((m, i) => el('tr', {}, el('td', { text: m }), h.jours.map((j, k) => {
      const v = h.matrice[i]?.[k];
      if (v == null) return el('td', { class: 'case-vide', 'aria-label': `${j} : aucune maraude prévue` });
      const cellule = el('td', { class: 'centre' }, el('span', { class: 'case-chaleur', text: String(v) }), ' %');
      cellule.style.setProperty('--niveau', String(nombre(v) / 100));
      if (v > 55) cellule.classList.add('foncee');
      return cellule;
    }))))));
}

/**
 * Remplit `zone` avec les statistiques `s` (résultat de statsFinaliser) de la période `debut`…`fin`.
 * `copier(texte)` : copie dans le presse-papier (repli du partage quand le téléphone ne sait pas partager).
 */
export async function afficherStatistiques(zone, brut, { debut, fin, copier }) {
  detruireGraphes();
  const s = normaliser(brut || {});
  const periode = `du ${dateFr(debut)} au ${dateFr(fin)}`;
  vider(zone);
  if (!s.cles.totalMaraudes && !s.cles.creneauxVides) { zone.append(el('p', { class: 'doux', text: 'Aucune donnée sur cette période.' })); return; }
  let Chart = null;
  try { Chart = await chargerChart(); } catch (e) { toast(`Graphiques indisponibles (${e.message}) : chiffres seulement.`, 'erreur'); }
  const definitions = cartes(s);
  const partager = (cle, canvas) => partagerStat(s, cle, canvas, periode, copier);

  const c = s.cles;
  const kpi = (valeur, libelle, desc) => el('div', { class: 'chiffre-stat' }, el('strong', { text: String(valeur) }), el('span', { text: libelle }),
    desc ? el('small', { class: 'doux', text: desc }) : null);
  zone.append(
    el('div', { class: 'rangee-boutons outils-stats' },
      el('button', { type: 'button', class: 'secondaire exporter-csv', text: '⬇ Exporter (CSV)', onclick: () => exporterCsv(s, debut, fin, periode) }),
      el('button', { type: 'button', class: 'secondaire exporter-pdf', text: '⬇ Rapport complet (PDF)', onclick: (ev) => exporterPdf(s, debut, fin, periode, definitions, ev.currentTarget) }),
      el('button', { type: 'button', class: 'secondaire partager-resume', text: '📤 Partager le résumé', onclick: () => partager('resume', null) })),
    el('p', { class: 'doux periode-stats', text: `Période ${periode} · ${s.topParRole ? 'statistiques complètes' : 'statistiques essentielles'}` }),
    el('div', { class: 'chiffres-stats' },
      kpi(c.totalMaraudes, 'Maraudes (jours)', DESCRIPTIONS.kpi_maraudes),
      kpi(c.creneauxPourvus, 'Créneaux pourvus', DESCRIPTIONS.kpi_creneaux),
      kpi(c.nbMaraudeurs, 'Maraudeurs distincts', DESCRIPTIONS.kpi_maraudeurs),
      kpi(c.creneauxVides, 'Créneaux vides', DESCRIPTIONS.kpi_vides),
      kpi(`${tauxRemplissage(c)} %`, 'Taux de remplissage', DESCRIPTIONS.kpi_taux),
      s.qualite ? kpi(moyenneParMaraude(c), 'Inscrits / maraude', DESCRIPTIONS.kpi_moyenne) : null,
      s.qualite ? kpi(`${tauxJoursCouverts(s.qualite)} %`, 'Jours couverts', DESCRIPTIONS.kpi_couverts) : null));

  const grille = el('div', { class: 'grille-stats' });
  zone.append(grille);
  const aDessiner = [];
  for (const d of definitions) {
    const outils = el('div', { class: 'outils-carte-stat' });
    let canvas = null;
    let contenu;
    const sansDonnees = d.tableau && !d.tableau[1].length; // graphique vide : la phrase dit pourquoi
    if (d.graphe && Chart && !sansDonnees) {
      canvas = el('canvas', { role: 'img', 'aria-label': `${d.titre} (graphique ; les chiffres sont juste en dessous)` });
      contenu = [el('div', { class: `boite-graphe${d.haut ? ' haute' : ''}` }, canvas),
        d.tableau ? el('details', { class: 'chiffres-graphe' }, el('summary', { text: 'Voir les chiffres' }), tableau(d.tableau)) : null];
      aDessiner.push([canvas, d]);
    } else if (d.chaleur) {
      contenu = [grilleChaleur(d.chaleur)];
    } else {
      contenu = [d.tableau[1].length ? tableau(d.tableau) : el('p', { class: 'doux', text: d.vide || 'Aucune donnée.' })];
    }
    outils.append(el('button', { type: 'button', class: 'icone partager-stat', title: 'Partager (WhatsApp…)', 'aria-label': `Partager : ${d.titre}`,
      text: '📤', onclick: () => partager(d.cle, d.chaleur ? 'chaleur' : canvas) }));
    if (canvas || d.chaleur) {
      outils.prepend(el('button', { type: 'button', class: 'icone copier-stat', title: 'Copier l\'image', 'aria-label': `Copier le graphique en image : ${d.titre}`,
        text: '📋', onclick: () => copierStat(s, d, canvas, periode) }));
      outils.append(el('button', { type: 'button', class: 'icone image-stat', title: 'Télécharger le graphique (image PNG)',
        'aria-label': `Télécharger le graphique en image : ${d.titre}`, text: '⬇', onclick: () => telechargerPng(s, d, canvas, periode) }));
    }
    const desc = descriptionStat(s, d.cle);
    grille.append(el('section', { class: `carte-stat${d.large ? ' large' : ''}`, dataset: { cle: d.cle } },
      el('div', { class: 'entete-carte-stat' }, el('h3', { text: d.titre }), outils),
      desc ? el('p', { class: 'doux description-stat', text: desc }) : null,
      ...contenu,
      d.note ? el('p', { class: 'doux note-stat', text: d.note }) : null));
  }
  if (Chart) {
    const style = getComputedStyle(document.documentElement);
    Chart.defaults.color = style.getPropertyValue('--texte').trim() || '#1a1a1a';
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.font.size = 12;
    for (const [canvas, d] of aDessiner) {
      const g = new Chart(canvas, d.graphe());
      canvas._graphe = g;
      graphes.push(g);
    }
  }
}

// ---------------------------------------------------------------------
// Images (PNG, partage, PDF) : graphique redessiné hors écran, sur fond blanc, valeurs inscrites
// ---------------------------------------------------------------------
/** Inscrit les valeurs sur le graphique exporté (sur une image figée, pas d'infobulle au toucher). */
const VALEURS_EXPORT = {
  id: 'valeursExport',
  afterDatasetsDraw(chart) {
    const ctx = chart.ctx;
    const horizontal = chart.options.indexAxis === 'y';
    const empile = !!(chart.options.scales?.y?.stacked || chart.options.scales?.x?.stacked);
    const totaux = [];
    if (empile) {
      chart.data.datasets.forEach((ds, di) => {
        const meta = chart.getDatasetMeta(di);
        if (meta.hidden || meta.type === 'line') return;
        ds.data.forEach((v, i) => { if (typeof v === 'number') totaux[i] = (totaux[i] || 0) + v; });
      });
    }
    chart.data.datasets.forEach((ds, di) => {
      const meta = chart.getDatasetMeta(di);
      if (meta.hidden) return;
      const type = meta.type || ds.type || chart.config.type;
      const nb = meta.data.length;
      meta.data.forEach((elt, i) => {
        let v = ds.data[i];
        if (v && typeof v === 'object') v = v.y;
        if (v == null || v === 0) return;
        if (type === 'line' && nb > 12 && i !== nb - 1) return; // courbes denses : la dernière valeur seulement
        ctx.save();
        ctx.font = 'bold 11px sans-serif';
        if (type === 'doughnut') {
          if ((elt.circumference || 0) < 0.35) { ctx.restore(); return; }
          const total = ds.data.reduce((t, x) => t + nombre(x), 0);
          const pos = elt.tooltipPosition();
          ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 3;
          ctx.fillText(total ? `${v} (${Math.round((v * 100) / total)}%)` : String(v), pos.x, pos.y);
        } else if (type === 'bar' && horizontal) {
          const dedans = elt.x > chart.chartArea.right - 28;
          ctx.fillStyle = dedans ? '#fff' : ENCRE_EXPORT; ctx.textAlign = dedans ? 'right' : 'left'; ctx.textBaseline = 'middle';
          ctx.fillText(String(v), elt.x + (dedans ? -5 : 5), elt.y);
        } else if (type === 'bar' && empile) {
          if (Math.abs(elt.base - elt.y) < 13) { ctx.restore(); return; }
          let texte = totaux[i] ? `${v} (${Math.round((v * 100) / totaux[i])}%)` : String(v);
          if (ctx.measureText(texte).width > (elt.width || 0) - 4) texte = String(v);
          if (ctx.measureText(texte).width > (elt.width || 0) - 4) { ctx.restore(); return; }
          ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 2;
          ctx.fillText(texte, elt.x, (elt.y + elt.base) / 2);
        } else {
          const texte = `${v}${ds.yAxisID === 'y1' ? '%' : ''}`;
          if (type === 'bar' && ctx.measureText(texte).width > (elt.width || 1000) + 6) { ctx.restore(); return; }
          const dessous = elt.y < chart.chartArea.top + 14;
          ctx.fillStyle = ENCRE_EXPORT; ctx.textAlign = 'center'; ctx.textBaseline = dessous ? 'top' : 'bottom';
          ctx.fillText(texte, elt.x, elt.y + (dessous ? 4 : -4));
        }
        ctx.restore();
      });
    });
  },
};

/** Graphique redessiné hors écran pour un export : { canvas, detruire }. */
function rendreGraphe(d, canvasAffiche, s) {
  if (d.chaleur) return { canvas: dessinerChaleur(d.chaleur), detruire: () => {} };
  const Chart = window.Chart;
  if (!Chart || !d.graphe) return null;
  const config = d.graphe(s);
  const options = config.options || {};
  options.responsive = false; options.animation = false; options.devicePixelRatio = 2;
  options.plugins = options.plugins || {};
  options.plugins.legend = options.plugins.legend || {};
  if (config.type === 'doughnut' || (config.data.datasets.length && config.data.datasets.every((x) => x.label))) {
    options.plugins.legend.display = true; options.plugins.legend.position = options.plugins.legend.position || 'bottom';
  }
  const rect = canvasAffiche?.getBoundingClientRect();
  const hors = document.createElement('canvas');
  hors.width = Math.round(Math.max(rect?.width || 0, 560));
  hors.height = Math.round(Math.max(rect?.height || 0, 280) + (options.plugins.legend.display ? 34 : 0));
  const couleur = Chart.defaults.color;
  Chart.defaults.color = ENCRE_EXPORT; // image sur fond blanc, même en mode nuit
  try {
    const g = new Chart(hors.getContext('2d'), { type: config.type, data: config.data, options, plugins: [VALEURS_EXPORT] });
    g.update('none');
    return { canvas: hors, detruire: () => { try { g.destroy(); } catch { /* ignore */ } } };
  } finally { Chart.defaults.color = couleur; }
}

/** Grille « mois × jour » dessinée en image (à l'écran c'est un tableau). */
function dessinerChaleur(h) {
  const k = 2;
  const c = document.createElement('canvas');
  const mesure = c.getContext('2d');
  mesure.font = `${12 * k}px sans-serif`;
  const largeurMois = Math.ceil(Math.max(0, ...h.mois.map((m) => mesure.measureText(m).width))) + 16 * k;
  const lCase = 46 * k; const hCase = 26 * k; const hEntete = 22 * k; const marge = 6 * k; const e = k;
  c.width = largeurMois + h.jours.length * lCase + marge;
  c.height = hEntete + h.mois.length * hCase + marge;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = DOUX_EXPORT; ctx.font = `${11 * k}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  h.jours.forEach((j, n) => ctx.fillText(j.slice(0, 3), largeurMois + n * lCase + lCase / 2, hEntete / 2));
  h.mois.forEach((m, i) => {
    const y = hEntete + i * hCase;
    ctx.fillStyle = ENCRE_EXPORT; ctx.font = `${12 * k}px sans-serif`; ctx.textAlign = 'left';
    ctx.fillText(m, marge, y + hCase / 2);
    h.jours.forEach((_, n) => {
      const v = h.matrice[i]?.[n];
      const x = largeurMois + n * lCase;
      if (v == null) {
        ctx.strokeStyle = GRIS_VIDE; ctx.lineWidth = 1;
        ctx.strokeRect(x + e + 0.5, y + e + 0.5, lCase - 2 * e - 1, hCase - 2 * e - 1);
        return;
      }
      const a = nombre(v) / 100;
      ctx.fillStyle = `rgba(194,59,34,${(0.12 + a * 0.78).toFixed(2)})`;
      ctx.fillRect(x + e, y + e, lCase - 2 * e, hCase - 2 * e);
      ctx.fillStyle = a > 0.55 ? '#fff' : ENCRE_EXPORT; ctx.font = `bold ${11 * k}px sans-serif`; ctx.textAlign = 'center';
      ctx.fillText(`${v}%`, x + lCase / 2, y + hCase / 2);
    });
  });
  return c;
}

/** Lignes d'un texte qui tiennent dans `largeur` (2 au plus, la dernière coupée par « … »). */
function couperTexte(ctx, texte, largeur, maxLignes) {
  const mots = String(texte).split(/\s+/);
  const lignes = [];
  let ligne = '';
  for (const mot of mots) {
    const essai = ligne ? `${ligne} ${mot}` : mot;
    if (ctx.measureText(essai).width <= largeur) { ligne = essai; continue; }
    if (ligne) lignes.push(ligne);
    ligne = mot;
    if (lignes.length === maxLignes) break;
  }
  if (lignes.length < maxLignes && ligne) lignes.push(ligne);
  if (lignes.length > maxLignes) lignes.length = maxLignes;
  const reste = lignes.join(' ').length < String(texte).length;
  if (reste && lignes.length) {
    let derniere = lignes[lignes.length - 1];
    while (derniere.length > 3 && ctx.measureText(`${derniere}…`).width > largeur) derniere = derniere.slice(0, -1);
    lignes[lignes.length - 1] = `${derniere.trimEnd()}…`;
  }
  return lignes;
}

/** Image finale : titre, description (2 lignes), graphique, période en bas à droite, fond blanc. */
function composer(source, titre, description, periode) {
  const k = 2;
  const mesure = document.createElement('canvas').getContext('2d');
  mesure.font = `${9.5 * k}px sans-serif`;
  const largeur = source.width - 24 * k;
  const lignes = description ? couperTexte(mesure, description, largeur, 2) : [];
  const hDesc = lignes.length ? (lignes.length * 13 + 4) * k : 0;
  const bandeau = (titre ? 40 * k : 0) + hDesc;
  const bas = periode ? 22 * k : 0;
  const c = document.createElement('canvas');
  c.width = source.width; c.height = source.height + bandeau + bas;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (titre) {
    ctx.fillStyle = ENCRE_EXPORT; ctx.font = `bold ${15 * k}px sans-serif`;
    let t = titre;
    while (t.length > 4 && ctx.measureText(t).width > largeur) t = `${t.slice(0, -2).trimEnd()}…`;
    ctx.fillText(t, c.width / 2, 22 * k);
  }
  ctx.fillStyle = DOUX_EXPORT; ctx.font = `${9.5 * k}px sans-serif`;
  lignes.forEach((l, i) => ctx.fillText(l, c.width / 2, (titre ? 40 * k : 4 * k) + (7 + i * 13) * k));
  ctx.drawImage(source, 0, bandeau);
  if (periode) {
    ctx.font = `${9 * k}px sans-serif`; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(periode, c.width - 8 * k, c.height - 8 * k);
  }
  return c;
}

function telecharger(blob, nom) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: nom, hidden: true });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const enBlob = (canvas) => new Promise((ok) => canvas.toBlob((b) => ok(b), 'image/png'));

async function imageStat(s, d, canvas, periode) {
  const rendu = rendreGraphe(d, canvas, s);
  if (!rendu) return null;
  const info = texteStat(s, d.cle, periode);
  const image = composer(rendu.canvas, info?.titre || d.titre, descriptionStat(s, d.cle), periode);
  rendu.detruire();
  return enBlob(image);
}

async function telechargerPng(s, d, canvas, periode) {
  const blob = await imageStat(s, d, canvas, periode);
  if (!blob) { toast('Image impossible : graphique indisponible.', 'erreur'); return; }
  telecharger(blob, `stat_maraudes_${d.cle}.png`);
  toast('✓ Image téléchargée', 'ok');
}

/** Copie l'image du graphique, à coller dans WhatsApp ; refusé par le navigateur : elle est enregistrée. */
async function copierStat(s, d, canvas, periode) {
  const image = imageStat(s, d, canvas, periode).then((b) => { if (!b) throw new Error('graphique indisponible'); return b; });
  if (await copierPng(image)) { toast('Image copiée : collez-la dans WhatsApp.', 'ok'); return; }
  try {
    telecharger(await image, `stat_maraudes_${d.cle}.png`);
    toast('Copie impossible ici : l\'image est enregistrée dans vos téléchargements.', 'ok');
  } catch { toast('Image impossible : graphique indisponible.', 'erreur'); }
}

/** Feuille de partage du téléphone (WhatsApp…), image jointe si possible ; sinon copie du texte. */
async function partagerStat(s, cle, canvas, periode, copier) {
  const info = texteStat(s, cle, periode);
  if (!info) return;
  if (!navigator.share) { copier(info.texte); return; }
  const donnees = { title: info.titre, text: info.texte };
  if (canvas && navigator.canShare && typeof File === 'function') {
    const d = cartes(s).find((x) => x.cle === cle);
    const blob = d ? await imageStat(s, d, canvas === 'chaleur' ? null : canvas, periode) : null;
    if (blob) {
      try {
        const fichier = new File([blob], 'statistique-maraudes.png', { type: 'image/png' });
        if (navigator.canShare({ files: [fichier] })) donnees.files = [fichier];
      } catch { /* partage du texte seul */ }
    }
  }
  navigator.share(donnees).catch(() => {});
}

// ---------------------------------------------------------------------
// Tableur CSV (point-virgule, pour Excel en français)
// ---------------------------------------------------------------------
function exporterCsv(s, debut, fin, periode) {
  // une cellule qui commence par = + - @ serait exécutée par le tableur : apostrophe devant
  const q = (v) => {
    let t = String(v == null ? '' : v);
    if (/^[=+\-@]/.test(t)) t = `'${t}`;
    return `"${t.replace(/"/g, '""')}"`;
  };
  const L = [q(`Statistiques maraudes ${periode}`), ''];
  const section = (titre, entetes, lignes) => { L.push(q(titre), entetes.map(q).join(';'), ...lignes.map((l) => l.map(q).join(';')), ''); };
  const c = s.cles;
  section('Résumé', ['Indicateur', 'Valeur'], [['Maraudes (jours)', c.totalMaraudes], ['Créneaux pourvus', c.creneauxPourvus],
    ['Maraudeurs distincts', c.nbMaraudeurs], ['Créneaux vides', c.creneauxVides], ['Taux de remplissage (%)', tauxRemplissage(c)]]);
  section('Maraudes par mois', ['Mois', 'Maraudes', 'Maraudeurs distincts', 'Taux (%)'], s.maraudesParMois.map((o) => [o.mois, o.n, o.maraudeurs ?? '', o.taux ?? '']));
  section('Maraudes par jour de la semaine', ['Jour', 'Maraudes', 'Maraudeurs distincts', 'Taux (%)'], s.parJourSemaine.map((o) => [o.jour, o.n, o.maraudeurs ?? '', o.taux ?? '']));
  section('Répartition des rôles', ['Rôle', 'Inscriptions'], ['chef', 'pilote', 'equipier'].map((k) => [LIBELLES_ROLES[k], s.repartitionRoles[k]]));
  section('Taux de remplissage des postes', ['Rôle', 'Pourvus', 'Vides'], ['chef', 'pilote', 'equipier'].map((k) => [LIBELLES_ROLES[k], s.remplissage[k].pourvus, s.remplissage[k].vides]));
  section('Couverture par mois', ['Mois', 'Pourvus', 'Trous'], s.trousParMois.map((o) => [o.mois, o.pourvus, o.trous]));
  section('Taux de remplissage par mois (%)', ['Mois', 'Taux'], s.trousParMois.map((o) => [o.mois, tauxPourcent(o.pourvus, o.trous)]));
  if (s.qualite) {
    const qu = s.qualite;
    section('Maraudes complètes vs partielles', ['Mois', 'Complètes (5/5)', 'Partielles (1-4)'], qu.parMois.map((o) => [o.mois, o.completes, o.partielles]));
    section('Qualité de couverture', ['Indicateur', 'Valeur'], [['Maraudes complètes (5/5)', qu.completes], ['Maraudes partielles (1-4)', qu.partielles],
      ['Maraudes sans chef', qu.sansChef], ['Maraudes sans chauffeur', qu.sansPilote], ['Jours planifiés', qu.joursPlanifies],
      ['Jours couverts', qu.joursCouverts], ['Inscrits par maraude (moyenne)', moyenneParMaraude(c)]]);
  }
  section('Top par mois et par rôle', ['Mois', 'Chef', 'Chauffeur', 'Équipier'], s.topParMoisRole.map((r) => [r.mois, topTexte(r.chef), topTexte(r.pilote), topTexte(r.equipier)]));
  section('Top par jour et par rôle', ['Jour', 'Chef', 'Chauffeur', 'Équipier'], s.topJourRole.map((r) => [r.jour, topTexte(r.chef), topTexte(r.pilote), topTexte(r.equipier)]));
  if (s.vitesseRemplissage.length) section('Vitesse de remplissage', ['Jour', 'Rang moyen', 'Échantillon'], s.vitesseRemplissage.map((r) => [r.jour, r.rangMoyen, r.echantillon]));
  if (s.topParRole) {
    section('Top chefs', ['Nom', 'Maraudes'], s.topParRole.chef.map((o) => [o.nom, o.n]));
    section('Top chauffeurs', ['Nom', 'Maraudes'], s.topParRole.pilote.map((o) => [o.nom, o.n]));
    section('Top équipiers', ['Nom', 'Maraudes'], s.topParRole.equipier.map((o) => [o.nom, o.n]));
  }
  if (s.heatmapMoisJour) {
    const h = s.heatmapMoisJour;
    section('Remplissage mois × jour (%)', ['Mois', ...h.jours], h.mois.map((m, i) => [m, ...(h.matrice[i] || []).map((v) => (v == null ? '' : v))]));
  }
  if (s.churn) {
    const ch = s.churn;
    section('Mouvements (journal)', ['Type', 'Nombre'], [['Ajouts', ch.ajouts], ['Remplacements', ch.remplacements], ['Suppressions', ch.suppressions],
      ['Annulations', ch.annulations], ['Préinscriptions', ch.preinscriptions]]);
  }
  if (s.fideliteParMois) section('Nouveaux vs récurrents', ['Mois', 'Nouveaux', 'Récurrents'], s.fideliteParMois.map((o) => [o.mois, o.nouveaux, o.recurrents]));
  if (s.polyvalence) section('Polyvalence', ['Nom', 'Rôles', 'Total'], s.polyvalence.map((r) => [r.nom, (r.roles || []).join(', '), r.total]));
  if (s.inactifs) section('Maraudeurs les plus anciens', ['Nom', 'Dernière maraude', 'Total'], s.inactifs.map((r) => [r.nom, r.derniereDate, r.nbTotal]));
  telecharger(new Blob([`﻿${L.join('\r\n')}`], { type: 'text/csv;charset=utf-8' }), `stats_maraudes_${debut}_${fin}.csv`);
  toast('✓ Tableur (CSV) téléchargé', 'ok');
}

// ---------------------------------------------------------------------
// Rapport PDF (A4) : page de garde avec les chiffres clés, puis chaque statistique (graphique ou tableau)
// ---------------------------------------------------------------------
const MARGE = 15; const LARGEUR = 180; const BAS = 275;
const ACCENT = [194, 59, 34]; const ENCRE = [26, 26, 26]; const DOUX = [138, 128, 112]; const BORD = [207, 199, 184]; const PAPIER = [246, 243, 237];
/** Helvetica du PDF ne connaît que l'alphabet latin : émojis et signes inconnus retirés. */
const pdfTexte = (t) => String(t == null ? '' : t).replace(/[^\u0000-ɏ–—‘’“”…€×]/gu, '').replace(/\s{2,}/g, ' ').trim();

async function exporterPdf(s, debut, fin, periode, definitions, bouton) {
  let jspdf;
  bouton.disabled = true;
  try { jspdf = await chargerJsPdf(); } catch (e) { toast(e.message, 'erreur'); bouton.disabled = false; return; }
  try {
    const doc = new jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    const couleur = (fn, c) => doc[fn](c[0], c[1], c[2]);
    // page de garde
    couleur('setFillColor', ACCENT); doc.rect(0, 0, 210, 38, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(22); doc.setTextColor(255, 255, 255);
    doc.text('Rapport statistiques — Maraudes', 105, 23, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(14); couleur('setTextColor', ENCRE);
    doc.text(pdfTexte(`Période : ${periode}`), 105, 52, { align: 'center' });
    doc.setFontSize(9); couleur('setTextColor', DOUX);
    doc.text(`Rapport ${s.topParRole ? 'complet' : 'essentiel'} généré le ${new Date().toLocaleDateString('fr-FR')}`, 105, 60, { align: 'center' });
    const c = s.cles;
    const kpis = [[c.totalMaraudes, 'Maraudes (jours)'], [c.creneauxPourvus, 'Créneaux pourvus'], [c.nbMaraudeurs, 'Maraudeurs distincts'],
      [c.creneauxVides, 'Créneaux vides'], [`${tauxRemplissage(c)} %`, 'Taux de remplissage']];
    if (s.qualite) kpis.push([moyenneParMaraude(c), 'Inscrits / maraude'], [`${tauxJoursCouverts(s.qualite)} %`, 'Jours couverts']);
    kpis.forEach(([v, l], i) => {
      const x = 105 + (i % 2 === 0 ? -45 : 45); const y = 82 + Math.floor(i / 2) * 30;
      couleur('setFillColor', PAPIER); couleur('setDrawColor', BORD); doc.roundedRect(x - 40, y - 9, 80, 24, 2, 2, 'FD');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(18); couleur('setTextColor', ACCENT); doc.text(String(v), x, y + 1, { align: 'center' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); couleur('setTextColor', DOUX); doc.text(l, x, y + 9, { align: 'center' });
    });
    doc.setFont('helvetica', 'italic'); doc.setFontSize(9); couleur('setTextColor', DOUX);
    doc.text(doc.splitTextToSize(DESCRIPTIONS.resume, 150), 105, 236, { align: 'center' });
    couleur('setDrawColor', ACCENT); doc.setLineWidth(0.8); doc.line(85, 252, 125, 252); doc.setLineWidth(0.2);

    doc.addPage();
    let y = MARGE + 4;
    const titreSection = (titre, description) => {
      couleur('setFillColor', ACCENT); doc.rect(MARGE, y - 4.2, 1.4, 5.6, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); couleur('setTextColor', ENCRE); doc.text(pdfTexte(titre), MARGE + 4, y);
      y += 5;
      if (description) {
        doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); couleur('setTextColor', DOUX);
        const lignes = doc.splitTextToSize(pdfTexte(description), LARGEUR).slice(0, 2);
        doc.text(lignes, MARGE, y + 1); y += lignes.length * 4.2 + 2;
      }
      y += 2;
    };
    const tableauPdf = (titre, description, entetes, lignes) => {
      const H = 6.5;
      const w0 = entetes.length > 2 ? Math.min(50, LARGEUR * 0.28) : LARGEUR / 2;
      const wAutres = (LARGEUR - w0) / Math.max(1, entetes.length - 1);
      const colX = entetes.map((_, i) => MARGE + (i === 0 ? 0 : w0 + (i - 1) * wAutres));
      const colW = entetes.map((_, i) => (i === 0 ? w0 : wAutres));
      const tronquer = (t, w) => { let x = pdfTexte(t); while (x.length > 2 && doc.getTextWidth(x) > w - 2) x = `${x.slice(0, -2).trimEnd()}…`; return x; };
      const enTetes = () => {
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); couleur('setTextColor', ENCRE);
        entetes.forEach((e, i) => doc.text(tronquer(e, colW[i]), colX[i], y));
        y += 1.5; doc.setDrawColor(180, 172, 158); doc.line(MARGE, y, MARGE + LARGEUR, y); y += H - 1.5;
        doc.setFont('helvetica', 'normal');
      };
      if (y + 30 > BAS) { doc.addPage(); y = MARGE + 8; }
      titreSection(titre, description);
      enTetes();
      if (!lignes.length) { couleur('setTextColor', DOUX); doc.text('Aucune donnée.', MARGE, y); y += H; }
      lignes.forEach((ligne, n) => {
        if (y > BAS) { doc.addPage(); y = MARGE + 8; enTetes(); }
        if (n % 2 === 1) { couleur('setFillColor', PAPIER); doc.rect(MARGE - 1, y - 4.4, LARGEUR + 2, H, 'F'); }
        couleur('setTextColor', ENCRE); doc.setFontSize(8.5);
        ligne.forEach((v, i) => doc.text(tronquer(v, colW[i]), colX[i], y));
        y += H;
      });
      y += 10;
    };
    for (const d of definitions) {
      const description = descriptionStat(s, d.cle);
      const rendu = d.chaleur || d.graphe ? rendreGraphe(d, null, s) : null;
      if (rendu) {
        const largeur = LARGEUR; const hauteur = Math.min(120, (rendu.canvas.height / rendu.canvas.width) * largeur);
        const lg = hauteur < 120 ? largeur : (rendu.canvas.width / rendu.canvas.height) * 120;
        if (y + hauteur + 16 > BAS) { doc.addPage(); y = MARGE + 8; }
        titreSection(d.titre, description);
        doc.addImage(rendu.canvas.toDataURL('image/png'), 'PNG', MARGE + (LARGEUR - lg) / 2, y, lg, hauteur);
        rendu.detruire();
        y += hauteur + 4;
        if (d.note) { doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); couleur('setTextColor', DOUX); doc.text(pdfTexte(d.note), MARGE, y + 2); y += 6; }
        if (y < BAS) { couleur('setDrawColor', BORD); doc.line(MARGE + 30, y, MARGE + LARGEUR - 30, y); }
        y += 8;
      } else if (d.tableau) {
        tableauPdf(d.titre, description, d.tableau[0], d.tableau[1]);
      }
    }
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); couleur('setTextColor', DOUX);
      doc.text(pdfTexte(`Statistiques maraudes — ${periode}`), MARGE, 290);
      doc.text(`${i} / ${pages}`, 210 - MARGE, 290, { align: 'right' });
      if (i > 1) {
        doc.text('Rapport statistiques — Maraudes', MARGE, 8);
        couleur('setDrawColor', ACCENT); doc.setLineWidth(0.5); doc.line(MARGE, 10, MARGE + LARGEUR, 10); doc.setLineWidth(0.2);
      }
    }
    telecharger(doc.output('blob'), `rapport_maraudes_${debut}_${fin}.pdf`);
    toast('✓ Rapport PDF téléchargé', 'ok');
  } catch (e) {
    toast(`Rapport PDF impossible : ${e.message}`, 'erreur');
  } finally { bouton.disabled = false; }
}
