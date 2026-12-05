// Onglet « Bilan » (administrateurs et coordinateurs) : tableau de bord de
// l'activité et rapport d'activité anonymisé (Excel, ou PDF par l'impression
// du navigateur). Tout est calculé par la base (tableau_de_bord) : seuls des
// totaux arrivent sur l'appareil — aucun surnom, aucune adresse.
import { CONFIG, sb, el, vider, toast, messageErreur, CATEGORIES_BESOIN, ARRONDISSEMENTS, DONS } from './commun.js';
import { classeurExcelFeuilles } from './xlsx.js';
import { debutSoiree } from './filtres.js';

const CLE_PERIODE = 'maraudes_bilan_periode';

const deux = (n) => String(n).padStart(2, '0');
/** Date locale « aaaa-mm-jj ». */
const jourIso = (d) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
const dateDe = (iso) => new Date(`${iso}T12:00:00`);
const fmtNombre = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const nombre = (n) => (n === null || n === undefined ? '—' : fmtNombre.format(n));
const fmtJour = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtMoisCourt = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric' });
const fmtMoisLong = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const jourLong = (iso) => fmtJour.format(dateDe(iso));
const moisCourt = (m) => fmtMoisCourt.format(dateDe(`${m}-01`));
const moisLong = (m) => fmtMoisLong.format(dateDe(`${m}-01`));
const libelleArr = (c) => ARRONDISSEMENTS[c] || 'Non précisé';
const libelleDon = (c) => DONS[c] || c;
const delai = (j) => (j === null || j === undefined ? '—' : `${nombre(j)} j`);
/** « 1 urgent », « 3 urgents », « 0 aperçu » (accord en français). */
const accord = (n, singulier, pluriel = `${singulier}s`) => `${nombre(n)} ${n > 1 ? pluriel : singulier}`;

/** Périodes proposées : clé → [libellé, (jour de la soirée en cours) → { du, au }]. */
const PERIODES = {
  mois: ['Ce mois-ci', (s) => ({ du: new Date(s.getFullYear(), s.getMonth(), 1), au: s })],
  mois_precedent: ['Le mois dernier', (s) => ({ du: new Date(s.getFullYear(), s.getMonth() - 1, 1),
    au: new Date(s.getFullYear(), s.getMonth(), 0) })],
  trimestre: ['Les 3 derniers mois', (s) => ({ du: new Date(s.getFullYear(), s.getMonth() - 2, 1), au: s })],
  annee: ['Cette année', (s) => ({ du: new Date(s.getFullYear(), 0, 1), au: s })],
  annee_precedente: ['L\'année dernière', (s) => ({ du: new Date(s.getFullYear() - 1, 0, 1),
    au: new Date(s.getFullYear() - 1, 11, 31) })],
  douze_mois: ['Les 12 derniers mois', (s) => ({ du: new Date(s.getFullYear(), s.getMonth() - 11, 1), au: s })],
  autre: ['Autre période…', null],
};

const etatBilan = { choix: null, du: '', au: '', resultat: null, cle: null, chargement: null };

function lireChoix() {
  try { return JSON.parse(localStorage.getItem(CLE_PERIODE) || 'null') || { periode: 'mois' }; } catch { return { periode: 'mois' }; }
}
function retenirChoix(c) {
  try { localStorage.setItem(CLE_PERIODE, JSON.stringify(c)); } catch { /* non retenu */ }
}

/** Bornes (jours de soirée inclus) du choix courant. */
function bornes(choix) {
  const soir = debutSoiree();
  const def = PERIODES[choix.periode];
  if (def?.[1]) {
    const { du, au } = def[1](soir);
    return { du: jourIso(du), au: jourIso(au) };
  }
  return { du: choix.du || jourIso(new Date(soir.getFullYear(), soir.getMonth(), 1)), au: choix.au || jourIso(soir) };
}

async function charger(du, au) {
  const cle = `${du}|${au}`;
  const { data, error } = await sb.rpc('tableau_de_bord', { p_debut: du, p_fin: au });
  if (error) throw error;
  etatBilan.resultat = data;
  etatBilan.cle = cle;
  return data;
}

/**
 * Dessine l'onglet. Le dernier résultat est gardé : le rechargement
 * automatique des autres données ne relance pas le calcul.
 */
export function ongletBilan(zone) {
  vider(zone);
  etatBilan.choix ||= lireChoix();
  const choix = etatBilan.choix;
  const { du, au } = bornes(choix);

  const periode = el('select', { 'aria-label': 'Période' },
    Object.entries(PERIODES).map(([cle, [libelle]]) => el('option', { value: cle, selected: cle === choix.periode, text: libelle })));
  const champDu = el('input', { type: 'date', value: du, 'aria-label': 'Du' });
  const champAu = el('input', { type: 'date', value: au, 'aria-label': 'Au' });
  const dates = el('div', { class: 'bilan-dates', hidden: choix.periode !== 'autre' },
    el('label', {}, 'Du ', champDu), el('label', {}, 'au ', champAu));
  const resultat = el('div', { class: 'bilan-resultat', 'aria-live': 'polite' });

  const afficher = async (forcer = false) => {
    const b = bornes(etatBilan.choix);
    if (b.au < b.du) { toast('La fin de la période est avant son début.', 'erreur'); return; }
    if (!forcer && etatBilan.cle === `${b.du}|${b.au}` && etatBilan.resultat) {
      dessinerResultat(resultat, etatBilan.resultat);
      return;
    }
    vider(resultat).append(el('p', { class: 'vide', text: 'Calcul en cours…' }));
    try {
      dessinerResultat(resultat, await charger(b.du, b.au));
    } catch (err) {
      vider(resultat).append(el('p', { class: 'message erreur', text: /tableau_de_bord|function|fonction/i.test(err?.message || '')
        ? 'Le bilan sera disponible après la mise à jour de la base (script de la phase 5 dans Supabase).'
        : `Calcul impossible : ${messageErreur(err)}` }));
    }
  };

  periode.addEventListener('change', () => {
    etatBilan.choix = { ...etatBilan.choix, periode: periode.value };
    if (periode.value === 'autre') etatBilan.choix = { ...etatBilan.choix, du: champDu.value, au: champAu.value };
    retenirChoix(etatBilan.choix);
    dates.hidden = periode.value !== 'autre';
    const b = bornes(etatBilan.choix);
    champDu.value = b.du;
    champAu.value = b.au;
    afficher();
  });
  for (const champ of [champDu, champAu]) {
    champ.addEventListener('change', () => {
      if (!champDu.value || !champAu.value) return;
      etatBilan.choix = { periode: 'autre', du: champDu.value, au: champAu.value };
      retenirChoix(etatBilan.choix);
      afficher();
    });
  }

  zone.append(
    el('div', { class: 'barre-recherche bilan-periode' }, periode,
      el('button', { type: 'button', class: 'secondaire', text: '↻ Recalculer', onclick: () => afficher(true) })),
    dates,
    el('p', { class: 'aide', text: 'Totaux calculés par la base : aucun nom, aucune adresse. '
      + 'Une soirée va de midi à midi le lendemain (une maraude qui finit à 1 h compte pour la veille).' }),
    resultat);
  afficher();
}

// ---------------------------------------------------------------------
// Affichage
// ---------------------------------------------------------------------
const tuile = (valeur, libelle, detail = '') => el('div', { class: 'stat' },
  el('div', { class: 'nombre', text: valeur }), el('div', { class: 'libelle', text: libelle }),
  detail && el('div', { class: 'detail', text: detail }));

/** Tableau simple : en-têtes, lignes, ligne de total facultative. */
function tableau(entetes, lignes, total = null) {
  // colonnes à barres : en-tête aligné à gauche, comme les barres
  const aBarre = (i) => lignes.some((l) => l[i] instanceof Element && l[i].classList.contains('barre-valeur'));
  return el('div', { class: 'tableau-defilant' }, el('table', { class: 'recap bilan' },
    el('thead', {}, el('tr', {}, entetes.map((t, i) => el('th', { scope: 'col', class: aBarre(i) ? 'col-barre' : null, text: t })))),
    el('tbody', {}, lignes.map((l) => el('tr', {}, l.map((v, i) => (i === 0 ? el('th', { scope: 'row', text: v }) : el('td', {}, v)))))),
    total && el('tfoot', {}, el('tr', { class: 'total' }, total.map((v, i) => (i === 0 ? el('th', { scope: 'row', text: v }) : el('td', {}, v)))))));
}

/** Valeur et barre (une seule série, longueur = valeur / maximum). */
function barre(valeur, max, libelle) {
  const pct = max > 0 ? Math.max(valeur > 0 ? 2 : 0, Math.round((valeur / max) * 100)) : 0;
  return el('span', { class: 'barre-valeur', title: libelle, 'aria-label': libelle },
    el('span', { class: 'barre', style: `--part:${pct}%`, 'aria-hidden': 'true' }),
    el('span', { class: 'valeur', text: nombre(valeur) }));
}

function dessinerResultat(zone, r) {
  vider(zone);
  const t = r.totaux;
  const moyenne = t.soirees ? t.passages / t.soirees : null;
  zone.append(
    el('h3', { text: `Du ${jourLong(r.debut)} au ${jourLong(r.fin)}` }),
    el('div', { class: 'stats' },
      tuile(nombre(t.personnes_rencontrees), t.personnes_rencontrees > 1 ? 'personnes rencontrées' : 'personne rencontrée',
        `dont ${accord(t.nouvelles_personnes, 'nouvelle')}`),
      tuile(nombre(t.soirees), t.soirees > 1 ? 'soirées de maraude' : 'soirée de maraude'),
      tuile(nombre(t.passages), t.passages > 1 ? 'passages' : 'passage', moyenne === null ? '' : `${nombre(moyenne)} par soirée en moyenne`),
      tuile(nombre(t.dons), t.dons > 1 ? 'dons' : 'don',
        `${accord(t.visites, 'visite')}, ${accord(t.apercus, 'aperçu')}, ${accord(t.absents, 'absent')}`),
      tuile(nombre(t.besoins_signales), t.besoins_signales > 1 ? 'besoins signalés' : 'besoin signalé',
        `dont ${accord(t.besoins_urgents, 'urgent')}`),
      tuile(nombre(t.besoins_regles), t.besoins_regles > 1 ? 'besoins réglés' : 'besoin réglé', `délai moyen : ${delai(t.delai_moyen_jours)}`)),
    el('p', { class: 'doux', text: `Aujourd'hui : ${accord(t.personnes_suivies, 'personne suivie', 'personnes suivies')} sur la carte, `
      + `${accord(t.lieux_habituels, 'lieu habituel', 'lieux habituels')}, ${accord(t.besoins_ouverts, 'besoin', 'besoins')} encore à faire.` }));

  const maxPassages = Math.max(0, ...r.par_mois.map((m) => m.passages));
  zone.append(el('h3', { text: 'Par mois' }), tableau(
    ['Mois', 'Soirées', 'Passages', 'Personnes rencontrées', 'Nouvelles', 'Besoins signalés', 'Réglés', 'Dons'],
    r.par_mois.map((m) => [moisCourt(m.mois), nombre(m.soirees),
      barre(m.passages, maxPassages, `${moisLong(m.mois)} : ${nombre(m.passages)} passages`),
      nombre(m.personnes), nombre(m.nouvelles_personnes), nombre(m.besoins_signales), nombre(m.besoins_regles), nombre(m.dons)])));

  zone.append(el('h3', { text: 'Besoins' }), tableau(
    ['Besoin', 'Signalés', 'dont urgents', 'Réglés', 'Délai moyen', 'Encore à faire'],
    r.besoins.map((b) => [CATEGORIES_BESOIN[b.categorie] || b.categorie, nombre(b.signales), nombre(b.urgents),
      nombre(b.regles), delai(b.delai_moyen_jours), nombre(b.ouverts)]),
    ['Total', nombre(t.besoins_signales), nombre(t.besoins_urgents), nombre(t.besoins_regles), delai(t.delai_moyen_jours),
      nombre(t.besoins_ouverts)]));

  const maxDons = Math.max(0, ...r.dons.map((d) => d.nombre));
  zone.append(el('h3', { text: 'Dons' }), r.dons.length
    ? tableau(['Don', 'Nombre'], r.dons.map((d) => [libelleDon(d.code),
      barre(d.nombre, maxDons, `${libelleDon(d.code)} : ${nombre(d.nombre)}`)]))
    : el('p', { class: 'vide', text: 'Aucun don sur la période.' }));

  zone.append(el('h3', { text: 'Par arrondissement' }), tableau(
    ['Arrondissement', 'Suivies aujourd\'hui', 'Rencontrées', 'Passages', 'Besoins signalés', 'Encore à faire'],
    r.par_arrondissement.map((a) => [libelleArr(a.arrondissement), nombre(a.personnes_suivies),
      nombre(a.personnes_rencontrees), nombre(a.passages), nombre(a.besoins_signales), nombre(a.besoins_ouverts)])));

  zone.append(el('article', { class: 'carte-item rapport-activite' },
    el('h3', { text: '📄 Rapport d\'activité' }),
    el('p', { class: 'doux', text: 'Pour l\'assemblée générale ou une demande de subvention : les mêmes totaux, '
      + 'sans aucun nom ni adresse. Le PDF passe par l\'impression du téléphone ou de l\'ordinateur '
      + '(choisir « Enregistrer au format PDF »).' }),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', class: 'secondaire', id: 'bilan-excel', text: '📊 Excel', onclick: () => exporterExcel(r) }),
      el('button', { type: 'button', class: 'secondaire', id: 'bilan-imprimer', text: '🖨 PDF / imprimer', onclick: () => imprimer(r) }))));
}

// ---------------------------------------------------------------------
// Rapport d'activité : Excel et impression (PDF)
// ---------------------------------------------------------------------
const titreRapport = () => `Rapport d'activité — ${CONFIG.nomAssociation}`;
const periodeRapport = (r) => `Du ${jourLong(r.debut)} au ${jourLong(r.fin)}`;
const NOTE_ANONYME = 'Ce rapport ne contient que des totaux : aucun nom, aucune adresse, aucune donnée de santé '
  + 'individuelle. Une soirée va de midi à midi le lendemain (heure de Paris).';

/** Chiffres clés : [libellé, valeur]. */
function chiffresCles(r) {
  const t = r.totaux;
  return [
    ['Personnes rencontrées', t.personnes_rencontrees],
    ['dont nouvelles personnes', t.nouvelles_personnes],
    ['Soirées de maraude', t.soirees],
    ['Passages', t.passages],
    ['Passages par soirée (moyenne)', t.soirees ? Math.round((t.passages / t.soirees) * 10) / 10 : null],
    ['Visites', t.visites],
    ['Aperçus', t.apercus],
    ['Absents', t.absents],
    ['Dons', t.dons],
    ['Besoins signalés', t.besoins_signales],
    ['dont urgents', t.besoins_urgents],
    ['Besoins réglés', t.besoins_regles],
    ['Délai moyen de règlement (jours)', t.delai_moyen_jours],
    ['Personnes suivies à la date du rapport', t.personnes_suivies],
    ['Besoins encore à faire à la date du rapport', t.besoins_ouverts],
  ];
}

const lignesMois = (r) => r.par_mois.map((m) => [moisLong(m.mois), m.soirees, m.passages, m.personnes,
  m.nouvelles_personnes, m.besoins_signales, m.besoins_regles, m.dons]);
const TITRES_MOIS = ['Mois', 'Soirées', 'Passages', 'Personnes rencontrées', 'Nouvelles personnes', 'Besoins signalés',
  'Besoins réglés', 'Dons'];
const lignesBesoins = (r) => r.besoins.map((b) => [CATEGORIES_BESOIN[b.categorie] || b.categorie, b.signales, b.urgents,
  b.regles, b.delai_moyen_jours, b.ouverts]);
const TITRES_BESOINS = ['Besoin', 'Signalés', 'dont urgents', 'Réglés', 'Délai moyen (jours)', 'Encore à faire'];
const lignesArr = (r) => r.par_arrondissement.map((a) => [libelleArr(a.arrondissement), a.personnes_suivies,
  a.personnes_rencontrees, a.passages, a.besoins_signales, a.besoins_ouverts]);
const TITRES_ARR = ['Arrondissement', 'Personnes suivies (date du rapport)', 'Personnes rencontrées', 'Passages',
  'Besoins signalés', 'Besoins encore à faire'];

function exporterExcel(r) {
  const classeur = classeurExcelFeuilles([
    { nom: 'Synthèse', lignes: [[titreRapport()], [periodeRapport(r)], [], ['Chiffre', 'Valeur'], ...chiffresCles(r), [],
      [NOTE_ANONYME]], largeurs: [44, 14], figer: false, filtre: false, gras: [0, 3] },
    { nom: 'Par mois', lignes: [TITRES_MOIS, ...lignesMois(r)], largeurs: [18, 10, 10, 14, 14, 14, 12, 10] },
    { nom: 'Besoins', lignes: [TITRES_BESOINS, ...lignesBesoins(r)], largeurs: [30, 10, 12, 10, 14, 14] },
    { nom: 'Dons', lignes: [['Don', 'Nombre'], ...r.dons.map((d) => [libelleDon(d.code), d.nombre])], largeurs: [30, 10] },
    { nom: 'Par arrondissement', lignes: [TITRES_ARR, ...lignesArr(r)], largeurs: [26, 16, 14, 10, 14, 14] },
    { nom: 'Par soirée', lignes: [['Soirée', 'Passages', 'Personnes rencontrées'],
      ...r.par_soir.map((s) => [dateDe(s.soir).toLocaleDateString('fr-FR'), s.passages, s.personnes])], largeurs: [14, 10, 14] },
  ]);
  const url = URL.createObjectURL(classeur);
  const a = el('a', { href: url, download: `rapport-activite-${r.debut}-${r.fin}.xlsx` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Page imprimable (PDF) : seule la zone du rapport est imprimée. */
function imprimer(r) {
  document.getElementById('zone-impression')?.remove();
  const table = (entetes, lignes) => el('table', {},
    el('thead', {}, el('tr', {}, entetes.map((t) => el('th', { text: t })))),
    el('tbody', {}, lignes.map((l) => el('tr', {}, l.map((v, i) => el(i ? 'td' : 'th', { text: typeof v === 'number' ? nombre(v) : (v ?? '—') }))))));
  const zone = el('section', { id: 'zone-impression', class: 'rapport-impression' },
    el('h1', { text: titreRapport() }),
    el('p', { class: 'sous-titre', text: `${periodeRapport(r)} · édité le ${fmtJour.format(new Date())}` }),
    el('h2', { text: 'Chiffres clés' }), table(['', 'Total'], chiffresCles(r)),
    el('h2', { text: 'Activité par mois' }), table(TITRES_MOIS, lignesMois(r)),
    el('h2', { text: 'Besoins' }), table(TITRES_BESOINS, lignesBesoins(r)),
    el('h2', { text: 'Dons' }), r.dons.length ? table(['Don', 'Nombre'], r.dons.map((d) => [libelleDon(d.code), d.nombre]))
      : el('p', { text: 'Aucun don sur la période.' }),
    el('h2', { text: 'Par arrondissement' }), table(TITRES_ARR, lignesArr(r)),
    el('p', { class: 'note', text: NOTE_ANONYME }));
  document.body.append(zone);
  document.documentElement.classList.add('impression');
  const fin = () => {
    document.documentElement.classList.remove('impression');
    zone.remove();
    window.removeEventListener('afterprint', fin);
  };
  window.addEventListener('afterprint', fin);
  window.print();
}
