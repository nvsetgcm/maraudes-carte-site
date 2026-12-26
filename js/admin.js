// Interface administrateur : validation des propositions, gestion des points,
// des comptes et entretien des données.
import {
  CONFIG, sb, exigerRole, deconnexion, el, vider, toast, messageErreur, dateRelative, dateComplete, brancherAffichage, nb, sansAccents,
  DONS, TYPES_PASSAGE, TYPES_PROPOSITION, ROLES, CATEGORIES_BESOIN, SEXES, ARRONDISSEMENTS, libelleAge,
  enregistrerServiceWorker, ROLES_ACTIFS, auteursPossibles, MARAUDE_MEDICALE, NOM_MEDICALE, sessionRevoquee, brancherErreurs, grouperPar, jourLisible, motsRecherche, trierRecherche, arrondir, guidesPour, lienGuide,
} from './commun.js';
import {
  chargerParametres, retenirParametres, requeteParametres, donsProposes, personnalises,
  PARAMETRES, FONCTIONS, LIMITES, UNITES_DUREE, MAX_NOMBRE_DUREE, MAX_HEURES_MODIFICATION, enHeures, dureeValide,
  MAX_MARAUDES, IDS_MARAUDES, JOURS, LONGUEUR_NOM_MARAUDE, TAILLE_MAX_ZONES, heureValide, zonesValides,
  COLONNES_BASE, FORMATS_COLONNE, LIMITES_COLONNES, colonnesValides, titreColonne, colonnesAjoutees, texteColonne,
} from './parametres.js';
import {
  soireeEnEvidence, maraudesDu, dessinerZones, puceMaraude, libelleZone, creneauEnMots, dateLocale, CODES_ZONES,
  COULEURS_MARAUDES,
} from './zones.js';
import {
  champSexe, champAge, lireAge, champTelephone, champsLieu, blocIdentite, lireFormulaire, ligneBesoin, jourLocal,
  lireArrondissement, libelleHorsMaraude, heureLocale, ouvrirPanneau, fermerPanneau, brancherInstallation, abandonnerSaisie,
  champBesoins, lireBesoins, champDons, boutonQuiEtQuand, auteurModifiable, formulaireAuteur, ouvrirQuiEtQuand,
  champsColonnes, lireColonnes, blocColonnes, champPersonnes, lireNombre, texteGroupe,
} from './ui.js';
import {
  creerCarte, marqueurPoint, marqueurAttente, ajouterLegende, etatPoint, besoinsDesPropositions, calquePersonnes, dessinerPersonnes, reperesVides, attenteVide, poserAttente, categoriesAFaire, derniersEvenements, depuisQuand, deplacementEnMots, DEPLACEMENT_LOIN, ouvrirApercu, lienGoogleMaps, repereFixe, distanceEntre, dansParis,
} from './carte-base.js';
// xlsx.js, archive.js et bilan.js sont chargés seulement quand on s'en sert (import()) :
// démarrage plus léger ; ils restent dans la mémoire du téléphone (sw.js) pour le hors ligne.
import {
  brancherFiltres, correspond, correspondBesoin, pointDepuisAttente, debutSoiree, categorieVisite, TYPES, VISITES,
} from './filtres.js';

const $ = (id) => document.getElementById(id);

const etat = {
  profil: null,
  admin: false,   // faux pour un coordinateur : ni comptes, ni paramètres, ni exports, ni effacement
  points: [],
  propositions: [],
  comptes: [],
  ongletActif: 'validation',
  pointOuvert: null,
  voirArchives: false,
  recherche: '',
  suivis: new Map(), // statuts de la main courante posés par un administrateur
  filtres: null,  // filtres de la carte (filtres.js), aussi appliqués à l'onglet Points
  dernierExport: null, // date du dernier « Exporter tout » (rappel de sauvegarde)
  dernierExportConnu: false, // faux si la date n'a pas pu être lue
  selection: new Set(), // propositions cochées pour « Valider la sélection »
  consignes: [],  // consignes du soir (en cours et récentes)
  absences: new Map(), // point_id → { absences, depuis } : absente lors des N derniers passages
  kits: [],       // boutons « passage express » des bénévoles
  suivisBesoins: new Map(), // commentaires de suivi des besoins en cours (besoin_id → liste)
  suiviIndisponible: false, // vrai tant que la mise à jour « phase 3 » de la base n'est pas faite
  besoinOuvert: null,       // besoin dont le volet « Suivi » est déplié
  transmiseAuto: null,      // option « en cours ⇒ TRANSMISE » (null : inconnue)
  correction: null,         // proposition en cours de correction (un seul formulaire à la fois)
  copieGoogle: null,        // copie vers Google Sheets : { reglage, etat } (null : pas encore lue)
};

let carte, calquePoints, surbrillance;

// ---------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------
async function init() {
  brancherErreurs('admin');
  const { profil, session } = await exigerRole(['admin', 'coordinateur']);
  etat.profil = profil;
  etat.emailCompte = session?.user?.email || ''; // proposé à la connexion au planning
  etat.admin = profil.role === 'admin';
  enregistrerServiceWorker();
  await chargerParametres();

  document.title = `${etat.admin ? 'Administration' : 'Coordination'} — ${CONFIG.nomAssociation}`;
  $('titre').textContent = `${etat.admin ? 'Admin' : 'Coordination'} · ${CONFIG.nomAssociation}`;
  $('menu-nom').textContent = profil.nom_affiche || 'Mon compte';
  $('menu-role').textContent = ROLES[profil.role];
  $('menu-deconnexion').before(...guidesPour(profil.role).map((g) => lienGuide(g)));
  // administrateur : le planning des maraudes (application Google à part), juste après « Mode maraude »
  if (etat.admin) document.querySelector('#menu a[href="carte.html"]').after(el('button', { type: 'button', id: 'menu-planning',
    text: '🗓️ Planning des maraudes', onclick: ouvrirPlanning }), el('button', { type: 'button', id: 'menu-compte-rendu',
    text: '📝 Compte rendu de maraude', onclick: () => ouvrirCompteRendu() }));
  // coordinateur : les onglets réservés aux administrateurs ne sont pas montrés (la base les refuse de toute façon)
  for (const o of ONGLETS_ADMIN) document.querySelector(`[data-onglet="${o}"]`).hidden = !etat.admin;
  // 10 onglets (admin) : 2 rangées de 5 ; 6 onglets (coordinateur) : 2 rangées de 3
  document.querySelector('.onglets').classList.toggle('cinq-colonnes', etat.admin);

  carte = creerCarte('carte');
  carte.on('click', (e) => etat.deplacement?.(e.latlng)); // « 📍 Déplacer » une fiche
  ajouterLegende(carte);
  brancherFiltres(carte, 'maraudes_filtres_admin', (f) => {
    etat.filtres = f;
    if (!etat.comptes.length) return; // pas encore chargé
    dessinerCarte();
    dessinerOnglet();
  });
  calquePoints = calquePersonnes(carte);
  new ResizeObserver(() => carte.invalidateSize()).observe($('carte'));

  brancherReductionCarte();
  $('btn-actualiser').addEventListener('click', () => charger(true));
  $('btn-menu').addEventListener('click', (e) => { e.stopPropagation(); $('menu').hidden = !$('menu').hidden; });
  document.addEventListener('click', (e) => { if (!$('menu').contains(e.target)) $('menu').hidden = true; });
  $('menu-deconnexion').addEventListener('click', deconnexion);
  brancherAffichage($('menu'));
  brancherInstallation($('menu'));
  document.querySelectorAll('[data-onglet]').forEach((b) => b.addEventListener('click', () => ouvrirOnglet(b.dataset.onglet)));

  await charger();
  setInterval(() => { if (document.visibilityState === 'visible') { charger(false, true); majZonesAdmin(); } }, 120000);
  // retour sur cette page (autre onglet, téléphone sorti de veille) : ce qui a été saisi ailleurs apparaît aussitôt
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') charger(false, true); });
  if (etat.admin) {
    chargerDernierExport();
    chargerTransmiseAuto();
    // venu de la carte (☰ « 📝 Compte rendu de maraude »)
    if (location.hash === '#compte-rendu') { history.replaceState(null, '', location.pathname); ouvrirCompteRendu({ depuisCarte: true }); }
  }
}

// ---------------------------------------------------------------------
// Planning des maraudes : écran plein par-dessus l'admin (planning.js, chargé
// au clic) qui parle au moteur de l'application Google Apps Script de
// l'association (dépôt privé à part) ; onglet « Tout le planning » = cette
// application dans un cadre. Son code et ses données restent chez Google :
// rien ne passe par Supabase. Seule son adresse est gardée, dans `reglages`
// (administrateurs seulement, lue au clic). connect-src et frame-src
// d'admin.html n'autorisent que script.google.com (et googleusercontent).
// Le planning garde sa propre connexion (e-mail + mot de passe) et reste
// utilisable seul, à son adresse habituelle.
// ---------------------------------------------------------------------
const ADRESSE_PLANNING_VALIDE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[a-z0-9.-]+\/)?macros\/s\/[A-Za-z0-9_-]{20,200}\/exec$/;

let ecranPlanning = null; // gardé (caché) à la fermeture : rouvrir est immédiat, sans recharger le planning

async function ouvrirPlanning() {
  $('menu').hidden = true;
  if (ecranPlanning) {
    ecranPlanning.hidden = false;
    ecranPlanning.querySelector('.fermer-planning').focus();
    return;
  }
  const { data, error } = await sb.from('reglages').select('valeur').eq('cle', 'planning').maybeSingle();
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  const adresse = data?.valeur?.adresse;
  afficherPlanning(ADRESSE_PLANNING_VALIDE.test(adresse || '') ? adresse : null);
}

/** Écran plein du planning : l'écran du planning si l'adresse est connue, sinon le formulaire pour la coller. */
async function afficherPlanning(adresse, modifier = false) {
  let corps;
  if (adresse && !modifier) {
    try {
      const { ecranPlanningNatif } = await import('./planning.js');
      corps = ecranPlanningNatif(adresse, { emailCompte: etat.emailCompte,
        nomDuCompte: (email) => etat.comptes.find((c) => c.email?.toLowerCase() === email)?.nom_affiche || '' });
    } catch (e) { toast(messageErreur(e), 'erreur'); return; }
  } else corps = formulairePlanning(adresse);
  ecranPlanning?.remove();
  const fermer = el('button', { type: 'button', class: 'icone fermer-planning', 'aria-label': 'Fermer le planning',
    title: 'Fermer', text: '✕', onclick: () => { ecranPlanning.hidden = true; } });
  const barre = el('div', { class: 'barre-planning' },
    el('h2', { text: '🗓️ Planning' }),
    ...(corps.boutonsEntete || []),
    adresse && !modifier && el('button', { type: 'button', class: 'icone', 'aria-label': 'Changer l\'adresse du planning',
      title: 'Changer l\'adresse', text: '✎', onclick: () => afficherPlanning(adresse, true) }),
    adresse && el('a', { class: 'icone plein-ecran-planning', href: adresse, target: '_blank', rel: 'noopener noreferrer',
      'aria-label': 'Ouvrir le planning en plein écran (nouvel onglet)', title: 'Ouvrir en plein écran', text: '↗' }),
    fermer);
  ecranPlanning = el('section', { id: 'ecran-planning', class: 'ecran-planning', role: 'dialog',
    'aria-label': 'Planning des maraudes' }, barre, corps);
  document.body.append(ecranPlanning);
  (corps.querySelector?.('input:not([type=email]), textarea') || corps.querySelector?.('input') || fermer).focus();
}

function formulairePlanning(adresse) {
  const champ = el('input', { type: 'url', name: 'adresse', id: 'adresse-planning', required: true, value: adresse || '',
    placeholder: 'https://script.google.com/macros/s/…/exec', autocomplete: 'off' });
  const message = el('p', { class: 'message erreur', role: 'alert', hidden: true });
  const formulaire = el('form', { class: 'formulaire-planning' },
    el('p', { text: 'Collez l\'adresse de l\'application de planning : celle que vous ouvrez d\'habitude, '
      + 'qui commence par https://script.google.com/ et se termine par /exec.' }),
    el('p', { class: 'doux', text: 'Elle est gardée dans les réglages, visibles des seuls administrateurs. Le planning '
      + 'garde sa propre connexion (e-mail et mot de passe) et reste utilisable seul, à son adresse habituelle.' }),
    el('label', { for: 'adresse-planning', text: 'Adresse du planning' }), champ, message,
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: 'Enregistrer' }),
      adresse && el('button', { type: 'button', class: 'secondaire', text: 'Annuler', onclick: () => afficherPlanning(adresse) })));
  formulaire.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const valeur = champ.value.trim();
    if (!ADRESSE_PLANNING_VALIDE.test(valeur)) {
      message.textContent = 'Adresse non reconnue : elle doit commencer par https://script.google.com/ et se terminer par /exec.';
      message.hidden = false;
      return;
    }
    const { error } = await sb.from('reglages').upsert({ cle: 'planning', valeur: { adresse: valeur },
      modifie_le: new Date().toISOString(), modifie_par: etat.profil.id });
    if (error) { message.textContent = messageErreur(error); message.hidden = false; return; }
    toast('Adresse du planning enregistrée.', 'ok');
    afficherPlanning(valeur);
  });
  return formulaire;
}

// ---------------------------------------------------------------------
// Compte rendu de maraude : écran plein (compte-rendu.js, chargé au clic) qui ajoute une
// ligne au tableau Google des fins de maraude, par la fonction « compte-rendu-maraude »
// ---------------------------------------------------------------------
let ecranCR = null; // gardé (caché) à la fermeture
let crDepuisCarte = false; // ouvert par le bouton de la carte : ✕ y ramène
let reglageCRPret = null; // promesse : rubrique de réglage remplie

async function ouvrirCompteRendu({ depuisCarte = false } = {}) {
  crDepuisCarte = depuisCarte;
  $('menu').hidden = true;
  if (!ecranCR) {
    try {
      const { ecranCompteRendu } = await import('./compte-rendu.js');
      const ecran = await ecranCompteRendu({ lienFeuille: lienFeuilleGoogle, fermer: () => {
        if (crDepuisCarte) location.href = 'carte.html'; else ecranCR.hidden = true;
      }, ouvrirReglages: async () => {
        ecranCR.hidden = true;
        // tout est lu avant de défiler : la page ne bouge plus ensuite
        if (!etat.copieGoogle) await chargerCopieGoogle().catch(() => {});
        ouvrirOnglet('sauvegarde');
        await reglageCRPret;
        $('rubrique-compte-rendu')?.scrollIntoView({ block: 'start' });
      } });
      if (ecranCR) return; // ouvert entre-temps par un second toucher
      ecranCR = ecran;
      document.body.append(ecranCR);
    } catch (e) { toast(messageErreur(e), 'erreur'); return; }
  }
  ecranCR.hidden = false;
  ecranCR.querySelector('.fermer-planning').focus();
}

/** Onglet Sauvegarde : un bouton qui vérifie les deux robots Google (clé, partage, onglet, droit d'écrire), sans rien changer. */
function rubriqueConnexionGoogle() {
  const resultats = el('div', { 'aria-live': 'polite' });
  const LIAISONS = [
    { nom: '📄 Main courante', fonction: FONCTION_COPIE, etape: 10 },
    { nom: '📝 Compte rendu de maraude', fonction: 'compte-rendu-maraude', etape: 11 },
  ];
  async function tester({ fonction, etape }) {
    const { data, error } = await sb.functions.invoke(fonction, { body: { action: 'tester' } });
    if (error) return ['erreur', `✕ Pas de réponse. Vérifiez le réseau ; sinon, le programme n'est pas installé dans Supabase (guide d'installation, étape ${etape}).`];
    if (data?.relie === false) return ['info', 'Pas encore reliée à une feuille Google (voir ci-dessus).'];
    if (data?.ecriture) {
      return ['ok', `✓ La connexion fonctionne : le robot peut lire et écrire dans « ${data.feuille} », `
        + `onglet « ${data.onglet} »${data.absent ? ' (il sera créé à la prochaine copie)' : ''}.`];
    }
    // ancienne version du programme : elle ne connaît pas ce test
    if (!data?.erreur || data.erreur === 'Demande inconnue.') return ['info', `Test impossible : le programme doit être mis à jour dans Supabase (guide d'installation, étape ${etape}).`];
    return ['erreur', `✕ ${data.erreur}`];
  }
  return el('article', { class: 'carte-item', id: 'rubrique-connexion-google' },
    el('h3', { text: '🔌 Connexion à Google Sheets' }),
    el('p', { class: 'doux', text: 'Vérifie que les deux robots peuvent lire et écrire dans leurs feuilles. Rien n\'y est ajouté ni changé.' }),
    el('div', { class: 'rangee-boutons' }, el('button', { type: 'button', class: 'secondaire', id: 'btn-tester-google', text: 'Tester les connexions', onclick: async (ev) => {
      const bouton = ev.currentTarget;
      bouton.disabled = true;
      vider(resultats);
      await Promise.all(LIAISONS.map(async (l) => {
        const ligne = el('p', { class: 'message info' }, el('strong', { text: `${l.nom} : ` }), el('span', { text: 'test en cours…' }));
        resultats.append(ligne);
        const [genre, texte] = await tester(l).catch((e) => ['erreur', messageErreur(e)]);
        ligne.className = `message ${genre}`;
        ligne.lastChild.textContent = texte;
      }));
      resultats.append(el('p', { class: 'aide', text: `Testé à ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.` }));
      bouton.disabled = false;
    } })), resultats);
}

/** Onglet Sauvegarde : feuille Google des comptes rendus (contenu dans compte-rendu.js, chargé à l'ouverture de l'onglet). */
function rubriqueCompteRendu() {
  const zone = el('article', { class: 'carte-item', id: 'rubrique-compte-rendu' }, el('h3', { text: '📝 Compte rendu de maraude (Google Sheets)' }));
  reglageCRPret = import('./compte-rendu.js').then(({ remplirRubrique }) => remplirRubrique(zone, { compteId: etat.profil.id,
    idFeuille: idFeuilleGoogle, lienFeuille: lienFeuilleGoogle, apres: () => {
      ecranCR?.remove(); // rouvert avec la nouvelle feuille
      ecranCR = null;
      const nouvelle = rubriqueCompteRendu();
      zone.replaceWith(nouvelle);
      nouvelle.scrollIntoView({ block: 'nearest' });
    } })).catch((e) => zone.append(el('p', { class: 'message erreur', text: messageErreur(e) })));
  return zone;
}

// ---------------------------------------------------------------------
// Rappel de sauvegarde : la formule gratuite de Supabase n'en fait aucune
// ---------------------------------------------------------------------
const JOURS_RAPPEL_SAUVEGARDE = 7;

async function chargerDernierExport() {
  const { data, error } = await sb.from('reglages').select('valeur').eq('cle', 'dernier_export').maybeSingle();
  if (error) return; // script Supabase pas encore appliqué : pas de rappel
  etat.dernierExportConnu = true;
  etat.dernierExport = data?.valeur?.le || null;
  majRappelSauvegarde();
}

const sauvegardeDue = () => etat.dernierExportConnu
  && (!etat.dernierExport || (Date.now() - new Date(etat.dernierExport)) / 864e5 >= JOURS_RAPPEL_SAUVEGARDE);

/** Seule une petite pastille « ! » sur l'onglet Sauvegarde signale qu'une sauvegarde est due. */
function majRappelSauvegarde() {
  $('compteur-sauvegarde').hidden = !sauvegardeDue();
  if (etat.ongletActif === 'sauvegarde') ongletSauvegarde();
}

async function noterExport() {
  const le = new Date().toISOString();
  const { error } = await sb.from('reglages').upsert({ cle: 'dernier_export', valeur: { le }, modifie_le: le, modifie_par: etat.profil.id });
  if (error) return;
  etat.dernierExportConnu = true;
  etat.dernierExport = le;
  majRappelSauvegarde();
}

// ---------------------------------------------------------------------
// Onglet « Sauvegarde »
// ---------------------------------------------------------------------
function ongletSauvegarde() {
  // déjà remplies et onglet simplement redessiné (état de la copie…) : gardées, avec leur saisie en cours
  const compteRendu = $('rubrique-compte-rendu')?.querySelector('form') ? $('rubrique-compte-rendu') : rubriqueCompteRendu();
  const connexion = $('rubrique-connexion-google') || rubriqueConnexionGoogle();
  const zone = vider($('onglet-sauvegarde'));
  const date = etat.dernierExport;
  zone.append(el('article', { class: 'carte-item' },
    el('h3', { text: '💾 Sauvegarde des données' }),
    el('p', { id: 'dernier-export', class: 'etat-sauvegarde', text: !etat.dernierExportConnu
      ? 'Date de la dernière sauvegarde : inconnue.'
      : date ? `Dernière sauvegarde : ${dateComplete(date)} (${dateRelative(date)}).` : 'Aucune sauvegarde enregistrée pour le moment.' }),
    sauvegardeDue() && el('p', { class: 'rappel-sauvegarde', id: 'rappel-sauvegarde', role: 'status', text: date
      ? `Plus de ${JOURS_RAPPEL_SAUVEGARDE} jours depuis la dernière sauvegarde : pensez à en refaire une.`
      : 'La formule gratuite de Supabase ne fait aucune sauvegarde : faites la première dès maintenant.' }),
    el('p', { class: 'doux', text: 'Une fois par semaine, exportez tout et rangez le fichier dans un endroit protégé : '
      + 'il contient des données personnelles. Gardez les dernières sauvegardes et effacez les plus anciennes.' }),
    el('div', { class: 'rangee-boutons' },
      el('button', { text: 'Exporter tout (JSON)', onclick: (e) => exporterJson(e.currentTarget) }),
      el('button', { class: 'secondaire', text: 'Points actifs (CSV)', onclick: exporterCsv })),
    el('ul', { class: 'doux liste-aide' },
      el('li', { text: '« Exporter tout » : la sauvegarde complète (points, passages, besoins et leur suivi, propositions, '
        + 'statuts de la main courante, ancienne main courante importée, consignes, boutons express, comptes). '
        + 'En cas de perte de la base, elle permet de tout reconstituer.' }),
      el('li', { text: '« Points actifs (CSV) » : la liste des personnes suivies, lisible dans un tableur. Ce n\'est pas une sauvegarde complète.' }))),
    blocCopieGoogle(), compteRendu, connexion);
  if (!etat.copieGoogle) chargerCopieGoogle().then(() => { if (etat.ongletActif === 'sauvegarde') ongletSauvegarde(); });
}

// ---------------------------------------------------------------------
// Copie de la main courante vers une feuille Google Sheets (administrateurs).
// La copie est faite par la fonction Supabase « copier-main-courante » (robot
// Google) : le site ne parle jamais à Google. Réglage `copie_google` :
// { feuille, actif, adresse } ; état de la dernière copie : table `copie_google`.
// ---------------------------------------------------------------------
const FONCTION_COPIE = 'copier-main-courante';

/** Identifiant d'une feuille Google, depuis son lien (…/spreadsheets/d/<id>/…) ou l'identifiant seul. */
function idFeuilleGoogle(texte) {
  const t = String(texte || '').trim();
  const m = t.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})/) || t.match(/^([A-Za-z0-9_-]{20,100})$/);
  return m ? m[1] : '';
}
const lienFeuilleGoogle = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`;
const ONGLET_GOOGLE_PAR_DEFAUT = 'Main courante (application)';
const ONGLET_ANCIENS_PAR_DEFAUT = 'Anciens signalements (application)';
// caractères refusés par Google dans un nom d'onglet (et l'apostrophe) ; même règle dans la base
const ONGLET_GOOGLE_VALIDE = /^[^[\]:*?/\\']{1,100}$/;

let outilsGoogle = null; // feuille-google.js, chargé avec l'état de la copie

async function chargerCopieGoogle() {
  if (!etat.admin) { etat.copieGoogle = { indisponible: true }; return; }
  const [r, e] = await Promise.all([
    sb.from('reglages').select('valeur').eq('cle', 'copie_google').maybeSingle(),
    sb.from('copie_google').select('*').maybeSingle(),
    outilsGoogle || import('./feuille-google.js').then((m) => { outilsGoogle = m; }),
  ]);
  etat.copieGoogle = e.error ? { indisponible: true } : { reglage: r.data?.valeur || {}, etat: e.data || {} };
  // réglage fait avant la colonne « Fiche » (ou site déplacé) : l'adresse du site est ajoutée, une fois
  const reglage = etat.copieGoogle.reglage;
  if (reglage?.feuille && reglage.site !== adresseSite() && /^https?:$/.test(location.protocol)) {
    const valeur = { ...reglage, site: adresseSite() };
    const { error } = await sb.from('reglages').upsert({ cle: 'copie_google', valeur, modifie_le: new Date().toISOString(),
      modifie_par: etat.profil.id });
    if (!error) etat.copieGoogle.reglage = valeur;
  }
}

function etatCopieGoogle() {
  const e = etat.copieGoogle?.etat || {};
  const enCours = e.debut_le && Date.now() - new Date(e.debut_le) < 3 * 60e3;
  return el('div', { id: 'etat-copie-google', role: 'status' },
    enCours && el('p', { class: 'doux', text: 'Copie en cours…' }),
    e.faite_le
      ? el('p', { class: 'etat-sauvegarde', text: `Dernière copie : ${dateComplete(e.faite_le)} (${dateRelative(e.faite_le)}), `
        + `${nb(e.lignes || 0, 'ligne')}.` })
      : el('p', { class: 'doux', text: 'Aucune copie faite pour le moment.' }),
    e.erreur && el('p', { class: 'message erreur', id: 'erreur-copie-google',
      text: `Dernier essai${e.erreur_le ? ` (${dateRelative(e.erreur_le)})` : ''} : ${e.erreur}` }));
}

/** Bouton « Copier maintenant » : demande enregistrée dans la base, puis la fonction fait la copie. */
async function copierVersGoogle(bouton) {
  if (bouton) bouton.disabled = true;
  try {
    const { error } = await sb.rpc('demander_copie_google');
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    const r = await sb.functions.invoke(FONCTION_COPIE, { body: {} });
    if (r.error) {
      toast('La fonction de copie ne répond pas : est-elle installée dans Supabase ? (guide d\'installation, étape 10)', 'erreur');
      return;
    }
    await chargerCopieGoogle();
    const e = etat.copieGoogle?.etat || {};
    if (r.data?.copies > 0 && !e.erreur) toast(`Copie faite : ${nb(e.lignes || 0, 'ligne')} dans la feuille Google.`, 'ok');
    else if (e.erreur) toast(e.erreur, 'erreur');
    else toast('Une copie est déjà en cours : elle comprendra les dernières lignes.', 'ok');
  } finally {
    if (bouton) bouton.disabled = false;
    if (etat.ongletActif === 'sauvegarde') ongletSauvegarde();
  }
}

function blocCopieGoogle() {
  const c = etat.copieGoogle;
  const titre = el('h3', { text: '📄 Main courante (Google Sheets)' });
  if (!c) return el('article', { class: 'carte-item', id: 'copie-google' }, titre, el('p', { class: 'vide', text: 'Chargement…' }));
  if (c.indisponible) {
    return el('article', { class: 'carte-item', id: 'copie-google' }, titre,
      el('p', { class: 'aide', text: 'Disponible après la mise à jour de la base (copie Google Sheets).' }));
  }
  const reglage = c.reglage || {};
  const champLien = el('input', { type: 'url', id: 'lien-feuille-google', inputmode: 'url', autocomplete: 'off',
    placeholder: 'https://docs.google.com/spreadsheets/d/…', value: reglage.feuille ? lienFeuilleGoogle(reglage.feuille) : '' });
  const caseAuto = el('input', { type: 'checkbox', id: 'copie-google-auto', checked: !!reglage.actif });
  const robot = el('p', { id: 'robot-google', class: 'doux' });
  const afficherRobot = el('button', { type: 'button', class: 'secondaire', text: 'Afficher l\'adresse du robot', onclick: async (ev) => {
    const bouton = ev.currentTarget; // (ev.currentTarget est vide après l'attente de la réponse)
    bouton.disabled = true;
    const { data, error } = await sb.functions.invoke(FONCTION_COPIE, { body: { action: 'robot' } });
    bouton.disabled = false;
    vider(robot);
    if (error || !data?.robot) {
      robot.append(data?.erreur || 'La fonction de copie ne répond pas : est-elle installée dans Supabase ? (guide d\'installation, étape 10)');
      return;
    }
    robot.append('Adresse à inviter : ', el('strong', { class: 'adresse-robot', text: data.robot }));
  } });

  // Les deux onglets : même choix que pour le compte rendu (feuille-google.js)
  const ACTUELS = { principal: reglage.onglet || ONGLET_GOOGLE_PAR_DEFAUT, anciens: reglage.onglet_anciens || ONGLET_ANCIENS_PAR_DEFAUT };
  let lus = null; // { feuille, onglets, entiers } : onglets de la feuille montrée
  /** Ce qui arrivera à l'onglet choisi. */
  function expliquer(partie, voulu) {
    const existant = lus.onglets.find((o) => o.toLowerCase() === voulu.toLowerCase());
    const nom = existant || voulu;
    if (existant && existant !== voulu) choix[partie].proposer(lus.onglets, existant);
    if (existant && lus.feuille === reglage.feuille && nom === ACTUELS[partie]) { choix[partie].dire(''); return; } // rien de changé
    if (!ONGLET_GOOGLE_VALIDE.test(nom)) {
      choix[partie].dire(el('p', { class: 'message erreur', text: 'Nom d\'onglet refusé : 100 caractères au plus, sans [ ] : * ? / \\ ni apostrophe.' }));
      return;
    }
    const entier = lus.entiers?.[partie]; // onglet que l'application remplit seule : il change de nom
    choix[partie].dire(el('p', { class: 'message ok', text: existant
      ? `✓ L'onglet « ${nom} » existe : ses lignes sont gardées, l'application écrit en dessous. Ne choisissez pas un onglet qui `
        + 'se remplit tout seul (réponses d\'un formulaire Google) : ses nouvelles lignes seraient écrasées.'
      : entier && lus.feuille === reglage.feuille ? `✓ L'onglet « ${entier} » sera renommé « ${nom} ».`
        : `✓ L'onglet « ${nom} » n'existe pas encore : il sera créé. Les autres onglets ne changent pas.` }));
  }
  const choix = {
    principal: outilsGoogle.choixOnglet({ id: 'onglet-google', titre: '3. Onglet de la main courante',
      placeholder: ONGLET_GOOGLE_PAR_DEFAUT, surChoix: (nom) => expliquer('principal', nom) }),
    anciens: outilsGoogle.choixOnglet({ id: 'onglet-anciens-google', titre: '4. Onglet des anciens signalements (réglés ou clos)',
      placeholder: ONGLET_ANCIENS_PAR_DEFAUT, surChoix: (nom) => expliquer('anciens', nom) }),
  };
  const PARTIES = Object.keys(choix);
  function montrerOnglets(trouves) {
    lus = trouves;
    for (const p of PARTIES) { choix[p].proposer(lus.onglets, ACTUELS[p]); if (!lus.manuel) expliquer(p, ACTUELS[p]); }
  }
  let tour = 0;
  async function chercherOnglets(feuille) {
    const monTour = ++tour;
    lus = null;
    for (const p of PARTIES) choix[p].attendre('Lecture de la feuille…');
    const { data, error } = await sb.functions.invoke(FONCTION_COPIE, { body: { action: 'onglets', feuille } });
    if (monTour !== tour) return;
    if (data?.onglets) {
      montrerOnglets({ feuille, onglets: data.onglets, entiers: data.entiers });
      if (feuille === reglage.feuille) c.onglets = lus; // pas redemandé quand l'onglet Sauvegarde est redessiné
      return;
    }
    // programme d'avant cette liste, ou feuille déjà reliée mais illisible : les noms restent modifiables à la main
    const ancien = !error && !data?.erreur;
    if (ancien || feuille === reglage.feuille) montrerOnglets({ feuille, onglets: [], manuel: true });
    else for (const p of PARTIES) choix[p].attendre();
    choix.principal.dire(el('p', { class: `message ${ancien ? 'info' : 'erreur'}`, text: ancien
      ? 'La liste des onglets demande la mise à jour du programme dans Supabase (guide d\'installation, étape 10). En attendant, tapez leur nom.'
      : data?.erreur || 'La fonction de copie ne répond pas : est-elle installée dans Supabase ? (guide d\'installation, étape 10)' }));
  }
  const lienLu = () => {
    const texte = champLien.value.trim();
    const feuille = idFeuilleGoogle(texte);
    if (texte && !feuille) toast('Lien non reconnu : copiez le lien de la feuille Google (barre d\'adresse).', 'erreur');
    return { feuille, mauvais: !!texte && !feuille };
  };

  const enregistrer = el('button', { type: 'button', text: 'Enregistrer', onclick: async () => {
    const { feuille, mauvais } = lienLu();
    if (mauvais) return;
    const [onglet, ongletAnciens] = PARTIES.map((p) => (feuille ? choix[p].nom() : ''));
    if (feuille && (lus?.feuille !== feuille || !onglet || !ongletAnciens)) {
      toast(lus?.feuille === feuille ? 'Choisissez les deux onglets.' : 'Touchez d\'abord « Chercher les onglets ».', 'erreur');
      return;
    }
    if (feuille && [onglet, ongletAnciens].some((n) => !ONGLET_GOOGLE_VALIDE.test(n))) {
      toast('Nom d\'onglet refusé par Google : 100 caractères au plus, sans [ ] : * ? / \\ ni apostrophe.', 'erreur');
      return;
    }
    if (feuille && onglet.toLowerCase() === ongletAnciens.toLowerCase()) {
      toast('Les deux onglets doivent avoir des noms différents.', 'erreur');
      return;
    }
    const actif = !!feuille && caseAuto.checked;
    if (feuille && feuille !== reglage.feuille && !confirm('La main courante COMPLÈTE (noms d\'usage, adresses, téléphones, '
      + 'besoins de soins) sera copiée dans cette feuille Google. Ne la partagez qu\'avec les personnes qui ont accès à la '
      + 'main courante. Continuer ?')) return;
    enregistrer.disabled = true;
    const le = new Date().toISOString();
    const valeur = feuille ? { feuille, onglet, onglet_anciens: ongletAnciens, actif,
      adresse: `${CONFIG.supabaseUrl}/functions/v1/${FONCTION_COPIE}`, site: adresseSite() } : {};
    const cibleChangee = feuille && (feuille !== reglage.feuille || onglet !== ACTUELS.principal || ongletAnciens !== ACTUELS.anciens);
    const { error } = await sb.from('reglages').upsert({ cle: 'copie_google', valeur, modifie_le: le, modifie_par: etat.profil.id });
    enregistrer.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    etat.copieGoogle.reglage = valeur;
    delete formulaire.dataset.modifie;
    toast(feuille ? 'Réglage enregistré.' : 'Copie vers Google Sheets arrêtée.', 'ok');
    if (cibleChangee) await copierVersGoogle(null); // première copie (ou onglet renommé) tout de suite
    else ongletSauvegarde();
  } });
  const formulaire = el('form', { class: 'champs-parametre', novalidate: true, oninput: marquerModifie, onchange: marquerModifie, onsubmit: (ev) => {
    ev.preventDefault();
    const { feuille, mauvais } = lienLu();
    if (feuille) chercherOnglets(feuille);
    else if (!mauvais) champLien.focus();
  } },
  el('label', { for: 'lien-feuille-google', text: '2. Lien de la feuille Google' }), champLien,
  el('div', { class: 'rangee-boutons' }, el('button', { type: 'submit', class: 'secondaire', text: 'Chercher les onglets' })),
  choix.principal.zone, choix.anciens.zone,
  el('label', { class: 'inline' }, caseAuto, 'Copier automatiquement à chaque nouvelle ligne ou modification'),
  el('div', { class: 'rangee-boutons' }, enregistrer));
  // lien changé : les onglets de l'ancienne feuille ne sont plus proposés
  champLien.addEventListener('input', () => {
    if (lus && idFeuilleGoogle(champLien.value) === lus.feuille) return;
    tour += 1;
    lus = null;
    for (const p of PARTIES) choix[p].attendre();
  });
  if (c.onglets && c.onglets.feuille === reglage.feuille) montrerOnglets(c.onglets);
  else if (reglage.feuille) chercherOnglets(reglage.feuille); // feuille déjà reliée : la liste vient seule

  return el('article', { class: 'carte-item reglages-feuille-cr', id: 'copie-google' }, titre,
    el('p', { class: 'doux', text: 'La main courante complète est recopiée dans cette feuille : les signalements réglés ou clos dans '
      + 'un onglet « anciens signalements », les autres dans l\'onglet de la main courante.' }),
    el('p', { class: 'aide', text: 'La feuille contient des données personnelles et de santé : ne la partagez qu\'avec '
      + 'les personnes qui ont accès à la main courante.' }),
    reglage.feuille && outilsGoogle.dejaRelie(`Relié aux onglets « ${ACTUELS.principal} » et « ${ACTUELS.anciens} ».`, lienFeuilleGoogle(reglage.feuille)),
    el('p', { text: '1. Dans la feuille Google, bouton « Partager » : invitez l\'adresse du robot de la main courante en « Éditeur ». '
      + 'Ce n\'est pas le robot des comptes rendus : chacun ne voit que sa feuille.' }),
    afficherRobot, robot,
    formulaire,
    reglage.feuille && el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', class: 'secondaire', id: 'btn-copier-google', text: '↗ Copier maintenant', onclick: (ev) => copierVersGoogle(ev.currentTarget) })),
    etatCopieGoogle(),
    el('details', {}, el('summary', { text: 'Comment la copie remplit les onglets' }),
      el('ul', { class: 'doux liste-aide' },
        el('li', { text: 'Mêmes colonnes que l\'export Excel, ancienne main courante comprise, du plus ancien au plus récent.' }),
        el('li', { text: 'La partie de l\'application est réécrite à chaque copie : les lignes effacées ici disparaissent aussi là-bas. N\'y tapez rien.' }),
        el('li', { text: 'Les autres onglets, et les lignes déjà présentes au-dessus dans un onglet choisi, ne sont jamais touchés.' }),
        el('li', { text: 'Un besoin réglé part seul dans les anciens signalements si un autre de sa ligne reste à faire ; une ligne rouverte revient.' }),
        el('li', { text: 'Un onglet que vous quittez n\'est plus mis à jour ; rien n\'y est effacé.' }))));
}

// ---------------------------------------------------------------------
// Onglet Soirée : consignes du soir (bandeau sur les téléphones des
// bénévoles) et boutons « passage express ». Jamais de donnée sur une personne.
// ---------------------------------------------------------------------
const DUREES_CONSIGNE = {
  soiree: 'Pour la soirée du… (de midi à midi)',
  matin: 'Jusqu\'à demain matin (8 h)',
  jour: '24 heures',
  semaine: '7 jours',
  toujours: 'Sans limite (jusqu\'à « Terminer »)',
};

/** Midi (heure de l'appareil) du jour 'AAAA-MM-JJ', décalé de `jours`. */
const midiDu = (jour, jours = 0) => { const d = new Date(`${jour}T12:00:00`); d.setDate(d.getDate() + jours); return d; };

/** Début et fin d'une consigne : « Pour la soirée du … » = de midi à midi le lendemain. */
function periodeConsigne(v, maintenant = new Date()) {
  if (v.duree !== 'soiree') return { debut_le: null, fin_le: finConsigne(v.duree, maintenant) };
  const debut = midiDu(v.soiree);
  // soirée déjà commencée : affichée tout de suite (debut_le vide)
  return { debut_le: debut > maintenant ? debut.toISOString() : null, fin_le: midiDu(v.soiree, 1).toISOString() };
}

/** « jeudi 11 décembre » : la soirée d'une consigne prévue. */
const soireeDe = (iso) => jourLisible(iso, { long: true });

function finConsigne(duree, maintenant = new Date()) {
  if (duree === 'toujours') return null;
  if (duree === 'jour') return new Date(maintenant.getTime() + 864e5).toISOString();
  if (duree === 'semaine') return new Date(maintenant.getTime() + 7 * 864e5).toISOString();
  const d = new Date(maintenant);
  d.setHours(8, 0, 0, 0);
  if (d <= maintenant) d.setDate(d.getDate() + 1);
  return d.toISOString();
}

const KITS_EXEMPLES = [
  { libelle: 'Repas + boisson chaude', type: 'visite', dons: ['repas', 'boisson'] },
  { libelle: 'Boisson chaude', type: 'visite', dons: ['boisson'] },
  { libelle: 'Personne absente', type: 'absent', dons: [] },
];
const MAX_KITS = 8;

async function ecrireSoiree(action, bouton, message) {
  if (bouton) bouton.disabled = true;
  const { error } = await action;
  if (error) {
    toast(messageErreur(error), 'erreur');
    if (bouton) bouton.disabled = false;
    return false;
  }
  toast(message, 'ok');
  sobriete.signature = null; // rechargement complet, sans le message « Données à jour »
  await charger();
  return true;
}

function ongletSoiree() {
  const zone = vider($('onglet-soiree'));
  if (etat.soireeIndisponible) {
    zone.append(el('p', { class: 'message erreur', role: 'alert', text: 'Cet onglet a besoin de la mise à jour de la base '
      + '« phase 2 » (Supabase > SQL Editor). Le reste de l\'application fonctionne normalement.' }));
    return;
  }
  const maintenant = new Date().toISOString();
  const enCours = etat.consignes.filter((c) => !c.fin_le || c.fin_le > maintenant);
  const terminees = etat.consignes.filter((c) => c.fin_le && c.fin_le <= maintenant).slice(0, 10);

  // --- Consignes du soir
  const ceSoir = jourLocal(debutSoiree());
  const choixSoiree = el('div', { class: 'choix-soiree' },
    el('label', { for: 's-soiree', text: 'Soirée du' }),
    el('input', { id: 's-soiree', type: 'date', name: 'soiree', value: ceSoir, min: ceSoir, required: true }));
  const formConsigne = el('form', { class: 'formulaire-soiree' },
    el('label', { for: 's-consigne', text: 'Nouvelle consigne (280 caractères au plus)' }),
    el('textarea', { id: 's-consigne', name: 'texte', rows: '3', maxlength: '280', required: true,
      placeholder: 'Ex. Plan grand froid ce soir : proposer le 115 à chacun. Il reste 3 duvets.' }),
    el('label', { for: 's-duree', text: 'Affichée' }),
    el('select', { id: 's-duree', name: 'duree', onchange: (e) => {
      choixSoiree.hidden = e.target.value !== 'soiree';
      choixSoiree.querySelector('input').disabled = choixSoiree.hidden;
    } },
      Object.entries(DUREES_CONSIGNE).map(([v, t]) => el('option', { value: v, text: t }))),
    choixSoiree,
    el('p', { class: 'aide', text: 'Jamais de nom ni d\'information sur une personne : la consigne s\'affiche sur tous les téléphones.' }),
    el('button', { type: 'submit', text: '📣 Publier la consigne' }));
  formConsigne.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = lireFormulaire(formConsigne);
    const texte = (v.texte || '').trim();
    if (!texte) return;
    if (v.duree === 'soiree' && !(v.soiree >= ceSoir)) { toast('Choisissez la soirée (aujourd\'hui ou plus tard).', 'erreur'); return; }
    const { debut_le, fin_le } = periodeConsigne(v);
    await ecrireSoiree(sb.from('consignes').insert({ texte, fin_le, ...(debut_le ? { debut_le } : {}), cree_par: etat.profil.id }),
      e.submitter, debut_le ? `Consigne prévue : elle s'affichera le ${soireeDe(debut_le)} à midi.`
        : 'Consigne publiée : elle s\'affiche sur les téléphones des bénévoles.');
  });
  const ligneConsigne = (c, active) => el('li', { class: 'consigne-admin' },
    c.debut_le > maintenant && el('span', { class: 'etiquette bleu', text: `Prévue pour la soirée du ${soireeDe(c.debut_le)}` }),
    el('p', { class: 'texte-libre', text: c.texte }),
    el('small', { text: [`Écrite ${dateRelative(c.cree_le)} par ${nomCompte(c.cree_par)}`,
      c.fin_le ? `${active ? 'jusqu\'au' : 'terminée le'} ${dateComplete(c.fin_le)}` : 'sans limite'].join(' · ') }),
    el('div', { class: 'rangee-boutons' },
      active && el('button', { type: 'button', class: 'secondaire', text: 'Terminer maintenant',
        onclick: (e) => ecrireSoiree(sb.from('consignes').update({ fin_le: new Date().toISOString() }).eq('id', c.id),
          e.currentTarget, 'Consigne terminée : elle n\'est plus affichée.') }),
      el('button', { type: 'button', class: 'secondaire', text: 'Supprimer', onclick: (e) => {
        if (confirm('Supprimer définitivement cette consigne ?')) {
          ecrireSoiree(sb.from('consignes').delete().eq('id', c.id), e.currentTarget, 'Consigne supprimée.');
        }
      } })));

  // --- Passage express
  const formKit = el('form', { class: 'formulaire-soiree' },
    el('label', { for: 's-kit-libelle', text: 'Nom du bouton (60 caractères au plus)' }),
    el('input', { id: 's-kit-libelle', type: 'text', name: 'libelle', maxlength: '60', required: true, placeholder: 'Ex. Repas + boisson chaude' }),
    el('fieldset', {}, el('legend', { text: 'Rencontre' }),
      Object.entries(TYPES_PASSAGE).map(([v, t]) => el('label', { class: 'inline' },
        el('input', { type: 'radio', name: 'type', value: v, checked: v === 'visite' }), t))),
    el('fieldset', { id: 's-kit-dons' }, el('legend', { text: 'Ce qui est donné (visite seulement)' }),
      donsProposes().map(([v, t]) => el('label', { class: 'inline' },
        el('input', { type: 'checkbox', name: 'dons', value: v }), t))),
    el('button', { type: 'submit', text: '⚡ Ajouter le bouton', disabled: etat.kits.length >= MAX_KITS }));
  const majDons = () => {
    const visite = formKit.querySelector('input[name=type]:checked')?.value === 'visite';
    formKit.querySelector('#s-kit-dons').disabled = !visite;
  };
  formKit.addEventListener('change', majDons);
  formKit.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = lireFormulaire(formKit);
    const libelle = (v.libelle || '').trim();
    if (!libelle) return;
    await ecrireSoiree(sb.from('passages_express').insert({ libelle, type: v.type || 'visite',
      dons: v.type === 'visite' ? (v.dons || []) : [] }), e.submitter, 'Bouton ajouté sur les fiches des bénévoles.');
  });

  zone.append(
    el('article', { class: 'carte-item' },
      el('h3', { text: `📣 Consignes du soir${enCours.length ? ` (${enCours.length} en cours)` : ''}` }),
      el('p', { class: 'doux', text: 'Un bandeau s\'affiche sur la carte des bénévoles jusqu\'à ce qu\'ils touchent « J\'ai lu » ; '
        + 'elles restent ensuite dans leur menu « Consignes du soir ».' }),
      enCours.length ? el('ul', { class: 'liste' }, enCours.map((c) => ligneConsigne(c, true)))
        : el('p', { class: 'vide', text: 'Aucune consigne en cours.' }),
      formConsigne,
      terminees.length > 0 && el('details', { class: 'facultatif' },
        el('summary', { text: `Consignes terminées (${terminees.length} dernières)` }),
        el('ul', { class: 'liste' }, terminees.map((c) => ligneConsigne(c, false))))),
    el('article', { class: 'carte-item' },
      el('h3', { text: '⚡ Passage express' }),
      el('p', { class: 'doux', text: `Boutons préréglés sur la fiche de chaque personne : un toucher envoie le passage (${MAX_KITS} au plus).` }),
      etat.kits.length ? el('ul', { class: 'liste' }, etat.kits.map((k) => el('li', { class: 'kit-admin' },
        el('span', {}, el('strong', { text: k.libelle }), el('br'),
          el('small', { text: [TYPES_PASSAGE[k.type], ...k.dons.map((d) => DONS[d] || d)].join(' · ') })),
        el('button', { type: 'button', class: 'secondaire', text: 'Supprimer', 'aria-label': `Supprimer le bouton ${k.libelle}`,
          onclick: (e) => {
            if (confirm(`Supprimer le bouton « ${k.libelle} » ?`)) {
              ecrireSoiree(sb.from('passages_express').delete().eq('id', k.id), e.currentTarget, 'Bouton supprimé.');
            }
          } }))))
        : el('div', {},
          el('p', { class: 'vide', text: 'Aucun bouton pour le moment.' }),
          el('button', { type: 'button', class: 'secondaire', text: 'Ajouter des exemples (repas + boisson, boisson, absente)',
            onclick: async (e) => {
              // un par un : chacun a sa propre heure de création, qui fixe l'ordre des boutons
              e.currentTarget.disabled = true;
              for (const kit of KITS_EXEMPLES.slice(0, -1)) {
                const { error } = await sb.from('passages_express').insert(kit);
                if (error) { toast(messageErreur(error), 'erreur'); return; }
              }
              await ecrireSoiree(sb.from('passages_express').insert(KITS_EXEMPLES[KITS_EXEMPLES.length - 1]), null, 'Exemples ajoutés.');
            } })),
      etat.kits.length >= MAX_KITS ? el('p', { class: 'aide', text: `${MAX_KITS} boutons au plus : supprimez-en un pour en ajouter.` }) : formKit));
  majDons();
}

// ---------------------------------------------------------------------
// Sur téléphone, la carte prend près de la moitié de l'écran : on peut la masquer
// (choix retenu sur l'appareil) pour laisser toute la place aux listes.
// ---------------------------------------------------------------------
const CLE_CARTE_REDUITE = 'maraudes_admin_carte_reduite';
const carteReduite = () => document.querySelector('.admin-corps').classList.contains('carte-reduite');

function afficherCarteAdmin(visible, retenir = true) {
  document.querySelector('.admin-corps').classList.toggle('carte-reduite', !visible);
  const bouton = $('btn-carte');
  const libelle = visible ? 'Masquer la carte' : 'Afficher la carte';
  bouton.setAttribute('aria-pressed', String(!visible));
  bouton.setAttribute('aria-label', libelle);
  bouton.title = libelle;
  if (visible) carte?.invalidateSize();
  if (retenir) try { localStorage.setItem(CLE_CARTE_REDUITE, visible ? '0' : '1'); } catch { /* non retenu */ }
}

function brancherReductionCarte() {
  let reduite = false;
  try { reduite = localStorage.getItem(CLE_CARTE_REDUITE) === '1'; } catch { /* par défaut : visible */ }
  afficherCarteAdmin(!reduite, false);
  $('btn-carte').addEventListener('click', () => afficherCarteAdmin(carteReduite()));
}

const ONGLETS = ['validation', 'afaire', 'soiree', 'maincourante', 'points', 'bilan', 'comptes', 'donnees', 'sauvegarde', 'parametres'];
/** Onglets réservés aux administrateurs (cachés pour un coordinateur). */
const ONGLETS_ADMIN = ['comptes', 'donnees', 'sauvegarde', 'parametres'];

function ouvrirOnglet(nom) {
  if (!etat.admin && ONGLETS_ADMIN.includes(nom)) nom = 'validation';
  etat.ongletActif = nom;
  if (nom === 'maincourante') mc.charge = null; // ouverture de l'onglet : toujours relue
  if (nom === 'donnees') memoDonnees.clear();
  if (etat.apercuZones && nom !== 'parametres') { etat.apercuZones = null; majZonesAdmin(); } // aperçu d'un réglage abandonné
  document.querySelectorAll('[data-onglet]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.onglet === nom)));
  for (const o of ONGLETS) $(`onglet-${o}`).hidden = o !== nom;
  dessinerOnglet();
}

// Sobriété (formule gratuite de Supabase) : on ne retélécharge tout que si
// l'empreinte des données a changé (ou au moins tous les quarts d'heure).
const sobriete = { signature: null, dernierComplet: 0, signatureRecue: null };
const RECHARGE_COMPLETE = 15 * 60e3;

const demanderSignature = () => sb.rpc('signature_donnees', { p_depuis: debutSoiree().toISOString() });

/** Vrai si rien n'a changé ; sinon, l'empreinte reçue (réutilisée par le rechargement). */
async function rienNaChange() {
  if (!sobriete.signature || Date.now() - sobriete.dernierComplet > RECHARGE_COMPLETE) return false;
  const reponse = await demanderSignature();
  if (reponse.data === 'deconnecte') { await sessionRevoquee(); return true; }
  if (!reponse.error && reponse.data === sobriete.signature) return true;
  sobriete.signatureRecue = reponse;
  return false;
}

/** Relecture complète sans comparer l'empreinte (après une suppression, une fusion, une restauration). */
async function rechargerTout() {
  sobriete.signature = null;
  await charger();
}

/** Un texte en cours de saisie dans l'onglet ouvert : le rechargement automatique ne l'efface pas. */
const saisieEnCours = () => !!document.querySelector(`#onglet-${etat.ongletActif} [data-modifie]`);
const marquerModifie = (e) => { e.currentTarget.dataset.modifie = '1'; };

async function charger(manuel = false, auto = false) {
  try {
    sobriete.signatureRecue = null;
    if (!manuel && await rienNaChange()) return;
    if (manuel) mc.charge = null; // « Mettre à jour » : la main courante est relue aussi
    // l'empreinte déjà demandée par rienNaChange() sert telle quelle ; le suivi des besoins
    // part dès que la liste des besoins arrive, sans attendre le reste
    const signature = sobriete.signatureRecue || demanderSignature();
    const [rSignature, rPoints, [rBesoins, suivis], rCeSoir, rProps, rComptes, rConsignes, rKits, rParametres, rAbsences] = await Promise.all([
      signature,
      sb.from('points').select('*').order('surnom'),
      sb.from('besoins').select('*').eq('statut', 'a_faire').order('signale_le')
        .then(async (rb) => [rb, rb.error ? null : await chargerSuivisBesoins(rb.data.map((b) => b.id))]),
      sb.from('passages').select('point_id, type').gte('fait_le', debutSoiree().toISOString()),
      sb.from('propositions').select('*').eq('statut', 'en_attente').order('propose_le'),
      // e-mails des comptes : administrateurs seulement ; un coordinateur voit les noms (responsables des besoins)
      etat.admin ? sb.rpc('liste_comptes') : sb.from('profils').select('id, nom_affiche, role, cree_le'),
      // toutes les consignes en cours (même anciennes), plus les 30 dernières écrites
      Promise.all([
        sb.from('consignes').select('*').or(`fin_le.is.null,fin_le.gt."${new Date().toISOString()}"`),
        sb.from('consignes').select('*').order('cree_le', { ascending: false }).limit(30),
      ]).then(([enCours, recentes]) => (enCours.error || recentes.error ? (enCours.error ? enCours : recentes)
        : { data: [...new Map([...enCours.data, ...recentes.data].map((c) => [c.id, c])).values()]
          .sort((x, y) => (y.cree_le || '').localeCompare(x.cree_le || '')), error: null })),
      sb.from('passages_express').select('*').order('cree_le'),
      requeteParametres(),
      // absences d'affilée depuis la dernière rencontre (personnes présentes sur la carte)
      sb.rpc('absences_de_suite', { p_min: 1 }),
    ]);
    // appareil déconnecté à distance : tout est effacé
    if (rSignature.data === 'deconnecte') { await sessionRevoquee(); return; }
    for (const r of [rPoints, rBesoins, rCeSoir, rProps, rComptes]) if (r.error) throw r.error;
    etat.parametresIndisponibles = !!rParametres.error;
    if (!rParametres.error) retenirParametres(rParametres.data);
    // tables absentes tant que la mise à jour « phase 2 » n'est pas faite : l'onglet Soirée le dit
    etat.soireeIndisponible = !!(rConsignes.error || rKits.error);
    etat.consignes = rConsignes.data || [];
    etat.kits = rKits.data || [];
    // fonction absente tant que la base n'est pas à jour : rien n'est signalé
    etat.absences = new Map((rAbsences.error ? [] : rAbsences.data || []).map((a) => [a.point_id, a]));
    // rencontrées ce soir (contact, aperçue ; validé ou en attente) : une absence ne compte pas
    const debutSoir = debutSoiree().toISOString();
    const ceSoir = new Set([...rCeSoir.data.filter((x) => x.type !== 'absent').map((x) => x.point_id),
      ...rProps.data.filter((x) => x.type === 'passage' && ['visite', 'apercu'].includes(x.donnees?.passage_type)
        && (x.donnees?.fait_le || x.propose_le || '') >= debutSoir).map((x) => x.point_id)]);
    etat.points = rPoints.data;
    etat.besoins = rBesoins.data;
    etat.suiviIndisponible = !suivis;
    etat.suivisBesoins = suivis || new Map();
    const besoinsParPoint = grouperPar(etat.besoins, 'point_id');
    for (const pt of etat.points) {
      pt.besoinsOuverts = besoinsParPoint.get(pt.id) || [];
      pt.visiteCeSoir = ceSoir.has(pt.id);
    }
    etat.propositions = rProps.data;
    etat.comptes = rComptes.data;
    sobriete.signature = rSignature.error ? null : rSignature.data;
    sobriete.dernierComplet = Date.now();
    dessinerCarte();
    majCompteurs();
    if (!(auto && saisieEnCours())) dessinerOnglet();
    if (manuel) toast('Données à jour.');
  } catch (err) {
    toast(`Chargement impossible : ${messageErreur(err)}`, 'erreur');
  }
}

// Propositions oubliées : en attente depuis plus de 30 jours (pastille, âge affiché, refus groupé)
const JOURS_OUBLI = 30;
const MOTIF_ANCIENNE = `Trop ancienne : plus de ${JOURS_OUBLI} jours sans validation`;
const ancienne = (prop) => Date.now() - new Date(prop.propose_le).getTime() > JOURS_OUBLI * 864e5;

function majCompteurs() {
  const n = etat.propositions.length;
  $('compteur-validation').hidden = !n;
  $('compteur-validation').textContent = n;
  const anciennes = etat.propositions.filter(ancienne).length;
  $('compteur-validation').classList.toggle('retard', anciennes > 0);
  if (anciennes) $('compteur-validation').title = `dont ${anciennes} en attente depuis plus de ${JOURS_OUBLI} jours`;
  else $('compteur-validation').removeAttribute('title');
  // besoins à faire, plus les urgences signalées pas encore validées
  const urgentsEnAttente = besoinsEnAttente().filter((b) => b.urgent);
  const u = etat.besoins.length + urgentsEnAttente.length;
  $('compteur-afaire').hidden = !u;
  $('compteur-afaire').textContent = u;
  const retards = etat.besoins.filter(enRetard).length
    + urgentsEnAttente.filter((b) => heuresDepuis(b.signale_le) > HEURES_RELANCE).length;
  const depassees = etat.besoins.filter(echeanceDepassee).length;
  $('compteur-afaire').classList.toggle('retard', retards + depassees > 0);
  const motifs = [urgentsEnAttente.length && `${nb(urgentsEnAttente.length, 'urgent pas encore validé', 'urgents pas encore validés')}`,
    retards && `${nb(retards, 'urgent', 'urgents')} en attente depuis plus de ${HEURES_RELANCE} h`,
    depassees && `${nb(depassees, 'échéance dépassée', 'échéances dépassées')}`].filter(Boolean);
  if (motifs.length) $('compteur-afaire').title = `dont ${motifs.join(' et ')}`;
  else $('compteur-afaire').removeAttribute('title');
  const c = etat.admin ? etat.comptes.filter((x) => x.role === 'en_attente').length : 0;
  $('compteur-comptes').hidden = !c;
  $('compteur-comptes').textContent = c;
}

function dessinerOnglet() {
  ({ validation: ongletValidation, afaire: ongletAFaire, soiree: ongletSoiree, maincourante: () => ongletMainCourante({ memoire: true }),
    points: ongletPoints,
    bilan: ouvrirBilan, comptes: ongletComptes, donnees: ongletDonnees, sauvegarde: ongletSauvegarde,
    parametres: ongletParametres })[etat.ongletActif]();
}

function ouvrirBilan() {
  import('./bilan.js').then(({ ongletBilan }) => { if (etat.ongletActif === 'bilan') ongletBilan($('onglet-bilan')); })
    .catch((e) => toast(messageErreur(e), 'erreur'));
}

const nomCompte = (id) => (id === MARAUDE_MEDICALE ? NOM_MEDICALE : etat.comptes.find((c) => c.id === id)?.nom_affiche || 'compte supprimé');
/** [« Bruno Martin », « bruno@exemple.fr »] : nom et adresse mail du compte qui a fait la saisie. */
const nomEtMail = (id) => {
  if (id === MARAUDE_MEDICALE) return [NOM_MEDICALE, ''];
  const c = etat.comptes.find((x) => x.id === id);
  return c ? [(c.nom_affiche || '').trim(), c.email || ''] : ['compte supprimé', ''];
};
const pointPar = (id) => etat.points.find((p) => p.id === id);
const libelleBesoin = (b) => `${CATEGORIES_BESOIN[b.categorie] || b.categorie}${b.precisions ? ` — ${b.precisions}` : ''}`;

// ---------------------------------------------------------------------
// Filtres et regroupements des listes sous la carte
// ---------------------------------------------------------------------
const filtrer = (p) => !etat.filtres || correspond(p, etat.filtres);
const urgentPoint = (p) => (p.besoinsOuverts || []).some((b) => b.urgent);
const ordreArr = (c) => (c ? (c.startsWith('75') ? c : `9${c}`) : 'zz'); // Paris, puis 92-94, puis non précisé

/** Rubriques possibles : clé → (élément → { cle, libelle, ordre }). */
const GROUPES = {
  arrondissement: (p) => ({ cle: p.arrondissement || '', ordre: ordreArr(p.arrondissement),
    libelle: ARRONDISSEMENTS[p.arrondissement] || 'Arrondissement non précisé' }),
  type: (p) => ({ cle: p.nature || 'personne', ordre: p.nature === 'spot' ? 2 : 1, libelle: TYPES[p.nature || 'personne'] }),
  visite: (p) => { const c = categorieVisite(p); return { cle: c, ordre: Object.keys(VISITES).indexOf(c), libelle: VISITES[c] }; },
  besoin: (b) => ({ cle: b.categorie, ordre: Object.keys(CATEGORIES_BESOIN).indexOf(b.categorie),
    libelle: CATEGORIES_BESOIN[b.categorie] || b.categorie }),
  responsable: (b) => ({ cle: b.responsable || '', ordre: b.responsable ? `0${sansAccents(nomCompte(b.responsable))}` : 'zz',
    libelle: b.responsable ? nomCompte(b.responsable) : 'Sans responsable' }),
};
const LIBELLES_GROUPES = { arrondissement: 'Arrondissement', type: 'Type', visite: 'Dernière visite', besoin: 'Besoin',
  responsable: 'Responsable', aucun: 'Aucun' };

function lireRegroupement(onglet, defaut) {
  try { return localStorage.getItem(`maraudes_regroupement_${onglet}`) || defaut; } catch { return defaut; }
}

/** Liste « Regrouper par » ; le choix est retenu sur l'appareil. */
function choixRegroupement(onglet, options, actuel) {
  const choix = el('select', { 'aria-label': 'Regrouper par', id: `regrouper-${onglet}`,
    onchange: () => {
      try { localStorage.setItem(`maraudes_regroupement_${onglet}`, choix.value); } catch { /* non retenu */ }
      dessinerOnglet();
    } },
  options.map((o) => el('option', { value: o, text: LIBELLES_GROUPES[o], selected: o === actuel })));
  return el('label', { class: 'regrouper' }, 'Regrouper par ', choix);
}

/**
 * Affiche des éléments par rubriques repliables (« Paris 18e — 7 ») ;
 * `cleDe(item)` choisit le critère (pour un besoin : sa personne ou lui-même).
 */
function afficherParRubriques(zone, items, regroupement, cleDe, carteDe, detailRubrique = () => '') {
  if (regroupement === 'aucun' || !GROUPES[regroupement]) { for (const i of items) zone.append(carteDe(i)); return; }
  const rubriques = new Map();
  for (const i of items) {
    const g = GROUPES[regroupement](cleDe(i));
    if (!rubriques.has(g.cle)) rubriques.set(g.cle, { ...g, items: [] });
    rubriques.get(g.cle).items.push(i);
  }
  const triees = [...rubriques.values()].sort((a, b) => (a.ordre < b.ordre ? -1 : a.ordre > b.ordre ? 1 : 0));
  for (const r of triees) {
    const extra = detailRubrique(r.items);
    zone.append(el('details', { class: 'rubrique', open: true },
      el('summary', {}, el('strong', { text: r.libelle }), ` — ${r.items.length}${extra ? ` (${extra})` : ''}`),
      r.items.map(carteDe)));
  }
}

/** Récapitulatif par arrondissement des points affichés (filtres compris). */
function tableauRecapitulatif(points) {
  const lignes = new Map();
  for (const p of points) {
    const c = p.arrondissement || '';
    if (!lignes.has(c)) lignes.set(c, { c, personnes: 0, lieux: 0, besoins: 0, urgents: 0, anciens: 0 });
    const l = lignes.get(c);
    if (p.nature === 'spot') l.lieux += 1; else l.personnes += 1;
    l.besoins += (p.besoinsOuverts || []).length;
    if (urgentPoint(p)) l.urgents += 1;
    if (p.nature !== 'spot' && ['ancien', 'jamais'].includes(categorieVisite(p))) l.anciens += 1;
  }
  const triees = [...lignes.values()].sort((a, b) => ordreArr(a.c).localeCompare(ordreArr(b.c)));
  const total = triees.reduce((t, l) => ({ personnes: t.personnes + l.personnes, lieux: t.lieux + l.lieux,
    besoins: t.besoins + l.besoins, urgents: t.urgents + l.urgents, anciens: t.anciens + l.anciens }),
  { personnes: 0, lieux: 0, besoins: 0, urgents: 0, anciens: 0 });
  const ligne = (nom, l, cls = '') => el('tr', { class: cls },
    el('td', { text: nom }), ...['personnes', 'lieux', 'besoins', 'urgents', 'anciens'].map((k) => el('td', { text: String(l[k]) })));
  return el('details', { class: 'recapitulatif', open: true },
    el('summary', {}, el('strong', { text: '📊 Récapitulatif par arrondissement' })),
    el('p', { class: 'aide', text: 'Pers. = personnes suivies · Lieux = lieux habituels · Urg. = personnes avec un besoin urgent · '
      + '> 7 j = pas vues depuis plus de 7 jours. Les filtres s\'appliquent.' }),
    el('div', { class: 'tableau-defilant' }, el('table', { class: 'recap' },
      el('tr', {}, [['Arr.', 'Arrondissement'], ['Pers.', 'Personnes suivies'], ['Lieux', 'Lieux habituels'],
        ['Besoins', 'Besoins en cours'], ['Urg.', 'Personnes avec un besoin urgent'], ['> 7 j', 'Pas vues depuis plus de 7 jours']]
        .map(([court, long]) => el('th', { text: court, title: long, 'aria-label': long }))),
      triees.map((l) => ligne(ARRONDISSEMENTS[l.c]?.replace('Paris ', '') || 'Non préc.', l)),
      ligne('Total', total, 'total'))));
}

// ---------------------------------------------------------------------
// Onglet « Main courante » : le tableau des signalements, mêmes colonnes que
// l'ancien formulaire Google (Réponses au formulaire), exportable en Excel.
// Seulement les signalements de personnes : ni passages, ni lieux habituels.
// ---------------------------------------------------------------------
const COLONNES_MAIN_COURANTE = [
  ['Signalé par (nom et prénom)', 24], ['Signalé par (adresse mail)', 30], ['Horodateur', 20], ['Arrondissement', 16], ['Adresse, description du lieu', 40], ['Sexe', 12], ['Âge', 14],
  ['Prénom ou signe particulier', 26], ['Téléphone', 16], ['Action initiée (éventuellement)', 32],
  ['Requête, suite à donner', 32], ['Précisions', 50], ['Statut', 14], ['Réglé', 34], ['Fiche', 60],
];
/**
 * Colonnes affichées et exportées : [titre, largeur] — titres renommés dans les Paramètres, puis
 * les colonnes ajoutées (public.main_courante_copie : CTE affiches, à garder identique).
 * COLONNES_MAIN_COURANTE garde les titres d'origine (lecture de l'ancienne main courante importée).
 */
const colonnesMC = () => [
  ...COLONNES_MAIN_COURANTE.map(([, largeur], i) => [titreColonne(COLONNES_BASE[i][0]), largeur]),
  ...colonnesAjoutees().map((c) => [c.titre, 24]),
];
/** Réponse d'une ligne à une colonne ajoutée : celle du signalement, sinon celle de la fiche (main_courante_copie : idem). */
const valeurColonne = (prop, id) => prop.donnees?.colonnes?.[id] ?? prop.donnees?.colonnes_personne?.[id]
  ?? pointPar(prop.point_id)?.colonnes?.[id] ?? null;
const COL_SIGNALE_PAR = 0; // nom et prénom ; l'adresse mail est dans la colonne suivante
const COL_MAIL = 1;
const COL_STATUT = 12;
const COL_REGLE = 13;
const COL_FICHE = 14;
/** Adresse du site (dossier de carte.html), gardée avec le réglage de la copie Google pour les liens de la feuille. */
const adresseSite = () => new URL('./', location.href).href;
/** Lien vers la fiche d'une personne (public.main_courante_copie : colonne « Fiche », à garder identique). */
const lienFiche = (pointId) => (pointId ? `${adresseSite()}carte.html#point=${pointId}` : '');
const fmtHorodateur = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit',
  year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

// Libellés exacts de l'ancien formulaire Google (cases « Requête, suite à donner »)
const REQUETES_FORMULAIRE = {
  vetements: 'Fournitures, vêtements, duvet...',
  soin: 'Soin secouriste ou médical',
  renseignements: 'Renseignements, suivi',
  autre: 'Autre',
};
// libellés d'avant une correction d'orthographe, encore présents dans l'ancienne main courante
const ANCIENS_LIBELLES = { soin: ['Soins secouriste ou médicaux'], vetements: ['Fourniture vêtement, duvet..'] };

/**
 * Une ligne du tableau, au format des réponses de l'ancien formulaire :
 * horodateur = vraie date, arrondissement = code postal (nombre), textes simples.
 */
function ligneMainCourante(prop, ligne = lignesDuSignalement(prop)[0]) {
  const d = donneesSignalement(prop);
  const besoins = ligne.besoins;
  const statutChoisi = etat.suivis?.get(cleSuivi(prop.id, ligne.cle)) || '';
  const action = d.passage_type === 'visite' ? (d.dons || []).map((x) => DONS[x] || x).join(', ') : '';
  // Comme Google Forms : pour « Autre », la requête contient le texte tapé (pas le mot « Autre »)
  const autreTexte = (b) => b.categorie === 'autre' && b.precisions;
  const precisions = [
    ...besoins.filter((b) => b.precisions && !autreTexte(b)).map((b) => `${b.urgent ? 'URGENT : ' : ''}${b.precisions}`),
    ...besoins.filter((b) => autreTexte(b) && b.urgent).map(() => 'URGENT : Autre'),
    ...besoins.filter((b) => b.urgent && !b.precisions).map((b) => `URGENT : ${REQUETES_FORMULAIRE[b.categorie] || b.categorie}`),
    typeof d.besoins === 'string' && d.besoins, // ancienne application
    d.note,
  ].filter(Boolean).join(' ; ');
  const arrondissement = /^\d+$/.test(d.arrondissement || '') ? Number(d.arrondissement) : null;
  return [
    ...nomEtMail(prop.propose_par),
    { date: new Date(d.fait_le || prop.propose_le) },
    arrondissement,
    [d.adresse, d.description].filter(Boolean).join(', '),
    SEXES[d.sexe] || 'Non précisé',
    libelleAge(d.age) || 'Non précisé',
    d.surnom || '',
    d.telephone || '',
    action,
    besoins.length ? besoins.map((b) => autreTexte(b) || REQUETES_FORMULAIRE[b.categorie] || b.categorie).join(', ')
      : 'Aucun besoin identifié',
    precisions,
    statutChoisi || statutMainCourante(prop.statut, ligne.cle),
    texteRegle(prop, mc.reglements.get(prop.id) || [], ligne),
    lienFiche(prop.point_id),
    ...colonnesAjoutees().map((c) => texteColonne(valeurColonne(prop, c.id))),
  ];
}

// Colonne « Réglé » : où en sont les besoins de la ligne (public.main_courante_copie : à garder identique)
const CATEGORIES_COURTES = { vetements: 'Vêtements', soin: 'Soins', renseignements: 'Renseignements', autre: 'Autre' };
const TYPES_REGLEMENT = { visite: 'visite', apercu: 'aperçu', absent: 'passage' };
const fmtJour = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' });

/**
 * Ligne rangée dans les « Anciens signalements » (sous le tableau, et dans un onglet à part de la feuille
 * Google) : sa colonne « Réglé » contient « Réglé » ou « Clos » et plus aucun « À faire » (un besoin de la ligne
 * encore à faire la garde dans la main courante) (copier-main-courante : ANCIEN, même règle).
 */
const estAncienSignalement = (cellules) => {
  const t = String(cellules[COL_REGLE] ?? '');
  return /Réglé|Clos/.test(t) && !/À faire/.test(t);
};

/**
 * « Réglé le 05/12/2026 (visite, Bruno) », « Clos le … (départ) », « Clos le … car personne absente »,
 * « À faire » ; un texte par besoin s'ils diffèrent.
 */
function texteRegle(prop, besoins, ligne = lignesDuSignalement(prop)[0]) {
  // besoins de cette ligne seulement (saisie de l'ancienne application : tous)
  const siens = ligne.besoins.length
    ? besoins.filter((b) => cleLigneDuBesoin(prop, b.categorie) === ligne.cle && estTermine(b) === !!ligne.termine)
    : besoins;
  if (!siens.length) return '';
  const ordre = ligne.besoins.map((b) => b.categorie);
  const rang = (b) => (ordre.includes(b.categorie) ? ordre.indexOf(b.categorie) + 1 : 99);
  const comparer = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  const tries = [...siens].sort((a, b) => rang(a) - rang(b)
    || comparer(new Date(a.signale_le).getTime(), new Date(b.signale_le).getTime()) || comparer(a.categorie, b.categorie));
  const date = (t) => (t ? ` le ${fmtJour.format(new Date(t))}` : '');
  const textes = tries.map((b) => {
    if (b.statut === 'regle') {
      return `Réglé${date(b.regle_le)} (${b.passage
        ? `${TYPES_REGLEMENT[b.passage.type] || b.passage.type}, ${nomCompte(b.passage.fait_par)}`
        : `sans passage${b.regle_par ? `, ${nomCompte(b.regle_par)}` : ''}`})`;
    }
    if (b.statut === 'clos' && b.clos_absent) {
      // qui était passé : le bénévole du passage « absent » (sinon celui qui a clos)
      const qui = b.passage ? b.passage.fait_par : b.regle_par;
      return `Clos${date(b.regle_le)} car personne absente${qui ? ` (${nomCompte(qui)})` : ''}`;
    }
    if (b.statut === 'clos') return `Clos${date(b.regle_le)} (départ)`;
    return 'À faire';
  });
  if (textes.every((t) => t === textes[0])) return textes[0];
  return tries.map((b, i) => `${CATEGORIES_COURTES[b.categorie] || b.categorie} : ${textes[i]}`).join(' ; ');
}

// ---------------------------------------------------------------------
// Lignes d'un signalement (public.main_courante_copie : même règle, à garder identique) :
// le besoin de soins sur sa propre ligne ; les autres besoins ensemble (ligne commune),
// sauf ceux qu'un administrateur ou un coordinateur a mis sur leur propre ligne
// (« ✂ Scinder » : une ligne de suivi_signalements à leur catégorie ; « Regrouper » l'efface).
// Chaque ligne a son statut (suivi_signalements, clé = catégorie de la ligne, '' = ligne commune).
// ---------------------------------------------------------------------
const cleSuivi = (propositionId, cle) => `${propositionId}|${cle || ''}`;

/** Ligne d'un besoin de ce signalement : 'soin', sa catégorie s'il a été scindé, sinon '' (ligne commune). */
const cleLigneDuBesoin = (prop, categorie) => (categorie === 'soin' ? 'soin'
  : etat.suivis?.has(cleSuivi(prop.id, categorie)) ? categorie : '');

/** Besoin réglé ou clos (personne partie, ou absente lors du passage). */
const estTermine = (b) => b.statut === 'regle' || b.statut === 'clos';

/** Ce besoin de la saisie est-il terminé (réglé ou clos) ? Selon les besoins lus avec la main courante. */
const besoinTermine = (prop, categorie) => (mc.reglements?.get(prop.id) || [])
  .some((b) => b.categorie === categorie && estTermine(b));

/**
 * [{ cle, termine, besoins, premier }] dans l'ordre de la saisie ; une seule ligne sans besoins_nouveaux
 * (ancienne application). Sur une même ligne, les besoins terminés (réglés ou clos) sont séparés de ceux
 * encore à faire : deux lignes, l'une rangée dans les « Anciens signalements », l'autre dans le tableau.
 */
function lignesDuSignalement(prop) {
  const besoins = donneesSignalement(prop).besoins_nouveaux || [];
  if (!besoins.length) return [{ cle: '', termine: false, besoins: [], premier: 0 }];
  const lignes = new Map();
  besoins.forEach((b, i) => {
    const cle = cleLigneDuBesoin(prop, b.categorie);
    const termine = besoinTermine(prop, b.categorie);
    const k = `${cle}|${termine}`;
    if (!lignes.has(k)) lignes.set(k, { cle, termine, besoins: [], premier: i + 1 });
    lignes.get(k).besoins.push(b);
  });
  return [...lignes.values()];
}

/**
 * Statut proposé : « MÉDICAL » pour la ligne des soins, sinon « SOCIAL » ;
 * « EN ATTENTE » tant que l'admin n'a pas validé.
 */
function statutMainCourante(statut, cleLigne) {
  if (statut === 'en_attente') return 'EN ATTENTE';
  return cleLigne === 'soin' ? 'MÉDICAL' : 'SOCIAL';
}

/**
 * Anciens statuts longs en texte court : « MARAUDE SOCIALE » → « SOCIAL », « MARAUDE MÉDICALE »
 * (ou MEDICALE) → « MÉDICAL » ; seulement la cellule entière, tout autre texte rendu tel quel
 * (schema.sql : _statut_court, à garder identique).
 */
function statutCourt(v) {
  if (typeof v !== 'string') return v;
  if (/^[ \t\r\n]*maraude[ \t\r\n]+sociale[ \t\r\n]*$/i.test(v)) return 'SOCIAL';
  if (/^[ \t\r\n]*maraude[ \t\r\n]+m[eéèêEÉÈÊ]dicale[ \t\r\n]*$/i.test(v)) return 'MÉDICAL';
  return v;
}

/** Texte affiché dans le tableau de l'admin pour une cellule. */
const texteCellule = (v) => (v && v.date instanceof Date ? fmtHorodateur.format(v.date).replace(',', '') : (v ?? ''));

// Période, recherche, tri et présentation. Seule la période est demandée au
// serveur (sobriété : pas tout l'historique à chaque ouverture) ; recherche et
// tri se font sur l'appareil. Tout est filtré sur l'horodateur (date de la rencontre).
const PERIODES_MAIN_COURANTE = { 31: '1 mois', 92: '3 mois', 366: '12 mois', tout: 'Tout', dates: 'Du … au …' };
const COL_HORODATEUR = 2;
const mc = {
  periode: '92',
  du: '', // dates choisies, 'AAAA-MM-JJ'
  au: '',
  recherche: '',
  tri: { col: COL_HORODATEUR, asc: false }, // du plus récent au plus ancien
  vue: 'tableau', // toujours le tableau à l'ouverture ; 'fiches' si l'administrateur le choisit
  signalements: [],
  reglements: new Map(), // besoins de chaque ligne (proposition_id → besoins, avec le passage qui les a réglés)
  parents: new Map(), // signalements de la période, pour les visites notées avant leur validation
  archive: [],        // lignes de l'ancienne main courante (Google Sheet importé) sur la période
  archiveInfo: null,  // { total, du, au } ou { indisponible: true }
  avecArchive: (() => { try { return localStorage.getItem('maraudes_mc_archive') !== 'non'; } catch { return true; } })(),
  archiveOuverte: false,
  anciensOuverts: true, // section « Anciens signalements » dépliée (d'office ; repliable)
  charge: null,       // { cle, signature, le } : ce qui a été reçu, pour ne pas tout retélécharger
};
const FRAICHEUR_MAIN_COURANTE = 2 * 60e3; // comme le rechargement automatique

/** Bornes de la période choisie (dates locales), ou null si « Tout ». */
function bornesPeriode() {
  if (mc.periode === 'tout') return { du: null, au: null };
  if (mc.periode === 'dates') {
    return { du: mc.du ? new Date(`${mc.du}T00:00`) : null, au: mc.au ? new Date(`${mc.au}T23:59:59.999`) : null };
  }
  return { du: new Date(Date.now() - Number(mc.periode) * 864e5), au: null };
}

const quandSignalement = (p) => new Date(p.donnees?.fait_le || p.propose_le);

/**
 * Un signalement = une saisie qui signale au moins un besoin : nouvelle
 * personne, besoin ou passage d'une personne déjà sur la carte. Sans besoin,
 * c'est un simple passage (ou un lieu habituel) : pas de ligne.
 */
const estSignalement = (p) => p.statut !== 'refusee' && p.donnees?.nature !== 'spot'
  && ((p.donnees?.besoins_nouveaux || []).length > 0 || (typeof p.donnees?.besoins === 'string' && !!p.donnees.besoins.trim()));

/**
 * Contenu d'une ligne : pour une personne déjà sur la carte, le lieu et la
 * personne viennent de sa fiche (telle qu'elle est aujourd'hui).
 */
function donneesSignalement(prop) {
  const d = prop.donnees || {};
  if (prop.type === 'nouveau_point') return d;
  const p = pointPar(prop.point_id) || mc.parents.get(prop.signalement_id)?.donnees || {};
  const fiche = Object.fromEntries(['adresse', 'description', 'arrondissement', 'sexe', 'age', 'surnom', 'telephone']
    .map((k) => [k, p[k] || '']));
  return { ...fiche, ...d };
}

/** Toutes les lignes d'une requête, par pages de 1 000. */
async function toutesLesLignes(requete, ordre = 'propose_le') {
  const lignes = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await requete().order(ordre, { ascending: false }).range(debut, debut + 999);
    if (error) throw error;
    lignes.push(...data);
    if (data.length < 1000) return lignes;
  }
}

async function chargerMainCourante() {
  // une rencontre est toujours saisie après avoir eu lieu : propose_le ≥ horodateur
  const { du, au } = bornesPeriode();
  const depuis = (r) => (du ? r.gte('propose_le', du.toISOString()) : r);
  // statuts posés par un administrateur ou un coordinateur, demandés en même temps
  const statuts = sb.from('suivi_signalements').select('proposition_id, categorie, statut');
  // besoins des lignes (colonne « Réglé ») : datés comme leur signalement, avec le passage qui les a réglés
  const besoinsDepuis = (r) => (du ? r.gte('signale_le', du.toISOString()) : r);
  const [nouveaux, suites, besoins] = await Promise.all([
    toutesLesLignes(() => depuis(sb.from('propositions').select('*').eq('type', 'nouveau_point'))),
    // passages et besoins : seulement ceux qui signalent un besoin (sobriété : pas tous les passages)
    toutesLesLignes(() => depuis(sb.from('propositions').select('*').in('type', ['passage', 'besoin'])
      .neq('donnees->>besoins_nouveaux', '[]'))),
    toutesLesLignes(() => besoinsDepuis(sb.from('besoins')
      .select('proposition_id, categorie, statut, clos_absent, signale_le, regle_le, regle_par, passage:passages!regle_passage_id(type, fait_par)')
      .not('proposition_id', 'is', null)), 'signale_le'),
  ]);
  const lignes = [...nouveaux, ...suites];
  mc.parents = new Map(nouveaux.map((n) => [n.id, n]));
  mc.reglements = grouperPar(besoins, 'proposition_id');
  const { data: suivis, error } = await statuts;
  if (error) throw error;
  etat.suivis = new Map((suivis || []).map((x) => [cleSuivi(x.proposition_id, x.categorie), statutCourt(x.statut)]));
  // refusés exclus
  return lignes.filter(estSignalement)
    .filter((p) => { const q = quandSignalement(p); return (!du || q >= du) && (!au || q <= au); });
}

/**
 * Statut modifiable par l'administrateur (enregistré aussitôt). Le statut proposé
 * (pas encore écrit) est en italique ; le retaper tel quel l'enregistre aussi.
 */
function champStatut(prop, l, ligne) {
  const cle = cleSuivi(prop.id, l.cle);
  const valeurAuto = statutMainCourante(prop.statut, l.cle);
  const champ = el('input', { type: 'text', list: 'statuts-main-courante', maxlength: 60,
    class: `statut-main-courante${etat.suivis.get(cle) ? '' : ' statut-auto'}`,
    value: ligne[COL_STATUT], 'aria-label': 'Statut (modifiable)', title: 'Choisissez ou tapez un statut ; vide = automatique' });
  let tape = false;
  const enregistrer = async () => {
    tape = false;
    const statut = statutCourt(champ.value.trim().toUpperCase());
    const { error } = await sb.from('suivi_signalements').upsert({ proposition_id: prop.id, categorie: l.cle, statut,
      modifie_le: new Date().toISOString(), modifie_par: etat.profil.id }, { onConflict: 'proposition_id,categorie' });
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    etat.suivis.set(cle, statut);
    ligne[COL_STATUT] = statut || valeurAuto;
    champ.value = ligne[COL_STATUT];
    champ.classList.toggle('statut-auto', !statut);
    toast('Statut enregistré.', 'ok');
  };
  champ.addEventListener('input', () => { tape = true; });
  champ.addEventListener('change', enregistrer);
  // valeur retapée à l'identique : pas d'événement « change », on enregistre en quittant le champ
  champ.addEventListener('blur', () => { if (tape) enregistrer(); });
  return champ;
}

/**
 * `memoire` : redessin après un filtre ou un rechargement automatique ; les lignes déjà
 * reçues servent si la période et l'empreinte des données n'ont pas changé depuis moins
 * de 2 minutes. Sinon (ouverture de l'onglet, période, archive…), tout est relu.
 */
async function ongletMainCourante({ memoire = false } = {}) {
  const zone = $('onglet-maincourante');
  const cle = [mc.periode, mc.du, mc.au, mc.avecArchive].join('|');
  const frais = memoire && mc.charge && mc.charge.cle === cle && mc.charge.signature === sobriete.signature
    && Date.now() - mc.charge.le < FRAICHEUR_MAIN_COURANTE;
  if (!frais) {
    vider(zone).append(el('p', { class: 'vide', text: 'Chargement…' }));
    try {
      const [lignes] = await Promise.all([
        chargerMainCourante(),
        chargerArchive(),
        etat.admin && !etat.copieGoogle ? chargerCopieGoogle() : null,
      ]);
      mc.signalements = lignes;
      mc.charge = { cle, signature: sobriete.signature, le: Date.now() };
    } catch (err) {
      mc.charge = null;
      vider(zone).append(el('p', { class: 'message erreur', text: messageErreur(err) }));
      return;
    }
  }
  if (etat.ongletActif !== 'maincourante') return;
  const resultats = el('div', { id: 'resultats-main-courante' });
  const feuille = etat.copieGoogle?.reglage?.feuille;
  vider(zone).append(
    // en tête : la feuille Google où la main courante est recopiée (administrateurs, si elle est réglée)
    feuille && el('a', { class: 'bouton secondaire', id: 'lien-feuille-google', href: lienFeuilleGoogle(feuille),
      target: '_blank', rel: 'noopener noreferrer', text: '📄 Ouvrir la feuille Google Sheets' }),
    reglagesMainCourante(resultats), resultats,
    el('datalist', { id: 'statuts-main-courante' },
      ['SOCIAL', 'MÉDICAL', 'TRANSMISE', 'EN ATTENTE'].map((v) => el('option', { value: v }))),
    blocArchive());
  afficherMainCourante(resultats);
}

/** Période (du… au…), recherche, tri, fiches ou tableau. */
function reglagesMainCourante(resultats) {
  const recharger = () => ongletMainCourante();
  const dates = el('div', { class: 'dates-main-courante', hidden: mc.periode !== 'dates' },
    el('label', {}, 'Du', el('input', { type: 'date', id: 'mc-du', value: mc.du, max: jourLocal(new Date()),
      onchange: (e) => { mc.du = e.target.value; recharger(); } })),
    el('label', {}, 'Au', el('input', { type: 'date', id: 'mc-au', value: mc.au, max: jourLocal(new Date()),
      onchange: (e) => { mc.au = e.target.value; recharger(); } })));
  const periode = el('select', { id: 'periode-main-courante', onchange: (e) => {
    mc.periode = e.target.value;
    if (mc.periode === 'dates' && !mc.du) {
      mc.du = jourLocal(new Date(Date.now() - 31 * 864e5));
      mc.au = jourLocal(new Date());
    }
    recharger();
  } }, Object.entries(PERIODES_MAIN_COURANTE).map(([v, lib]) => el('option', { value: v, text: lib, selected: v === mc.periode })));

  const recherche = el('input', { type: 'search', id: 'recherche-main-courante', value: mc.recherche,
    placeholder: 'Chercher (prénom, adresse, téléphone…)', 'aria-label': 'Chercher dans la main courante' });
  recherche.addEventListener('input', () => { mc.recherche = recherche.value; afficherMainCourante(resultats); });

  const colonne = el('select', { id: 'tri-main-courante', 'aria-label': 'Trier par',
    onchange: (e) => { mc.tri = { col: Number(e.target.value), asc: Number(e.target.value) !== COL_HORODATEUR }; afficherMainCourante(resultats); } },
  colonnesMC().map(([t], i) => el('option', { value: i, text: t, selected: i === mc.tri.col })));
  const ordre = el('button', { type: 'button', class: 'secondaire', id: 'ordre-main-courante',
    onclick: () => { mc.tri.asc = !mc.tri.asc; afficherMainCourante(resultats); } });

  const choixVue = (vue, texte) => el('button', { type: 'button', id: `vue-${vue}`, 'aria-pressed': String(mc.vue === vue),
    text: texte, onclick: () => {
      mc.vue = vue;
      for (const b of document.querySelectorAll('.choix-vue button')) b.setAttribute('aria-pressed', String(b.id === `vue-${vue}`));
      afficherMainCourante(resultats);
    } });

  return el('div', { class: 'reglages-main-courante' },
    el('div', { class: 'ligne-reglages' },
      el('label', { class: 'regrouper' }, 'Période', periode),
      el('div', { class: 'choix-vue', role: 'group', 'aria-label': 'Présentation' },
        choixVue('tableau', 'Tableau'), choixVue('fiches', 'Fiches'))),
    dates,
    recherche,
    el('div', { class: 'ligne-reglages' }, el('label', { class: 'regrouper' }, 'Trier par', colonne), ordre));
}

/** Clé de tri d'une cellule : date, nombre ou texte ; une case vide va toujours à la fin. */
const cleTri = (v) => (v && v.date instanceof Date ? v.date.getTime() : typeof v === 'number' ? v : String(v ?? '').trim());

function trierLignes(lignes) {
  const { col, asc } = mc.tri;
  return lignes.sort((a, b) => {
    const x = cleTri(a.cellules[col]);
    const y = cleTri(b.cellules[col]);
    if ((x === '') !== (y === '')) return x === '' ? 1 : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y
      : String(x).localeCompare(String(y), 'fr', { sensitivity: 'base', numeric: true });
    return asc ? c : -c;
  });
}

function trierPar(col, resultats) {
  mc.tri = mc.tri.col === col ? { col, asc: !mc.tri.asc } : { col, asc: col !== COL_HORODATEUR };
  afficherMainCourante(resultats);
}

function afficherMainCourante(resultats) {
  const f = etat.filtres;
  // filtres de la carte : arrondissements et besoins (les autres rubriques ne concernent pas un signalement)
  const garde = (donnees) => !f || correspond(pointDepuisAttente({ donnees }), { ...f, vuDepuis: null, types: [], visite: [], pasVueCeSoir: false });
  const sources = [
    // une ligne par groupe de besoins (soins à part, besoins scindés à part)
    ...mc.signalements.flatMap((prop) => {
      const d = donneesSignalement(prop);
      return lignesDuSignalement(prop).map((ligne) => ({ prop, ligne, arrondissement: d.arrondissement || '',
        categories: [...new Set(ligne.besoins.map((b) => b.categorie))] }));
    }),
    ...mc.archive.map((a) => {
      const req = a.donnees?.['Requête, suite à donner'] || '';
      return { archive: a, arrondissement: codeArrondissement(a.donnees?.Arrondissement), categories: categoriesArchive(req) };
    }),
  ];
  const filtres = sources.filter((x) => garde({ arrondissement: x.arrondissement,
    besoins_nouveaux: x.categories.map((categorie) => ({ categorie })) }));
  const toutes = filtres.map((x) => ({ ...x,
    cellules: x.prop ? ligneMainCourante(x.prop, x.ligne) : ligneArchive(x.archive) }));
  const mots = sansAccents(mc.recherche.trim()).split(/\s+/).filter(Boolean);
  const lignes = trierLignes(toutes.filter((l) => {
    if (!mots.length) return true;
    const texte = sansAccents(l.cellules.map((v) => texteCellule(v)).join(' '));
    return mots.every((m) => texte.includes(m));
  }));

  // libellé du bouton d'ordre et de la liste « Trier par »
  const { col, asc } = mc.tri;
  const ordre = $('ordre-main-courante');
  if (ordre) {
    ordre.textContent = col === COL_HORODATEUR ? (asc ? '↑ Plus ancien' : '↓ Plus récent') : (asc ? '↑ A → Z' : '↓ Z → A');
    ordre.title = 'Inverser l\'ordre';
    $('tri-main-courante').value = String(col);
  }

  const masques = sources.length - filtres.length;
  const anciennes = lignes.filter((l) => l.archive).length;
  // réglés ou clos : rangés dans la section « Anciens signalements », sous le tableau
  const reglees = lignes.filter((l) => estAncienSignalement(l.cellules));
  const enCours = lignes.filter((l) => !estAncienSignalement(l.cellules));
  const resume = (mots.length
    ? `${nb(lignes.length, 'ligne')} sur ${toutes.length} ${lignes.length > 1 ? 'correspondent' : 'correspond'} à la recherche`
    : nb(lignes.length, 'ligne'))
    + (anciennes ? `, dont ${anciennes} de l'ancienne main courante` : '')
    + (reglees.length ? ` ; ${nb(reglees.length, 'réglé ou clos', 'réglés ou clos')}, en bas dans « Anciens signalements »` : '')
    + (masques ? ` (${nb(masques, 'autre masqué', 'autres masqués')} par les filtres de la carte)` : '')
    + '. Une ligne par saisie qui signale un besoin (les soins toujours sur leur propre ligne) ; '
    + 'les passages sans besoin et les lieux habituels n\'y figurent pas.';
  const vide = mots.length ? `Aucun signalement ne correspond à « ${mc.recherche.trim()} ».`
    : masques ? 'Aucun signalement : les filtres de la carte les masquent tous.'
      : 'Aucun signalement sur cette période.';

  const presentation = (l) => (mc.vue === 'fiches' ? fichesMainCourante(l) : tableauMainCourante(l, resultats));
  vider(resultats).append(
    el('p', { class: 'doux', id: 'resume-main-courante', text: resume }),
    etat.admin && el('div', { class: 'rangee-boutons' },
      el('button', { id: 'btn-excel-main-courante', disabled: !lignes.length,
        text: `⬇ Télécharger en Excel (${nb(lignes.length, 'ligne')})`,
        onclick: () => exporterMainCourante(lignes, { recherche: mots.length > 0, filtres: masques > 0 }) }),
      etat.copieGoogle?.reglage?.feuille && el('button', { id: 'btn-copier-google-mc', class: 'secondaire',
        text: '↗ Copier vers Google Sheets', title: 'Toute la main courante (sans tenir compte de la période ni de la recherche)',
        onclick: (ev) => copierVersGoogle(ev.currentTarget) })),
    !lignes.length ? el('p', { class: 'vide', id: 'vide-main-courante', text: vide })
      : !enCours.length ? el('p', { class: 'vide', id: 'vide-main-courante', text: 'Aucun signalement en cours : tous sont réglés ou clos.' })
        : presentation(enCours),
    reglees.length > 0 && sectionAnciens(reglees, presentation));
}

/** Section repliable sous le tableau : signalements terminés (estAncienSignalement). */
function sectionAnciens(lignes, presentation) {
  const bloc = el('details', { class: 'carte-item anciens-signalements', id: 'anciens-signalements', open: mc.anciensOuverts },
    el('summary', { text: `🗂 Anciens signalements (${lignes.length})`, onclick: () => { mc.anciensOuverts = !bloc.open; } }),
    el('p', { class: 'aide', text: 'Signalements dont la colonne « Réglé » contient « Réglé » ou « Clos », et plus aucun « À faire ». '
      + 'Une ligne rouverte (personne revenue, besoin remis à faire) remonte d\'elle-même dans le tableau.' }),
    presentation(lignes));
  return bloc;
}

function tableauMainCourante(lignes, resultats) {
  const { col, asc } = mc.tri;
  return el('div', { class: 'tableau-defilant tableau-main-courante' },
    el('table', { class: 'main-courante' },
      el('thead', {}, el('tr', {}, colonnesMC().map(([t], i) => el('th', {
        'aria-sort': i === col ? (asc ? 'ascending' : 'descending') : false },
      el('button', { type: 'button', class: 'tri-colonne', text: t, title: `Trier par « ${t} »`,
        onclick: () => trierPar(i, resultats) }))))),
      el('tbody', {}, lignes.map(({ prop, ligne, cellules }) => el('tr', { class: prop ? '' : 'ligne-archive' },
        cellules.map((v, i) => {
          if (i === COL_STATUT) {
            return el('td', {}, prop ? [champStatut(prop, ligne, cellules), boutonScinder(prop, ligne),
              boutonRegrouper(prop, ligne), boutonCorrigerLigne(prop), boutonAuteur(prop), boutonSupprimerLigne(prop, ligne, cellules)]
              : statutArchive(cellules));
          }
          if (i === COL_FICHE) return el('td', {}, celluleFiche(v));
          if (i === COL_SIGNALE_PAR && boutonAuteur(prop)) {
            return el('td', { class: 'cellule-auteur' }, el('div', { text: String(texteCellule(v)) }), boutonAuteur(prop));
          }
          return i === COL_HORODATEUR && prop ? el('td', {}, String(texteCellule(v)), mentionCorrigee(prop))
            : el('td', { text: String(texteCellule(v)) });
        }))))));
}

/** Colonne « Fiche » : lien qui ouvre la fiche de la personne sur la carte (nouvel onglet). */
const celluleFiche = (url) => (/^https?:\/\/.+carte\.html#point=[0-9a-f-]{36}$/.test(String(url || ''))
  ? el('a', { href: url, target: '_blank', rel: 'noopener', class: 'lien-fiche', text: '🔗 Fiche' }) : '');

/** Présentation en fiches (au choix) : une fiche par signalement, sans défilement horizontal. */
function fichesMainCourante(lignes) {
  const champ = (libelle, valeur) => {
    const t = String(texteCellule(valeur) ?? '').trim();
    return t && el('div', { class: 'champ-fiche' }, el('span', { class: 'libelle', text: `${libelle} : ` }), t);
  };
  const precise = (v) => v && v !== 'Non précisé';
  // libellé court, ou titre choisi dans les Paramètres si la colonne a été renommée
  const nom = (cle, court) => (PARAMETRES.colonnes_main_courante.titres[cle] ? titreColonne(cle) : court);
  const ajoutees = colonnesAjoutees();
  return el('div', { class: 'fiches-main-courante' }, lignes.map(({ prop, ligne, cellules: c }) => el('article', {
    class: `carte-item fiche-main-courante${prop ? '' : ' ligne-archive'}` },
    el('div', { class: 'titre', text: c[7] || 'Sans prénom ni signe particulier' }),
    el('div', { class: 'meta', text: [texteCellule(c[COL_HORODATEUR]), c[3] && String(c[3])].filter(Boolean).join(' · ') }),
    mentionCorrigee(prop),
    champ(nom('adresse', 'Lieu'), c[4]),
    champ('Sexe, âge', [c[5], c[6]].filter(precise).join(', ')),
    champ(nom('telephone', 'Téléphone'), c[8]),
    champ(nom('action', 'Action initiée'), c[9]),
    champ(nom('requete', 'Requête'), c[10]),
    champ(nom('precisions', 'Précisions'), c[11]),
    ajoutees.map((col, i) => champ(col.titre, c[COLONNES_MAIN_COURANTE.length + i])),
    champ(nom('signale_par', 'Signalé par'), c[COL_SIGNALE_PAR]),
    champ(nom('mail', 'Adresse mail'), c[COL_MAIL]),
    boutonAuteur(prop),
    prop ? el('label', { class: 'champ-fiche statut-fiche' }, el('span', { class: 'libelle', text: `${titreColonne('statut')} : ` }), champStatut(prop, ligne, c))
      : el('div', { class: 'champ-fiche statut-fiche' }, el('span', { class: 'libelle', text: `${titreColonne('statut')} : ` }), statutArchive(c)),
    champ(titreColonne('regle'), c[COL_REGLE]),
    c[COL_FICHE] && el('div', { class: 'champ-fiche' }, celluleFiche(c[COL_FICHE])),
    prop && el('div', { class: 'actions-fiche-mc' }, boutonScinder(prop, ligne), boutonRegrouper(prop, ligne),
      boutonCorrigerLigne(prop), boutonAuteur(prop), boutonSupprimerLigne(prop, ligne, c)))));
}

async function exporterMainCourante(lignes, { recherche = false, filtres = false } = {}) {
  if (!confirm('Ce fichier contient des données personnelles (dont téléphone et besoins de soins). '
    + 'Rangez-le dans un endroit protégé et ne le partagez pas. Continuer ?')) return;
  let classeurExcelFeuilles;
  try { ({ classeurExcelFeuilles } = await import('./xlsx.js')); } catch (e) { toast(messageErreur(e), 'erreur'); return; }
  const classeur = classeurExcelFeuilles([
    { nom: 'Main courante', lignes: [colonnesMC().map(([t]) => t), ...lignes.map((l) => l.cellules)],
      largeurs: colonnesMC().map(([, l]) => l) },
    syntheseMainCourante(lignes, { recherche, filtres }),
  ]);
  telecharger(`main-courante-${horodatage()}.xlsx`, classeur, classeur.type);
}

const jourSeul = (d) => (d ? new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) : '');

/**
 * Feuille « Synthèse » : nombre de signalements par arrondissement et par
 * requête (vêtements, soins…), avec les totaux. Un signalement qui porte sur
 * plusieurs requêtes compte dans chacune ; la dernière colonne le compte une fois.
 */
function syntheseMainCourante(lignes, { recherche, filtres }) {
  const requetes = [...Object.keys(REQUETES_FORMULAIRE), 'aucun'];
  const libelles = { ...REQUETES_FORMULAIRE, aucun: 'Aucun besoin identifié' };
  const rubriques = new Map();
  // un signalement sur plusieurs lignes (soins à part, besoin scindé) : compté une fois, avec toutes ses requêtes
  const parSignalement = new Map();
  for (const l of lignes) {
    const cle = l.prop ? l.prop.id : l;
    const deja = parSignalement.get(cle);
    if (deja) deja.categories = [...new Set([...deja.categories, ...l.categories])];
    else parSignalement.set(cle, { ...l });
  }
  const signalements = [...parSignalement.values()];
  for (const l of signalements) {
    const brut = l.archive ? String(l.archive.donnees?.Arrondissement || '').trim() : '';
    const cle = l.arrondissement || (brut ? `autre:${brut}` : '');
    if (!rubriques.has(cle)) {
      rubriques.set(cle, { libelle: ARRONDISSEMENTS[l.arrondissement] || brut || 'Non précisé',
        ordre: l.arrondissement ? ordreArr(l.arrondissement) : brut ? `zy${brut}` : 'zz', compte: {}, total: 0 });
    }
    const r = rubriques.get(cle);
    r.total += 1;
    for (const c of (l.categories.length ? l.categories : ['aucun'])) r.compte[c] = (r.compte[c] || 0) + 1;
  }
  const triees = [...rubriques.values()].sort((a, b) => (a.ordre < b.ordre ? -1 : a.ordre > b.ordre ? 1 : 0));
  const { du, au } = bornesPeriode();
  const dates = lignes.map((l) => l.cellules[COL_HORODATEUR]?.date?.getTime()).filter(Boolean);
  const premier = dates.length ? new Date(dates.reduce((a, b) => Math.min(a, b))) : null;
  const dernier = dates.length ? new Date(dates.reduce((a, b) => Math.max(a, b))) : null;
  const periode = du || au ? `du ${jourSeul(du || premier)} au ${jourSeul(au || new Date())}`
    : `toute la main courante${premier ? ` (du ${jourSeul(premier)} au ${jourSeul(dernier)})` : ''}`;
  const corps = triees.map((r) => [r.libelle, ...requetes.map((c) => r.compte[c] || 0), r.total]);
  const debutTableau = 4;
  return {
    nom: 'Synthèse',
    lignes: [
      [`Main courante — ${CONFIG.nomAssociation}`],
      [`Période : ${periode}`],
      [`${nb(signalements.length, 'signalement')}${recherche || filtres ? ' (avec la recherche et les filtres de l\'écran)' : ''}`],
      [],
      ['Arrondissement', ...requetes.map((c) => libelles[c]), 'Signalements'],
      ...corps,
      ['Total', ...requetes.map((c) => corps.reduce((t, ligne) => t + ligne[1 + requetes.indexOf(c)], 0)), signalements.length],
      [],
      ['Un signalement qui porte sur plusieurs requêtes est compté dans chacune ; la colonne « Signalements » le compte une fois.'],
    ],
    largeurs: [28, ...requetes.map(() => 20), 14],
    figer: false,
    filtre: false,
    gras: [0, debutTableau, debutTableau + corps.length + 1],
  };
}

// ---------------------------------------------------------------------
// Ancienne main courante (Google Sheet importé en CSV) : affichée et exportée
// avec la nouvelle, mêmes colonnes. Réservée aux administrateurs ; effacée
// avec les données anciennes (onglet Données). Un nouvel import la remplace.
// ---------------------------------------------------------------------
const TITRES_MC = COLONNES_MAIN_COURANTE.map(([t]) => t);

/**
 * Ancienne colonne unique « Signalé par » → [nom, adresse mail] : « bruno@exemple.fr »,
 * « Bruno Martin (bruno@exemple.fr) » ou un nom seul (public.main_courante_copie : à garder identique).
 */
function separerCompte(texte) {
  const t = String(texte ?? '').trim();
  if (/^[^()\s]+@[^()\s]+$/.test(t)) return ['', t];
  const m = t.match(/^(.*?)\s*\(([^()\s]+@[^()\s]+)\)$/);
  return m ? [m[1], m[2]] : [t, ''];
}

/** Arrondissement d'une ligne de l'archive (« 75018 », « 18 », « 18e », « 93 »…) → code, ou ''. */
function codeArrondissement(v) {
  const t = String(v ?? '').trim();
  if (ARRONDISSEMENTS[t]) return t;
  const m = t.match(/^(\d{1,2})\s*(?:e|er|ème|eme)?$/i);
  return m && Number(m[1]) >= 1 && Number(m[1]) <= 20 ? `750${m[1].padStart(2, '0')}` : '';
}

/** Requêtes d'une ligne de l'archive, d'après les libellés du formulaire (un texte libre = « autre »). */
function categoriesArchive(texte) {
  let reste = sansAccents(texte);
  if (!reste.trim() || reste.includes('aucun besoin')) return [];
  const categories = [];
  for (const [c, lib] of Object.entries(REQUETES_FORMULAIRE)) {
    if (c === 'autre') continue;
    for (const l of [lib, ...(ANCIENS_LIBELLES[c] || [])].map((x) => sansAccents(x).replace(/\.+$/, ''))) {
      if (reste.includes(l)) { categories.push(c); reste = reste.replace(l, ''); break; }
    }
  }
  if (/[a-z0-9]/.test(reste.replace(/\./g, ''))) categories.push('autre');
  return categories;
}

// titres d'avant une correction d'orthographe, encore présents dans l'archive déjà importée
const ANCIENS_TITRES = { 'Adresse, description du lieu': 'Adresse, description lieu',
  'Prénom ou signe particulier': 'Prénom, ou signe particulier', Âge: 'Age' };

function ligneArchive(a) {
  const d = a.donnees || {};
  // imports d'avant la séparation : une seule colonne « Signalé par (compte) » (adresse mail, ou « Nom (adresse) »)
  const [nom, mail] = separerCompte(d['Signalé par (compte)']);
  const anciens = { [TITRES_MC[COL_SIGNALE_PAR]]: nom, [TITRES_MC[COL_MAIL]]: mail };
  return [...TITRES_MC.map((titre) => {
    if (titre === 'Horodateur') return a.horodateur ? { date: new Date(a.horodateur) } : null;
    const v = d[titre] ?? d[ANCIENS_TITRES[titre]] ?? anciens[titre] ?? '';
    if (titre === TITRES_MC[COL_STATUT]) return statutCourt(v); // anciens statuts longs en texte court
    return titre === 'Arrondissement' && /^\d+$/.test(v) ? Number(v) : v;
  }), ...colonnesAjoutees().map(() => '')]; // colonnes ajoutées : vides pour l'ancienne main courante
}

const statutArchive = (cellules) => el('span', { class: 'statut-archive', title: 'Ancienne main courante (non modifiable)' },
  cellules[COL_STATUT] || '—', ' ', el('span', { class: 'etiquette clair', text: 'archive' }));

async function infoArchive() {
  const { count, error } = await sb.from('archive_main_courante').select('id', { count: 'exact', head: true });
  if (error) return { indisponible: true, total: 0 };
  if (!count) return { total: 0 };
  const borne = (asc) => sb.from('archive_main_courante').select('horodateur').order('horodateur', { ascending: asc }).limit(1);
  const [premier, dernier] = await Promise.all([borne(true), borne(false)]);
  return { total: count, du: premier.data?.[0]?.horodateur, au: dernier.data?.[0]?.horodateur };
}

/** Lignes de l'archive sur la période choisie (par pages de 1 000). */
async function chargerArchive() {
  // archive de l'ancienne main courante : administrateurs seulement
  mc.archiveInfo = etat.admin ? await infoArchive() : { reservee: true, total: 0 };
  mc.archive = [];
  if (!mc.archiveInfo.total || !mc.avecArchive) return;
  const { du, au } = bornesPeriode();
  const lignes = [];
  for (let debut = 0; ; debut += 1000) {
    let r = sb.from('archive_main_courante').select('*');
    if (du) r = r.gte('horodateur', du.toISOString());
    const { data, error } = await r.order('horodateur', { ascending: false }).range(debut, debut + 999);
    if (error) throw error;
    lignes.push(...data);
    if (data.length < 1000) break;
  }
  mc.archive = lignes.filter((a) => !au || new Date(a.horodateur) <= au);
}

function blocArchive() {
  const info = mc.archiveInfo || { total: 0 };
  if (info.reservee) return null;
  if (info.indisponible) {
    return el('p', { class: 'aide', text: 'Import de l\'ancienne main courante (Google Sheet) : disponible après la mise à jour '
      + 'de la base (phase 3).' });
  }
  const apercu = el('div', { id: 'apercu-archive' });
  const fichier = el('input', { type: 'file', id: 'fichier-archive', accept: '.csv,text/csv,text/plain',
    onchange: () => lireFichierArchive(fichier, apercu) });
  const bloc = el('details', { class: 'carte-item bloc-archive', id: 'bloc-archive', open: mc.archiveOuverte },
    el('summary', { text: '📥 Ancienne main courante (Google Sheet)', onclick: () => { mc.archiveOuverte = !bloc.open; } }),
    el('p', { id: 'etat-archive', text: info.total
      ? `${nb(info.total, 'ligne importée', 'lignes importées')}, du ${jourSeul(info.du)} au ${jourSeul(info.au)}.`
      : 'Aucune archive importée pour le moment.' }),
    info.total > 0 && el('label', { class: 'inline' },
      el('input', { type: 'checkbox', id: 'avec-archive', checked: mc.avecArchive, onchange: (e) => {
        mc.avecArchive = e.target.checked;
        try { localStorage.setItem('maraudes_mc_archive', mc.avecArchive ? 'oui' : 'non'); } catch { /* non retenu */ }
        ongletMainCourante();
      } }),
      'Montrer l\'archive dans le tableau, les fiches et le fichier Excel'),
    el('ol', { class: 'doux' },
      el('li', { text: 'Dans Google Sheets, ouvrez la feuille des réponses au formulaire.' }),
      el('li', { text: 'Menu Fichier › Télécharger › Valeurs séparées par des virgules (.csv).' }),
      el('li', { text: 'Choisissez ce fichier ci-dessous : un aperçu s\'affiche, rien n\'est enregistré avant votre accord.' })),
    el('label', { for: 'fichier-archive', text: 'Fichier CSV' }), fichier,
    apercu,
    el('p', { class: 'aide', text: 'Données personnelles : l\'archive n\'est visible que par les administrateurs et elle est effacée '
      + 'avec les données anciennes (onglet Données). Un nouvel import remplace toute l\'archive.' }),
    info.total > 0 && el('button', { type: 'button', class: 'danger', id: 'btn-supprimer-archive', text: 'Supprimer l\'archive',
      onclick: (e) => supprimerArchive(e.currentTarget) }));
  return bloc;
}

async function lireFichierArchive(champ, zone) {
  vider(zone);
  const f = champ.files?.[0];
  if (!f) return;
  const erreur = (texte) => zone.append(el('p', { class: 'message erreur', text: texte }));
  if (f.size > 20e6) { erreur('Fichier trop gros (plus de 20 Mo) : est-ce bien le CSV de la feuille des réponses ?'); return; }
  let archive;
  try { archive = await import('./archive.js'); } catch (e) { erreur(messageErreur(e)); return; }
  const { decoderFichier, lireCsv, preparerArchive } = archive;
  const res = preparerArchive(lireCsv(decoderFichier(new Uint8Array(await f.arrayBuffer()))), TITRES_MC);
  if (res.erreur) { erreur(res.erreur); return; }
  if (!res.lignes.length) { erreur('Aucune ligne datée dans ce fichier.'); return; }
  const remplace = mc.archiveInfo?.total || 0;
  zone.append(el('div', { class: 'message info', id: 'resume-import' },
    el('p', {}, el('strong', { text: `${nb(res.lignes.length, 'ligne')} à importer` }),
      `, du ${jourSeul(res.du)} au ${jourSeul(res.au)}.`),
    el('p', { text: `Colonnes reconnues : ${res.reconnues.join(', ') || 'aucune'}.` }),
    res.autres.length > 0 && el('p', { text: `Autres colonnes, gardées telles quelles : ${res.autres.join(', ')}.` }),
    res.ignorees.length > 0 && el('p', { text: `${nb(res.ignorees.length, 'ligne écartée', 'lignes écartées')} (date illisible) : `
      + `${res.ignorees.slice(0, 10).map((n) => `ligne ${n}`).join(', ')}${res.ignorees.length > 10 ? '…' : ''}.` }),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', id: 'btn-importer-archive', text: remplace ? 'Remplacer l\'archive par ce fichier' : 'Importer',
        onclick: (e) => importerArchive(res.lignes, e.currentTarget) }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler', onclick: () => { champ.value = ''; vider(zone); } }))));
}

async function importerArchive(lignes, bouton) {
  const total = mc.archiveInfo?.total || 0;
  if (total && !confirm(`Remplacer les ${total} lignes déjà importées par les ${lignes.length} lignes de ce fichier ?`)) return;
  bouton.disabled = true;
  try {
    if (total) {
      const { error } = await sb.from('archive_main_courante').delete().gte('ligne', 0);
      if (error) throw error;
    }
    for (let i = 0; i < lignes.length; i += 500) {
      bouton.textContent = `Import… ${Math.min(i + 500, lignes.length)} / ${lignes.length}`;
      const { error } = await sb.from('archive_main_courante').insert(lignes.slice(i, i + 500).map((l) => ({
        ligne: l.ligne, horodateur: l.horodateur.toISOString(), donnees: l.donnees, importe_par: etat.profil.id })));
      if (error) throw error;
    }
    toast(`${nb(lignes.length, 'ligne importée', 'lignes importées')}.`, 'ok');
  } catch (err) {
    toast(`Import interrompu : ${messageErreur(err)}. Relancez-le : il remplace toute l'archive.`, 'erreur');
  }
  mc.archiveOuverte = true;
  await ongletMainCourante();
}

async function supprimerArchive(bouton) {
  if (!confirm('Supprimer définitivement toute l\'archive importée ? (La feuille Google, elle, n\'est pas touchée.)')) return;
  bouton.disabled = true;
  const { error } = await sb.from('archive_main_courante').delete().gte('ligne', 0);
  if (error) { toast(messageErreur(error), 'erreur'); bouton.disabled = false; return; }
  toast('Archive supprimée.', 'ok');
  await ongletMainCourante();
}

// ---------------------------------------------------------------------
// Onglet « À faire » : main courante des besoins en cours
// ---------------------------------------------------------------------
// Relance : un besoin urgent non réglé depuis plus de 48 h, et pas encore pris en charge
// (« ▶ En cours »), passe en tête et est signalé ; une échéance dépassée aussi (plus bas)
const HEURES_RELANCE = 48;
const heuresDepuis = (date) => (Date.now() - new Date(date).getTime()) / 3600e3;
const enRetard = (b) => b.urgent && !b.en_cours_le && heuresDepuis(b.signale_le) > HEURES_RELANCE;

/** Besoins signalés dans des saisies pas encore validées : montrés (lecture seule) dans « À faire ». */
const besoinsEnAttente = () => etat.propositions
  .filter((p) => ['nouveau_point', 'passage', 'besoin'].includes(p.type))
  .flatMap((p) => (Array.isArray(p.donnees?.besoins_nouveaux) ? p.donnees.besoins_nouveaux : [])
    .map((b) => ({ ...b, prop: p, signale_le: p.donnees?.fait_le || p.propose_le })));

/** Nom de la personne d'une saisie en attente (signalement, ou fiche concernée). */
const nomSaisie = (prop) => (prop.type === 'nouveau_point' ? prop.donnees?.surnom
  : pointPar(prop.point_id)?.surnom || signalementParent(prop)?.donnees?.surnom) || 'Sans surnom';

function rubriqueBesoinsEnAttente() {
  const attente = besoinsEnAttente()
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || String(a.signale_le).localeCompare(String(b.signale_le)));
  if (!attente.length) return null;
  const urgents = attente.filter((b) => b.urgent).length;
  return el('details', { class: 'rubrique', id: 'besoins-en-attente', open: true },
    el('summary', {}, el('strong', { text: '⏳ Signalés, pas encore validés' }),
      ` — ${attente.length}${urgents ? ` (${nb(urgents, 'urgent')})` : ''}`),
    el('p', { class: 'aide', text: 'Besoins de saisies en attente : ils rejoindront la liste ci-dessus à la validation '
      + '(onglet « À valider »). Rien à faire ici.' }),
    el('ul', { class: 'liste' }, attente.map((b) => ligneBesoin(b, {
      mention: nomSaisie(b.prop),
      action: el('button', { type: 'button', class: 'lien', text: 'Voir la saisie à valider',
        onclick: () => { ouvrirOnglet('validation'); defilerVers(`prop-${b.prop.id}`); } }) }))));
}
const dureeAttente = (b) => { const h = heuresDepuis(b.signale_le); return h < 72 ? `${Math.floor(h)} h` : `${Math.floor(h / 24)} jours`; };

function ongletAFaire() {
  const zone = vider($('onglet-afaire'));
  const options = ['aucun', 'arrondissement', 'besoin', 'type', ...(etat.suiviIndisponible ? [] : ['responsable'])];
  const regroupement = options.includes(lireRegroupement('afaire', 'aucun')) ? lireRegroupement('afaire', 'aucun') : 'aucun';
  const liste = [...etat.besoins]
    .filter((b) => pointPar(b.point_id)?.statut === 'actif')
    .filter((b) => filtrer(pointPar(b.point_id)) && (!etat.filtres || correspondBesoin(b, etat.filtres)))
    .sort((a, b) => Number(enRetard(b)) - Number(enRetard(a)) || Number(echeanceDepassee(b)) - Number(echeanceDepassee(a))
      || Number(b.urgent) - Number(a.urgent) || String(a.signale_le).localeCompare(String(b.signale_le)));
  zone.append(el('div', { class: 'barre-recherche' }, choixRegroupement('afaire', options, regroupement)));
  if (!liste.length) zone.append(el('p', { class: 'vide', text: 'Aucun besoin en cours. 👍' }));
  else {
    const retards = liste.filter(enRetard).length;
    if (retards) {
      zone.append(el('p', { class: 'alerte-relance', id: 'alerte-relance', role: 'status',
        text: `⏰ ${nb(retards, 'besoin urgent attend', 'besoins urgents attendent')} depuis plus de ${HEURES_RELANCE} h sans être `
          + 'pris en charge : à traiter en priorité.' }));
    }
    const depassees = liste.filter(echeanceDepassee).length;
    if (depassees) {
      zone.append(el('p', { class: 'alerte-relance', id: 'alerte-echeance', role: 'status',
        text: `📅 ${nb(depassees, 'besoin a dépassé son échéance', 'besoins ont dépassé leur échéance')}.` }));
    }
    zone.append(el('p', { class: 'doux', text: `${nb(liste.length, 'besoin')} à faire : les urgents d'abord `
      + `(pas pris en charge depuis plus de ${HEURES_RELANCE} h en tête), puis les plus anciens.` }),
      el('p', { class: 'aide', id: 'aide-carte-besoins', text: 'Sur la carte, la personne reste en rouge avec « ! » (et une petite '
        + 'croix si c\'est médical) tant qu\'un de ses besoins n\'est pas marqué réglé. « ▶ En cours » sert à votre suivi : '
        + 'il ne change pas la carte.' }));
    afficherParRubriques(zone, liste, regroupement,
      (b) => (['besoin', 'responsable'].includes(regroupement) ? b : pointPar(b.point_id)), carteBesoin,
      (items) => { const u = items.filter((b) => b.urgent).length; return u ? `${u} urgent${u > 1 ? 's' : ''}` : ''; });
  }
  zone.append(rubriqueBesoinsEnAttente() || '');
  zone.append(etat.suiviIndisponible
    ? el('p', { class: 'aide', text: 'Suivi des besoins (responsable, échéance, « en cours », commentaires) : '
      + 'disponible après la mise à jour de la base (phase 3).' })
    : optionTransmiseAuto());
}

// ---------------------------------------------------------------------
// Suivi d'un besoin : responsable, échéance, « en cours » (transmis, pris
// en charge) et commentaires. Réservé aux administrateurs.
// ---------------------------------------------------------------------
const echeanceDepassee = (b) => !!b.echeance && b.echeance < jourLocal(new Date());
const jourCourt = (iso) => jourLisible(iso);
const comptesActifs = () => etat.comptes.filter((c) => ROLES_ACTIFS.includes(c.role))
  .sort((a, b) => sansAccents(a.nom_affiche || a.email || '').localeCompare(sansAccents(b.nom_affiche || b.email || '')));

/** Commentaires des besoins en cours, par paquets (adresse de requête courte) ; null si la table manque. */
async function chargerSuivisBesoins(ids) {
  const suivis = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb.from('besoins_suivi').select('*').in('besoin_id', ids.slice(i, i + 100)).order('cree_le');
    if (error) return null;
    for (const c of data) {
      if (!suivis.has(c.besoin_id)) suivis.set(c.besoin_id, []);
      suivis.get(c.besoin_id).push(c);
    }
  }
  return suivis;
}

function carteBesoin(b) {
  const p = pointPar(b.point_id);
  const lieu = [p.adresse, ARRONDISSEMENTS[p.arrondissement]].filter(Boolean).join(' · ');
  const suivi = !etat.suiviIndisponible;
  return el('article', { class: `carte-item${enRetard(b) || echeanceDepassee(b) ? ' en-retard' : ''}`, id: `besoin-${b.id}` },
    el('div', { class: 'titre' }, p.surnom || 'Sans surnom',
      b.en_cours_le && el('span', { class: 'etiquette bleu', text: '▶ En cours' })),
    enRetard(b) && el('div', { class: 'relance', text: `⏰ Urgent, en attente depuis ${dureeAttente(b)}` }),
    lieu && el('div', { class: 'meta', text: `📍 ${lieu}` }),
    el('ul', { class: 'liste' }, ligneBesoin(b)),
    el('div', { class: 'meta', text: `Signalé par ${nomCompte(b.signale_par)}` }),
    suivi && resumeSuivi(b),
    el('div', { class: 'rangee-boutons' },
      el('button', { class: 'succes', text: 'Marquer comme réglé', onclick: (e) => reglerBesoinAdmin(b, e.currentTarget) }),
      suivi && !b.en_cours_le && el('button', { class: 'secondaire', text: '▶ En cours', title: 'Transmis, pris en charge',
        onclick: (e) => majBesoin(b, { en_cours_le: new Date().toISOString() }, 'Besoin marqué « en cours ».', e.currentTarget) }),
      el('button', { class: 'secondaire', text: 'Voir', onclick: () => montrer(p.lat, p.lng) }),
      lienGoogleMaps(p.lat, p.lng),
      b.proposition_id && el('button', { class: 'secondaire', text: '✎ Corriger le signalement',
        onclick: (e) => corrigerSignalementValide(b.proposition_id, e.currentTarget) })),
    suivi && voletSuivi(b));
}

/** Ce qui est déjà décidé pour ce besoin, en quelques lignes. */
function resumeSuivi(b) {
  const notes = etat.suivisBesoins.get(b.id) || [];
  const derniere = notes.at(-1);
  const lignes = [
    b.en_cours_le && `▶ En cours depuis ${dateRelative(b.en_cours_le)}`,
    b.responsable && `👤 Responsable : ${nomCompte(b.responsable)}`,
    b.echeance && `📅 À faire avant le ${jourCourt(b.echeance)}${echeanceDepassee(b) ? ' — échéance dépassée' : ''}`,
  ].filter(Boolean);
  if (!lignes.length && !derniere) return null;
  return el('div', { class: 'resume-suivi' },
    lignes.map((t) => el('div', { class: t.includes('dépassée') ? 'depassee' : '', text: t })),
    derniere && el('div', { class: 'texte-libre doux', text: `💬 ${derniere.texte} — ${nomCompte(derniere.cree_par)}, `
      + `${dateRelative(derniere.cree_le)}${notes.length > 1 ? ` (${notes.length} commentaires)` : ''}` }));
}

/** Volet dépliable : responsable, échéance, « en cours » et commentaires. */
function voletSuivi(b) {
  const notes = etat.suivisBesoins.get(b.id) || [];
  const responsable = el('select', { 'aria-label': 'Responsable',
    onchange: () => majBesoin(b, { responsable: responsable.value || null }, 'Responsable enregistré.', responsable) },
  el('option', { value: '', text: 'Personne pour le moment' }),
  comptesActifs().map((c) => el('option', { value: c.id, text: c.nom_affiche || c.email, selected: c.id === b.responsable })));
  const echeance = el('input', { type: 'date', value: b.echeance || '', 'aria-label': 'Échéance',
    onchange: () => majBesoin(b, { echeance: echeance.value || null }, echeance.value ? 'Échéance enregistrée.' : 'Échéance retirée.', echeance) });
  const texte = el('textarea', { maxlength: 500, rows: 2, 'aria-label': 'Nouveau commentaire', oninput: marquerModifie,
    placeholder: 'Ex. Transmis au SAMU social le 3/12, rappeler vendredi' });
  // le volet reste ouvert après un enregistrement (l'onglet est redessiné) ; retenu au toucher
  const volet = el('details', { class: 'volet-suivi', open: etat.besoinOuvert === b.id },
    el('summary', { text: `Suivi : responsable, échéance, commentaires${notes.length ? ` (${notes.length})` : ''}`,
      onclick: () => { etat.besoinOuvert = volet.open ? null : b.id; } }),
    el('label', { text: 'Responsable' }), responsable,
    el('label', { text: 'À faire avant le' }), echeance,
    b.en_cours_le && el('button', { type: 'button', class: 'secondaire',
      text: '↺ N\'est plus en cours', onclick: (e) => majBesoin(b, { en_cours_le: null }, 'Besoin remis « à faire ».', e.currentTarget) }),
    el('h4', { text: 'Commentaires' }),
    notes.length
      ? el('ul', { class: 'liste commentaires-suivi' }, notes.map((c) => el('li', {},
        el('div', { class: 'texte-libre', text: c.texte }),
        el('small', { class: 'doux', text: `${nomCompte(c.cree_par)}, ${dateComplete(c.cree_le)}` }))))
      : el('p', { class: 'doux', text: 'Aucun commentaire.' }),
    texte,
    el('button', { type: 'button', class: 'secondaire', text: 'Ajouter le commentaire', onclick: (e) => ajouterCommentaire(b, texte, e.currentTarget) }));
  return volet;
}

async function majBesoin(b, valeurs, message, controle) {
  controle.disabled = true;
  const { error } = await sb.from('besoins').update(valeurs).eq('id', b.id);
  controle.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  toast(message, 'ok');
  await charger();
}

async function ajouterCommentaire(b, champ, bouton) {
  const texte = champ.value.trim();
  if (!texte) { toast('Écrivez d\'abord le commentaire.', 'erreur'); champ.focus(); return; }
  bouton.disabled = true;
  const { error } = await sb.from('besoins_suivi').insert({ besoin_id: b.id, texte, cree_par: etat.profil.id });
  bouton.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  etat.besoinOuvert = b.id;
  toast('Commentaire ajouté.', 'ok');
  await charger();
}

// Option « TRANSMISE » automatique : réglage partagé par tous les administrateurs
async function chargerTransmiseAuto() {
  const { data, error } = await sb.from('reglages').select('valeur').eq('cle', 'transmise_auto').maybeSingle();
  if (error) return;
  etat.transmiseAuto = !!data?.valeur?.actif;
  if (etat.ongletActif === 'afaire') ongletAFaire();
}

function optionTransmiseAuto() {
  if (etat.transmiseAuto === null) return null;
  return el('div', { class: 'carte-item option-transmise' },
    el('label', { class: 'inline' },
      el('input', { type: 'checkbox', id: 'transmise-auto', checked: etat.transmiseAuto, onchange: async (e) => {
        const actif = e.target.checked;
        e.target.disabled = true;
        const le = new Date().toISOString();
        const { error } = await sb.from('reglages').upsert({ cle: 'transmise_auto', valeur: { actif }, modifie_le: le, modifie_par: etat.profil.id });
        e.target.disabled = false;
        if (error) { e.target.checked = !actif; toast(messageErreur(error), 'erreur'); return; }
        etat.transmiseAuto = actif;
        toast(actif ? 'Option activée.' : 'Option désactivée.', 'ok');
      } }),
      'Quand un besoin passe « en cours », mettre sa ligne de la main courante en « TRANSMISE »'),
    el('p', { class: 'aide', text: 'Seulement si la ligne n\'a pas de statut écrit ou porte « EN ATTENTE ». Jamais pour un besoin de '
      + 'soins (MÉDICAL reste), ni sur un autre statut écrit. Réglage commun à tous les administrateurs.' }));
}

/**
 * « Marquer comme réglé » : lors de quel passage ? Les passages de la personne après le
 * signalement du besoin (pas celui qui l'a signalé), ou sans passage (partenaire, appel,
 * information reçue…). Le passage est gardé avec le besoin : colonne « Réglé » de la main courante.
 */
async function reglerBesoinAdmin(b, bouton) {
  bouton.disabled = true;
  const { data: passages, error } = await sb.from('passages').select('id, type, dons, fait_le, fait_par')
    .eq('point_id', b.point_id).gt('fait_le', b.signale_le).order('fait_le', { ascending: false }).limit(10);
  bouton.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  ouvrirPanneau(formulaireReglement(b, passages || []));
}

function formulaireReglement(b, passages) {
  const choix = (valeur, texte, coche = false) => el('label', { class: 'inline choix-reglement' },
    el('input', { type: 'radio', name: 'passage', value: valeur, required: true, checked: coche }), texte);
  const libellePassage = (x) => {
    const quand = new Date(x.fait_le);
    const dons = x.type === 'visite' && (x.dons || []).length ? ` : ${x.dons.map((c) => DONS[c] || c).join(', ')}` : '';
    return `${TYPES_PASSAGE[x.type] || x.type}${dons} — ${jourLisible(quand)} à ${heureLocale(quand)}, ${nomCompte(x.fait_par)}`;
  };
  const form = el('form', { class: 'formulaire-reglement' },
    el('h2', { text: 'Marquer comme réglé' }),
    el('div', { class: 'carte-item resume-ligne' },
      el('div', { class: 'titre', text: pointPar(b.point_id)?.surnom || 'Sans surnom' }),
      el('div', { text: libelleBesoin(b) }),
      el('div', { class: 'meta', text: `Signalé ${dateRelative(b.signale_le)}` })),
    el('fieldset', {}, el('legend', { text: 'Réglé lors de quel passage ?' }),
      passages.map((x) => choix(x.id, libellePassage(x))),
      choix('', 'Sans passage (partenaire, appel, information reçue…)', !passages.length)),
    !passages.length && el('p', { class: 'aide', text: 'Aucun passage n\'a été noté depuis le signalement de ce besoin.' }),
    // sans passage : qui l'a réglé (vous, ou le chef de maraude qui vous l'a fait savoir) ; avec un passage :
    // le bénévole de ce passage (administrateurs ; un coordinateur règle en son nom)
    etat.admin && el('div', { class: 'qui-a-regle' },
      el('label', { for: 'f-regle-par', text: 'Qui l\'a réglé ? (sans passage)' }),
      el('select', { id: 'f-regle-par', name: 'regle_par' },
        el('option', { value: etat.profil.id, selected: true, text: `Moi (${etat.profil.nom_affiche || 'mon compte'})` }),
        auteursPossibles(etat.comptes, { sauf: etat.profil.id }).map((c) => el('option', { value: c.id, text: c.texte })))),
    el('p', { class: 'aide', text: 'La main courante (et la feuille Google) indiqueront « Réglé le … » avec ce passage, ou qui l\'a réglé.' }),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', class: 'succes', text: '✓ Marquer comme réglé' }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler', onclick: () => fermerPanneau(true) })));
  const blocQui = form.querySelector('.qui-a-regle');
  const majQui = () => { if (blocQui) blocQui.hidden = form.querySelector('input[name=passage]:checked')?.value !== ''; };
  form.addEventListener('change', majQui);
  majQui();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = lireFormulaire(form);
    const passage = passages.find((x) => x.id === v.passage);
    const bouton = form.querySelector('button[type=submit]');
    bouton.disabled = true;
    const { error } = await sb.from('besoins').update({ statut: 'regle', regle_le: passage?.fait_le || new Date().toISOString(),
      regle_par: passage ? passage.fait_par : v.regle_par || etat.profil.id, regle_passage_id: passage?.id || null }).eq('id', b.id);
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    fermerPanneau(true);
    toast(passage ? 'Besoin réglé, avec son passage.' : 'Besoin réglé.', 'ok');
    mc.charge = null;
    await charger();
  });
  return form;
}

/** Besoins signalés / réglés contenus dans une proposition. */
function lignesBesoins(d, p) {
  const nouveaux = d.besoins_nouveaux || [];
  const regles = (d.besoins_regles || []).map((id) => (p?.besoinsOuverts || []).find((b) => b.id === id)).filter(Boolean);
  const absents = (d.besoins_absents || []).map((id) => (p?.besoinsOuverts || []).find((b) => b.id === id)).filter(Boolean);
  return [
    nouveaux.length > 0 && el('div', {}, el('strong', { text: '📋 Besoins signalés :' }),
      el('ul', { class: 'liste' }, nouveaux.map((b) => ligneBesoin(b)))),
    regles.length > 0 && el('p', {}, el('strong', { text: '✓ Besoins réglés : ' }), regles.map(libelleBesoin).join(' ; ')),
    absents.length > 0 && el('p', {}, el('strong', { text: '✕ Clos car personne absente : ' }), absents.map(libelleBesoin).join(' ; ')),
    // ancienne application (téléphone pas encore mis à jour)
    typeof d.besoins === 'string' && d.besoins && el('p', { class: 'texte-libre' }, el('strong', { text: 'À prévoir : ' }), d.besoins),
  ];
}

// ---------------------------------------------------------------------
// Carte
// ---------------------------------------------------------------------
const reperes = reperesVides(); // repères déjà dessinés : seuls ceux qui changent sont refaits
const attente = attenteVide();

/**
 * Zones des maraudes entourées sur la carte : celles de ce soir (« Arrondissements
 * mis en évidence »), ou l'aperçu de la journée en cours de réglage (Paramètres).
 */
let signatureZones = '';
function majZonesAdmin() {
  const soiree = soireeEnEvidence();
  const maraudes = etat.apercuZones || (soiree ? maraudesDu(soiree) : []);
  const signature = JSON.stringify(maraudes.map((m) => [m.id, m.codes]));
  if (signature === signatureZones) return;
  signatureZones = signature;
  dessinerZones(carte, maraudes);
}

function dessinerCarte() {
  majZonesAdmin();
  const visible = (p) => !etat.filtres || correspond(p, etat.filtres);
  const parPoint = grouperPar(etat.propositions.filter((x) => x.statut === 'en_attente'), 'point_id');
  for (const p of etat.points) Object.assign(p, besoinsDesPropositions(parPoint.get(p.id) || []));
  calquePoints = dessinerPersonnes(carte, calquePoints, reperes, etat.points, (p) => p.statut === 'actif' && visible(p),
    (p) => marqueurPoint(p, () => apercu(etat.points.find((x) => x.id === p.id) || p)));
  // cercles « en attente » dans le même calque : ils se regroupent dans les bulles « 12 »
  poserAttente(calquePoints, attente, etat.propositions.filter((x) => x.type === 'nouveau_point' && visible(pointDepuisAttente(x)))
    .map((prop) => marqueurAttente(prop.donnees.lat, prop.donnees.lng, prop.donnees.surnom,
      () => { ouvrirOnglet('validation'); defilerVers(`prop-${prop.id}`); }, prop.donnees.besoins_nouveaux || [])));
}

/** Bulle d'aperçu d'une personne ; « Ouvrir la fiche » la montre dans l'onglet Points. */
function apercu(p) {
  ouvrirApercu(carte, { lat: p.lat, lng: p.lng, nom: p.surnom || 'Sans surnom', etat: etatPoint(p).libelle,
    groupe: texteGroupe(p.nombre), besoins: categoriesAFaire(p, { avecAutre: true }),
    evenements: derniersEvenements(p, etat.propositions.filter((x) => x.point_id === p.id && x.statut === 'en_attente')),
    ouvrir: () => { etat.pointOuvert = p.id; etat.recherche = ''; ouvrirOnglet('points'); defilerVers(`point-${p.id}`); } });
}

/**
 * Déplacer une fiche : le surnom est rappelé, on touche le nouvel emplacement sur la carte ;
 * confirmation (plus appuyée au-delà de 300 m), puis « déplacé de 60 m vers le nord-est ».
 */
function deplacerPoint(p) {
  const nom = p.surnom || 'Sans surnom';
  arreterDeplacement();
  montrer(p.lat, p.lng);
  const bandeau = el('div', { class: 'bandeau bandeau-deplacement', id: 'bandeau-deplacement', role: 'status' },
    el('span', {}, '📍 Déplacer ', el('strong', { text: `« ${nom} »` }), ' : touchez le nouvel emplacement sur la carte.'),
    el('div', { class: 'rangee-boutons' }, el('button', { type: 'button', class: 'secondaire', text: 'Annuler', onclick: arreterDeplacement })));
  document.body.append(bandeau);
  carte.getContainer().style.cursor = 'crosshair';
  window.scrollTo({ top: 0, behavior: 'smooth' });
  etat.deplacement = async (ll) => {
    const cible = { lat: arrondir(ll.lat), lng: arrondir(ll.lng) };
    if (!dansParis(cible.lat, cible.lng)) { toast('Cet endroit est en dehors de la zone couverte.', 'erreur'); return; }
    const de = deplacementEnMots(p, cible);
    const loin = distanceEntre(p, cible) > DEPLACEMENT_LOIN;
    if (!confirm(loin ? `⚠ Déplacer « ${nom} » de ${de} ?\n\nC'est loin : vérifiez qu'il s'agit bien de la bonne personne.`
      : `Déplacer « ${nom} » de ${de} ?`)) return;
    arreterDeplacement();
    const { error } = await sb.from('points').update({ ...cible, modifie_le: new Date().toISOString() }).eq('id', p.id);
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    toast(`Point « ${nom} » déplacé de ${de}. Vérifiez l'adresse et l'arrondissement.`, 'ok');
    await charger();
  };
}

function arreterDeplacement() {
  etat.deplacement = null;
  $('bandeau-deplacement')?.remove();
  if (carte) carte.getContainer().style.cursor = '';
}

function montrer(lat, lng) {
  if (carteReduite()) afficherCarteAdmin(true);
  surbrillance?.remove();
  surbrillance = repereFixe(lat, lng, 'point-surbrillance').addTo(carte);
  carte.setView([lat, lng], Math.max(carte.getZoom(), 17));
}

function defilerVers(id) {
  requestAnimationFrame(() => {
    const e = document.getElementById(id);
    if (!e) return;
    e.scrollIntoView({ behavior: 'smooth', block: 'start' });
    e.classList.add('selectionne');
    setTimeout(() => e.classList.remove('selectionne'), 2000);
  });
}

// ---------------------------------------------------------------------
// Onglet « À valider »
// ---------------------------------------------------------------------
// Motifs de refus proposés (le bénévole les voit dans « Mes propositions »)
/** Passage sans besoin signalé ni réglé, sur un point existant : validable en lot. */
const estPassageSimple = (prop) => {
  const d = prop.donnees || {};
  return prop.type === 'passage' && !!pointPar(prop.point_id)
    && !(d.besoins_nouveaux || []).length && !(d.besoins_regles || []).length && !(typeof d.besoins === 'string' && d.besoins);
};

function ongletValidation() {
  const zone = vider($('onglet-validation'));
  if (!etat.propositions.length) {
    etat.selection.clear();
    zone.append(el('p', { class: 'vide', text: 'Rien à valider pour le moment. 👍' }));
    return;
  }
  const props = etat.propositions.filter((prop) => {
    if (prop.type === 'nouveau_point') return filtrer(pointDepuisAttente(prop));
    const parent = signalementParent(prop);
    if (parent) return filtrer(pointDepuisAttente(parent));
    const p = pointPar(prop.point_id);
    return !p || filtrer(p);
  });
  // la sélection ne garde que des propositions encore en attente et affichées
  const affichees = new Set(props.map((x) => x.id));
  for (const id of [...etat.selection]) if (!affichees.has(id)) etat.selection.delete(id);
  const masquees = etat.propositions.length - props.length;
  zone.append(el('p', { class: 'doux', text: `${nb(props.length, 'proposition')}, des plus anciennes aux plus récentes.`
    + (masquees ? ` ${nb(masquees, 'autre masquée', 'autres masquées')} par les filtres.` : '') }));
  const anciennes = props.filter(ancienne);
  if (anciennes.length) {
    zone.append(el('div', { class: 'message info', id: 'propositions-anciennes' },
      el('p', { text: `${nb(anciennes.length, 'proposition attend', 'propositions attendent')} depuis plus de ${JOURS_OUBLI} jours `
        + (anciennes.length > 1 ? '(en tête de liste). Si elles ne servent plus, refusez-les ensemble'
          : '(en tête de liste). Si elle ne sert plus, refusez-la') + ' : le bénévole verra le motif « Trop ancienne ».' }),
      el('button', { class: 'danger', id: 'btn-refuser-anciennes', text: `✕ Refuser ${anciennes.length > 1 ? `ces ${anciennes.length}` : 'celle-ci'} (trop ancienne${anciennes.length > 1 ? 's' : ''})…`,
        onclick: (e) => refuserAnciennes(anciennes, e.currentTarget) })));
  }
  const simples = props.filter(estPassageSimple);
  if (simples.length > 1) {
    zone.append(el('div', { class: 'lot-simples' },
      el('button', { class: 'succes', id: 'btn-valider-simples', text: `✓ Valider les ${simples.length} passages simples`,
        onclick: (e) => validerEnLot(simples, e.currentTarget) }),
      el('p', { class: 'aide', text: 'Passages sans besoin signalé ni réglé. Jetez d\'abord un œil à leurs notes. '
        + 'Pour choisir vous-même : cochez « Sélectionner » sur les propositions voulues.' })));
  }
  for (const prop of props) zone.append(carteProposition(prop));
  zone.append(barreSelection());
}

/** Barre en bas de l'onglet : apparaît dès qu'une proposition est cochée. */
function barreSelection() {
  const n = etat.selection.size;
  return el('div', { class: 'barre-selection', id: 'barre-selection', hidden: !n },
    el('span', { text: nb(n, 'sélectionnée', 'sélectionnées') }),
    el('button', { class: 'succes', id: 'btn-valider-selection', text: '✓ Valider la sélection',
      onclick: (e) => validerEnLot(etat.propositions.filter((x) => etat.selection.has(x.id)), e.currentTarget) }),
    el('button', { class: 'secondaire', text: 'Tout décocher', onclick: () => { etat.selection.clear(); ongletValidation(); } }));
}

const majBarreSelection = () => $('barre-selection')?.replaceWith(barreSelection());

/** Refuse d'un coup les propositions oubliées, avec le motif « Trop ancienne ». */
async function refuserAnciennes(props, bouton) {
  if (!confirm(`Refuser ${nb(props.length, 'proposition')} en attente depuis plus de ${JOURS_OUBLI} jours ?\n\n`
    + `Motif montré au bénévole : « ${MOTIF_ANCIENNE} ».`)) return;
  bouton.disabled = true;
  let refusees = 0;
  const echecs = [];
  for (const prop of props) {
    const { error } = await sb.rpc('refuser_proposition', { p_id: prop.id, p_motif: MOTIF_ANCIENNE });
    // une visite liée à un signalement refusé l'a été avec lui
    if (!error || /déjà (été )?traitée/.test(error.message || '')) { refusees += 1; etat.selection.delete(prop.id); }
    else echecs.push(messageErreur(error));
  }
  const bilan = nb(refusees, 'proposition refusée', 'propositions refusées');
  toast(echecs.length ? `${bilan} ; ${nb(echecs.length, 'échec')} : ${echecs[0]}` : `${bilan}.`, echecs.length ? 'erreur' : 'ok');
  await charger();
}

/** Valide plusieurs propositions l'une après l'autre (dans l'ordre d'arrivée). */
async function validerEnLot(props, bouton) {
  if (!props.length) return;
  // signalements qui ont peut-être un doublon, nommés : « Homme au sac » ~ « Mme Rose » (12 m, probable)
  const doublons = props.filter((x) => x.type === 'nouveau_point').map((x) => {
    const [proche] = [...pointsProches(x.donnees).map((y) => ({ ...y, nom: y.p.surnom })),
      ...signalementsProches(x).map((y) => ({ ...y, nom: y.a.donnees.surnom }))].sort(parCertitude);
    return proche && `• « ${x.donnees.surnom || 'sans surnom'} » ~ ${nomDoublon(proche.nom, proche)}`;
  }).filter(Boolean);
  if (!confirm(`Valider ${nb(props.length, 'proposition')} d'un coup ?`
    + (doublons.length ? `\n\nAttention : ${nb(doublons.length, 'signalement a', 'signalements ont')} peut-être un doublon :\n`
      + `${doublons.slice(0, 8).join('\n')}${doublons.length > 8 ? '\n…' : ''}\n\nMieux vaut les traiter un par un (« Fusionner avec »).`
      : ''))) return;
  bouton.disabled = true;
  let validees = 0;
  const echecs = [];
  for (const [i, prop] of props.entries()) {
    bouton.textContent = `Validation… ${i + 1} / ${props.length}`;
    const { error } = await sb.rpc('valider_proposition', { p_id: prop.id, p_commentaire: null });
    if (error) echecs.push(messageErreur(error));
    else { validees += 1; etat.selection.delete(prop.id); }
  }
  const bilan = nb(validees, 'proposition validée', 'propositions validées');
  if (echecs.length) toast(`${bilan} ; ${nb(echecs.length, 'échec')} : ${echecs[0]}`, 'erreur');
  else toast(`${bilan}.`, 'ok');
  surbrillance?.remove();
  await charger();
}

function lignesPassage(d) {
  // rencontre saisie après coup : date indiquée par le bénévole + moment de la saisie
  const apresCoup = d.saisi_le && el('div', { class: 'doux', text: `Saisie après coup, le ${dateComplete(d.saisi_le)}` });
  if (!d.passage_type) {
    return d.hors_maraude ? [el('div', {}, el('strong', { text: libelleHorsMaraude(d) }),
      d.fait_le && el('small', { text: ` — ${dateComplete(d.fait_le)}` })), apresCoup,
    d.note && el('div', { class: 'texte-libre doux', text: d.note })] : [];
  }
  return [
    el('div', {}, el('strong', { text: TYPES_PASSAGE[d.passage_type] || d.passage_type }),
      d.fait_le && el('small', { text: ` — ${dateComplete(d.fait_le)}` })),
    apresCoup,
    d.nombre > 1 && el('div', { text: `👥 ${d.nombre} personnes` }),
    d.dons?.length > 0 && el('div', { text: `Dons : ${d.dons.map((x) => DONS[x] || x).join(', ')}` }),
    d.note && el('div', { class: 'texte-libre doux', text: d.note }),
  ];
}

function tableDiff(p, d) {
  const LIB = { surnom: 'Prénom / surnom', description: 'Description', besoins: 'À prévoir (ancien)', urgent: 'Urgent (ancien)',
    sexe: 'Sexe', age: 'Âge', telephone: 'Téléphone', nombre: 'Nombre de personnes', adresse: 'Adresse', arrondissement: 'Arrondissement',
    lat: 'Latitude', lng: 'Longitude' };
  const FORMATS = {
    sexe: (v) => SEXES[v] || v,
    age: libelleAge,
    arrondissement: (v) => ARRONDISSEMENTS[v] || v,
  };
  const aff = (k, v) => {
    if (typeof v === 'boolean') return v ? 'oui' : 'non';
    const texte = FORMATS[k] ? FORMATS[k](v) : v;
    return texte === '' || texte == null ? '(vide)' : String(texte);
  };
  return el('table', { class: 'diff' },
    el('tr', {}, el('th', { text: 'Champ' }), el('th', { text: 'Actuel' }), el('th', { text: 'Proposé' })),
    Object.keys(LIB).filter((k) => k in d).map((k) => el('tr', {},
      el('td', { text: LIB[k] }), el('td', { class: 'avant', text: aff(k, p?.[k]) }), el('td', { class: 'apres', text: aff(k, d[k]) }))));
}

// Doublons possibles d'un signalement : personne avec personne, lieu habituel avec lieu habituel,
// à moins de 100 m. « Probable » : à moins de 50 m, et pas de sexe différent (pour une personne).
const DOUBLON_PROBABLE = 50; // mètres
const memeNature = (a, b) => (a === 'spot') === (b === 'spot');
const sexesDifferents = (a, b) => !!a && !!b && a !== b;
const probable = (d, x, metres) => metres <= DOUBLON_PROBABLE && (d.nature === 'spot' || !sexesDifferents(d.sexe, x.sexe));
const parCertitude = (a, b) => Number(b.probable) - Number(a.probable) || a.d - b.d;

/** Fiches proches d'un signalement : sur la carte, ou parties depuis moins d'un an (réactivées par la fusion). */
function pointsProches(d, metres = 100) {
  const ici = L.latLng(d.lat, d.lng);
  const anPasse = new Date(Date.now() - 365 * 864e5).toISOString();
  return etat.points
    .filter((p) => (p.statut === 'actif' || (p.modifie_le || '') > anPasse) && memeNature(p.nature, d.nature))
    .map((p) => ({ p, d: Math.round(ici.distanceTo([p.lat, p.lng])) }))
    .filter((x) => x.d <= metres)
    .map((x) => ({ ...x, probable: probable(d, x.p, x.d), partie: x.p.statut === 'archive' }))
    .sort(parCertitude);
}

/** Autres signalements en attente tout près (deux équipes, même personne, même soir), de même nature. */
function signalementsProches(prop, metres = 100) {
  const d = prop.donnees || {};
  const ici = L.latLng(d.lat, d.lng);
  return etat.propositions
    .filter((a) => a.id !== prop.id && a.type === 'nouveau_point' && a.donnees?.lat != null && memeNature(a.donnees.nature, d.nature))
    .map((a) => ({ a, d: Math.round(ici.distanceTo([a.donnees.lat, a.donnees.lng])) }))
    .filter((x) => x.d <= metres)
    .map((x) => ({ ...x, probable: probable(d, x.a.donnees, x.d), plusRecent: String(x.a.propose_le) > String(prop.propose_le) }))
    .sort(parCertitude);
}

/** « « Mme Rose » (12 m, probable) » : un doublon possible, en mots. */
const nomDoublon = (nom, x) => `« ${nom || 'sans surnom'} » (${x.d} m${x.probable ? ', probable' : ''}${x.partie ? ', partie' : ''})`;

/** Visite notée sur un signalement pas encore validé : ce signalement (sinon null). */
const signalementParent = (prop) => (!prop.point_id && prop.signalement_id
  ? etat.propositions.find((x) => x.id === prop.signalement_id) || null : null);
/** Visites notées sur un signalement en attente, par d'autres équipes ou la même. */
const visitesLiees = (prop) => etat.propositions.filter((x) => x.signalement_id === prop.id && !x.point_id);

const dateRencontre = (x) => x.donnees?.fait_le || x.propose_le || '';

/** Absences d'affilée en comptant ce passage en attente (et ceux d'avant, s'il y en a), sinon 0. */
function absencesAvec(prop, p) {
  if (prop.donnees?.passage_type !== 'absent' || !p) return 0;
  let n = etat.absences.get(p.id)?.absences || 0;
  const avant = etat.propositions.filter((x) => x.type === 'passage' && x.point_id === p.id && x.donnees?.passage_type
    && dateRencontre(x) <= dateRencontre(prop)).sort((x, y) => dateRencontre(x).localeCompare(dateRencontre(y)));
  for (const x of avant) n = x.donnees.passage_type === 'absent' ? n + 1 : 0;
  return n;
}

/** Passage sur une personne partie, ou absente plusieurs fois de suite : l'admin est prévenu (rien d'automatique). */
function avertissementPassage(prop, p) {
  if (!p) return null;
  const absente = prop.donnees?.passage_type === 'absent';
  if (p.statut === 'archive') {
    return el('p', { class: 'message info', text: absente
      ? 'Cette personne est partie (fiche archivée) : ce passage « absente » est gardé dans son historique, la fiche reste archivée.'
      : 'Cette personne était partie (fiche archivée) : valider ce passage la fait revenir sur la carte (ses besoins fermés sont rouverts).' });
  }
  const n = absencesAvec(prop, p);
  if (n < 2) return null;
  const seuil = PARAMETRES.absences.seuil;
  return el('p', { class: `message ${n >= seuil ? 'erreur' : 'info'}`,
    text: `Absente lors des ${n} derniers passages (avec celui-ci).`
      + (n >= seuil ? ' Si elle est partie, vous pouvez archiver sa fiche (onglet Points).' : '') });
}

/** Réponses d'une saisie aux questions ajoutées (Paramètres) : « Chien : Oui » ; vide = « effacée ». */
function reponsesProposition(d) {
  const lignes = colonnesAjoutees().flatMap((c) => {
    for (const cle of ['colonnes', 'colonnes_personne']) {
      if (!d[cle] || !(c.id in d[cle])) continue;
      const t = texteColonne(d[cle][c.id]);
      return [[c.titre, t || '(réponse effacée)']];
    }
    return [];
  });
  return lignes.length ? el('ul', { class: 'bloc-colonnes' },
    lignes.map(([titre, t]) => el('li', {}, el('span', { class: 'doux', text: `${titre} : ` }), t))) : null;
}

function carteProposition(prop) {
  const d = prop.donnees || {};
  const p = pointPar(prop.point_id);
  const parent = signalementParent(prop);
  const liees = prop.type === 'nouveau_point' ? visitesLiees(prop) : [];
  const titre = prop.type === 'nouveau_point' ? (d.surnom || 'Sans surnom')
    : (p?.surnom || parent?.donnees?.surnom || 'Sans surnom');
  const commentaire = el('input', { type: 'text', class: 'commentaire', maxlength: 500, oninput: marquerModifie,
    placeholder: 'Commentaire pour le bénévole (facultatif)', 'aria-label': 'Commentaire pour le bénévole (facultatif)' });

  let corps;
  if (prop.type === 'nouveau_point') {
    const proches = pointsProches(d);
    const attentes = signalementsProches(prop);
    // deux signalements l'un près de l'autre : le bouton de fusion est sur le plus récent
    const attentesAFusionner = attentes.filter((x) => !x.plusRecent);
    const attentesPlusRecentes = attentes.filter((x) => x.plusRecent);
    corps = [
      d.description && el('p', { class: 'texte-libre', text: d.description }),
      blocIdentite(d),
      ...lignesBesoins(d, null),
      d.nature !== 'spot' && !estSignalement(prop) && el('p', { class: 'doux', text: d.passage_type
        ? 'Aucun besoin : la rencontre sera enregistrée comme un passage, sans ligne dans la main courante.'
        : 'Aucun besoin : pas de ligne dans la main courante.' }),
      ...lignesPassage(d),
      proches.length > 0 && el('div', { class: `message info doublons${proches[0].probable ? ' probable' : ''}` },
        el('p', { text: `${proches[0].probable ? 'Doublon probable.' : 'Doublon possible ?'} Si c'est la même `
          + `${d.nature === 'spot' ? 'lieu' : 'personne'}, fusionnez : ce signalement devient une visite de la fiche `
          + 'déjà connue (rien n\'est perdu ; une personne partie revient sur la carte).' }),
        el('div', { class: 'rangee-boutons' }, proches.map((x) => el('button', { class: `secondaire${x.probable ? ' probable' : ''}`,
          text: `⇄ Fusionner avec ${nomDoublon(x.p.surnom, x)}`,
          onclick: (e) => fusionner(prop, x.p, commentaire.value, e.currentTarget) })))),
      // C4 : même personne signalée deux fois, avant toute validation
      liees.length > 0 && el('p', { class: 'message info', text: `🔗 ${nb(liees.length, 'visite notée', 'visites notées')} depuis `
        + 'sur cette personne (plus bas) : rattachée' + (liees.length > 1 ? 's' : '') + ' à la validation (ou à la fusion), '
        + 'refusée' + (liees.length > 1 ? 's' : '') + ' avec ce signalement.' }),
      attentesAFusionner.length > 0 && el('div', { class: `message info doublons${attentesAFusionner[0].probable ? ' probable' : ''}` },
        el('p', { text: 'Un signalement plus ancien, encore en attente, est tout près : même personne ? Fusionnez : '
          + 'l\'autre est validé, puis celui-ci devient une visite de cette personne (rien n\'est perdu).' }),
        el('div', { class: 'rangee-boutons' }, attentesAFusionner.map((x) => el('button', {
          class: `secondaire${x.probable ? ' probable' : ''}`,
          text: `⇄ Fusionner avec le signalement ${nomDoublon(x.a.donnees.surnom, x)}`,
          onclick: (e) => fusionnerDeuxSignalements(prop, x.a, commentaire.value, e.currentTarget) })))),
      attentesPlusRecentes.length > 0 && el('p', { class: 'doux', text: `Signalé aussi plus tard, tout près : `
        + `${attentesPlusRecentes.map((x) => nomDoublon(x.a.donnees.surnom, x)).join(', ')} — la fusion se fait depuis `
        + `${attentesPlusRecentes.length > 1 ? 'ces signalements' : 'ce signalement'}.` }),
    ];
  } else if (prop.type === 'passage') {
    corps = [...lignesPassage(d), ...lignesBesoins(d, p), avertissementPassage(prop, p)];
  } else if (prop.type === 'besoin') {
    corps = [...lignesPassage(d), ...lignesBesoins(d, p)];
  } else if (prop.type === 'modification') {
    const deplace = p && d.lat != null && d.lng != null && { de: deplacementEnMots(p, d), loin: distanceEntre(p, d) > DEPLACEMENT_LOIN };
    corps = [tableDiff(p, d), deplace && el('p', { class: deplace.loin ? 'message erreur deplacement' : 'doux deplacement',
      text: deplace.loin ? `⚠ Déplacement de ${deplace.de} : c'est loin, vérifiez qu'il s'agit bien de la bonne personne.`
        : `📍 Déplacement de ${deplace.de}.` })];
  } else {
    corps = [el('p', { text: 'Demande de retrait du point (la personne n\'est plus là).' }),
      d.motif && el('p', { class: 'texte-libre doux', text: d.motif }),
      p && besoinsFermesAuDepart(p) && el('p', { class: 'message info', text: `À la validation : ${besoinsFermesAuDepart(p)}` })];
  }

  corps.push(reponsesProposition(d));

  const lat = d.lat ?? p?.lat ?? parent?.donnees?.lat;
  const lng = d.lng ?? p?.lng ?? parent?.donnees?.lng;
  const coche = etat.selection.has(prop.id);
  const zoneRefus = el('div', { class: 'zone-refus', hidden: true });
  const zoneCorrection = el('div', { class: 'zone-correction', hidden: etat.correction !== prop.id },
    etat.correction === prop.id && formulaireCorrection(prop));
  const carteItem = el('article', { class: `carte-item${coche ? ' coche' : ''}`, id: `prop-${prop.id}` },
    el('div', { class: 'entete-proposition' },
      el('div', { class: 'titre' }, el('span', { class: 'etiquette bleu',
        text: prop.type === 'nouveau_point' && d.nature === 'spot' ? '📌 Nouveau lieu habituel' : TYPES_PROPOSITION[prop.type] }), titre),
      el('label', { class: 'inline choix-lot' },
        el('input', { type: 'checkbox', checked: coche, 'aria-label': `Sélectionner : ${titre}`, onchange: (e) => {
          if (e.target.checked) etat.selection.add(prop.id); else etat.selection.delete(prop.id);
          carteItem.classList.toggle('coche', e.target.checked);
          majBarreSelection();
        } }), 'Sélectionner')),
    el('div', { class: 'meta' }, `Par ${nomCompte(prop.propose_par)}`
      + `${prop.saisi_par ? ` (saisi par ${prop.chef_id ? 'l\'équipier ' : ''}${nomCompte(prop.saisi_par)})` : ''}, ${dateRelative(prop.propose_le)}`,
      Date.now() - new Date(prop.propose_le).getTime() > 2 * 864e5
        && el('span', { class: `age-proposition${ancienne(prop) ? ' ancienne' : ''}`, text: ` (${depuisQuand(prop.propose_le)})` }),
      ' ', boutonAuteur(prop)),
    // saisie d'un équipier : son chef la valide d'abord, sur sa carte (l'administration peut la valider sans attendre)
    prop.chef_id && el('p', { class: `message ${prop.chef_vu_le ? 'ok' : 'info'} etat-chef`, text: prop.chef_vu_le
      ? `✓ Validée par le chef ${nomCompte(prop.chef_id)} ${dateRelative(prop.chef_vu_le)}${prop.corrige_par === prop.chef_id ? ' (corrigée par lui)' : ''}.`
      : `Pas encore vue par le chef ${nomCompte(prop.chef_id)} : vous pouvez la valider sans attendre.` }),
    parent && el('div', { class: 'message info' },
      el('p', { text: `Notée sur le signalement « ${parent.donnees?.surnom || 'sans surnom'} », pas encore validé : `
        + 'validez d\'abord ce signalement (cette visite lui sera alors rattachée).' }),
      el('button', { type: 'button', class: 'secondaire', text: 'Aller au signalement',
        onclick: () => defilerVers(`prop-${parent.id}`) })),
    !p && !parent && prop.type !== 'nouveau_point' && el('p', { class: 'message erreur', text: prop.signalement_id && !prop.point_id
      ? 'Le signalement de cette personne n\'est plus en attente : actualisez.' : 'Le point concerné n\'existe plus.' }),
    ...corps,
    prop.corrige_par && mentionCorrection(prop),
    commentaire,
    el('div', { class: 'rangee-boutons' },
      el('button', { class: 'succes', text: '✓ Valider', onclick: (e) => traiter(prop, 'valider', commentaire.value, e.currentTarget) }),
      el('button', { class: 'danger', text: '✕ Refuser', onclick: () => ouvrirRefus(prop, zoneRefus, commentaire.value) }),
      el('button', { class: 'secondaire', text: '✎ Corriger', 'aria-expanded': String(etat.correction === prop.id),
        onclick: () => { etat.correction = etat.correction === prop.id ? null : prop.id; ongletValidation(); defilerVers(`prop-${prop.id}`); } }),
      lat != null && el('button', { class: 'secondaire', text: 'Voir', onclick: () => montrer(lat, lng) }),
      lienGoogleMaps(lat, lng), boutonAuteur(prop)),
    zoneCorrection,
    zoneRefus,
  );
  return carteItem;
}

// ---------------------------------------------------------------------
// Corriger une saisie avant de la valider (faute de frappe, adresse, besoin
// mal décrit…). La version du bénévole est gardée par la base.
// ---------------------------------------------------------------------
const CHAMPS_IDENTITE = ['surnom', 'description', 'adresse', 'arrondissement', 'sexe', 'age', 'telephone'];
const LIBELLES_CORRECTION = { fait_le: 'Date de la rencontre', surnom: 'Prénom / surnom', description: 'Description', adresse: 'Adresse',
  arrondissement: 'Arrondissement', sexe: 'Sexe', age: 'Âge', telephone: 'Téléphone', nombre: 'Nombre de personnes', passage_type: 'Type de rencontre',
  dons: 'Ce qui a été donné', note: 'Note', motif: 'Motif', besoins_nouveaux: 'Besoins signalés' };

const texteBesoins = (liste) => (liste || []).map((b) => `${libelleBesoin(b)}${b.urgent ? ' (urgent)' : ''}`).join(' ; ');
function valeurLisible(k, v) {
  if (k === 'besoins_nouveaux') return texteBesoins(v) || '(aucun)';
  if (k === 'passage_type') return TYPES_PASSAGE[v] || v || '(aucune)';
  if (k === 'dons') return (v || []).map((x) => DONS[x] || x).join(', ') || '(rien)';
  if (k === 'fait_le') return v ? dateComplete(v) : '(heure de l\'envoi)';
  const t = k === 'sexe' ? SEXES[v] || v : k === 'age' ? libelleAge(v) : k === 'arrondissement' ? ARRONDISSEMENTS[v] || v : v;
  return t === '' || t == null ? '(vide)' : String(t);
}

/** « Corrigée par … » et, dépliable, ce que le bénévole avait saisi. */
function mentionCorrection(prop) {
  const avant = prop.donnees_origine || {};
  const apres = prop.donnees || {};
  const changes = Object.keys(LIBELLES_CORRECTION)
    .filter((k) => JSON.stringify(avant[k] ?? null) !== JSON.stringify(apres[k] ?? null));
  return el('details', { class: 'mention-correction' },
    el('summary', { text: `✎ Corrigée par ${nomCompte(prop.corrige_par)}, ${dateRelative(prop.corrige_le)} : voir la saisie d'origine` }),
    changes.length
      ? el('table', { class: 'diff' },
        el('tr', {}, el('th', { text: 'Champ' }), el('th', { text: 'Saisie du bénévole' }), el('th', { text: 'Corrigé' })),
        changes.map((k) => el('tr', {}, el('td', { text: LIBELLES_CORRECTION[k] }),
          el('td', { class: 'avant', text: valeurLisible(k, avant[k]) }), el('td', { class: 'apres', text: valeurLisible(k, apres[k]) }))))
      : el('p', { class: 'doux', text: 'Aucune différence visible.' }));
}

/**
 * Ce que deviendra la saisie selon ses besoins : un passage sans besoin n'est
 * pas une ligne de la main courante ; avec un besoin, c'est un signalement.
 */
function effetDesBesoins(prop, n) {
  const d = prop.donnees || {};
  if (prop.type === 'besoin') return n ? '' : 'Cette saisie n\'a pas de rencontre : il faut au moins un besoin (sinon, refusez-la).';
  if (prop.type === 'passage') {
    return n ? 'Avec un besoin, ce passage est un signalement : une ligne dans la main courante.'
      : 'Sans besoin, ce sera un simple passage : pas de ligne dans la main courante.';
  }
  return n ? '' : d.passage_type ? 'Aucun besoin : la rencontre sera enregistrée comme un passage, sans ligne dans la main courante.'
    : 'Aucun besoin : pas de ligne dans la main courante.';
}

/** Besoins corrigés : ceux déjà saisis gardent leur ordre (et leurs autres champs), les nouveaux suivent. */
function besoinsCorriges(avant, lus) {
  const restants = new Map(lus.map((b) => [b.categorie, b]));
  const liste = [];
  for (const b of avant) {
    const n = restants.get(b.categorie);
    if (!n) continue;
    liste.push({ ...b, precisions: n.precisions, urgent: n.urgent });
    restants.delete(b.categorie);
  }
  return [...liste, ...restants.values()];
}

/** Mêmes réponses aux questions ajoutées (réponses vides et ordre des clés ignorés). */
function memesReponses(a = {}, b = {}) {
  const net = (o) => JSON.stringify(Object.entries(o || {}).filter(([, r]) => r !== null && r !== '' && !(Array.isArray(r) && !r.length))
    .sort(([x], [y]) => x.localeCompare(y)));
  return net(a) === net(b);
}

function formulaireCorrection(prop) {
  const d = prop.donnees || {};
  const identite = ['nouveau_point', 'modification'].includes(prop.type);
  // modification : seuls les champs proposés par le bénévole se corrigent
  const corrigeable = (k) => identite && (prop.type === 'nouveau_point' || k in d);
  const besoins = d.besoins_nouveaux || [];
  // besoins ajoutables et retirables (un besoin saisi au lieu d'un passage, ou l'inverse) ;
  // pas pour un lieu habituel, ni pour un simple « réglé » envoyé depuis une fiche
  const avecBesoins = ['nouveau_point', 'passage', 'besoin'].includes(prop.type) && d.nature !== 'spot'
    && (prop.type !== 'besoin' || besoins.length > 0);
  const rencontre = ['nouveau_point', 'passage'].includes(prop.type) && !!d.passage_type;
  const effet = el('p', { class: 'aide effet-besoins', 'aria-live': 'polite' });
  const dons = el('div', { class: 'dons-correction', hidden: d.passage_type !== 'visite' }, champDons('dons', d.dons || []));
  // questions ajoutées (Paramètres) : celles d'un signalement, ou celles sur la personne d'une modification
  const questions = (avecBesoins || (prop.type === 'modification' && d.colonnes_personne))
    && champsColonnes({ ...d.colonnes, ...d.colonnes_personne }, { personne: prop.type === 'modification' });
  const form = el('form', { class: 'formulaire-correction', oninput: marquerModifie },
    el('p', { class: 'titre-refus', text: 'Corriger la saisie, puis la valider' }),
    corrigeable('surnom') && [el('label', { for: 'c-surnom', text: 'Prénom, surnom ou signe particulier' }),
      el('input', { id: 'c-surnom', name: 'surnom', type: 'text', maxlength: 60, value: d.surnom || '' })],
    corrigeable('description') && [el('label', { for: 'c-description', text: 'Description du lieu, observations' }),
      el('textarea', { id: 'c-description', name: 'description', maxlength: 500, text: d.description || '' })],
    (corrigeable('adresse') || corrigeable('arrondissement')) && champsLieu({ adresse: d.adresse, arrondissement: d.arrondissement }),
    'nombre' in d && d.passage_type !== 'absent' && champPersonnes(d.nombre),
    corrigeable('sexe') && champSexe(d.sexe || ''),
    corrigeable('age') && champAge(d.age || ''),
    corrigeable('telephone') && champTelephone(d.telephone),
    rencontre && el('fieldset', { class: 'type-rencontre-correction' }, el('legend', { text: 'Type de rencontre' }),
      Object.entries(TYPES_PASSAGE).map(([v, lib]) => el('label', { class: 'inline' },
        el('input', { type: 'radio', name: 'passage_type', value: v, checked: v === d.passage_type,
          onchange: () => { dons.hidden = v !== 'visite'; } }), lib))),
    rencontre && dons,
    (d.passage_type || d.hors_maraude) && [el('label', { for: 'c-note', text: d.passage_type ? 'Note sur la rencontre' : 'Note' }),
      el('textarea', { id: 'c-note', name: 'note', maxlength: 500, text: d.note || '' })],
    avecBesoins && [champBesoins('Besoins signalés (requête, suite à donner)', { valeurs: besoins, precisions: false }), effet],
    questions,
    prop.type === 'archivage' && [el('label', { for: 'c-motif', text: 'Motif' }),
      el('textarea', { id: 'c-motif', name: 'motif', maxlength: 500, text: d.motif || '' })],
    el('p', { class: 'aide', text: 'La saisie d\'origine du bénévole est gardée : elle reste consultable sur cette proposition.' }),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', class: 'succes', text: 'Enregistrer la correction' }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler',
        onclick: () => { etat.correction = null; ongletValidation(); } })));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = lireFormulaire(form);
    const corrige = { ...d };
    const champs = { surnom: v.surnom || '', description: v.description || '', adresse: v.adresse || '',
      arrondissement: lireArrondissement(v), sexe: v.sexe || '', age: lireAge(v), telephone: v.telephone || '' };
    for (const k of CHAMPS_IDENTITE) if (corrigeable(k)) corrige[k] = champs[k];
    if (d.passage_type || d.hors_maraude) corrige.note = v.note || '';
    if (v.nombre) corrige.nombre = lireNombre(v);
    if (rencontre) {
      corrige.passage_type = v.passage_type || d.passage_type;
      const coches = corrige.passage_type === 'visite' ? v.dons || [] : [];
      // même choix dans un autre ordre : rien de changé
      const memes = coches.length === (d.dons || []).length && coches.every((x) => (d.dons || []).includes(x));
      corrige.dons = memes ? d.dons || [] : coches;
      if (!('dons' in d) && !corrige.dons.length) delete corrige.dons;
    }
    if (avecBesoins) {
      const lus = lireBesoins(form);
      if (prop.type === 'besoin' && !lus.length) { toast(effetDesBesoins(prop, 0), 'erreur'); return; }
      corrige.besoins_nouveaux = besoinsCorriges(besoins, lus);
      if (!('besoins_nouveaux' in d) && !corrige.besoins_nouveaux.length) delete corrige.besoins_nouveaux;
    }
    if (prop.type === 'archivage') corrige.motif = v.motif || '';
    if (questions) {
      const lues = lireColonnes(form, { effacer: true });
      for (const cle of ['colonnes', 'colonnes_personne']) {
        if (memesReponses(lues[cle], d[cle])) continue;
        if (Object.keys(lues[cle]).length) corrige[cle] = lues[cle]; else delete corrige[cle];
      }
    }
    if (JSON.stringify(corrige) === JSON.stringify(d)) { toast('Rien n\'a été changé.'); return; }
    const bouton = form.querySelector('button[type=submit]');
    bouton.disabled = true;
    const { error } = await sb.from('propositions').update({ donnees: corrige }).eq('id', prop.id).eq('statut', 'en_attente');
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    etat.correction = null;
    toast('Correction enregistrée : relisez, puis validez.', 'ok');
    sobriete.signature = null;
    await charger();
  });
  if (avecBesoins) {
    const majEffet = () => {
      effet.textContent = effetDesBesoins(prop, form.querySelectorAll('input[name=besoin_categorie]:checked').length);
      effet.hidden = !effet.textContent;
    };
    form.addEventListener('change', majEffet);
    majEffet();
  }
  return form;
}

// ---------------------------------------------------------------------
// Corriger un signalement déjà validé (onglets À faire et Main courante ;
// administrateurs et coordinateurs) : la ligne de la main courante change et la
// feuille Google est recopiée par la base. La saisie d'origine du bénévole est
// gardée ; la correction peut être reportée sur la fiche et sur ses besoins.
// ---------------------------------------------------------------------
async function corrigerSignalementValide(id, bouton) {
  if (bouton) bouton.disabled = true;
  const { data: prop, error } = await sb.from('propositions').select('*').eq('id', id).maybeSingle();
  if (bouton) bouton.disabled = false;
  if (error || !prop) { toast(error ? messageErreur(error) : 'Signalement introuvable.', 'erreur'); return; }
  if (prop.statut !== 'validee') {
    toast(prop.statut === 'en_attente' ? 'Pas encore validé : corrigez-le dans « À valider ».' : 'Ce signalement a été refusé.', 'erreur');
    return;
  }
  ouvrirPanneau(formulaireCorrectionValidee(prop));
}

function formulaireCorrectionValidee(prop) {
  const d = donneesSignalement(prop); // une visite : la fiche, complétée par la saisie
  const brut = prop.donnees || {};
  const fiche = pointPar(prop.point_id);
  const besoins = brut.besoins_nouveaux || [];
  const quand = new Date(brut.fait_le || prop.propose_le);
  const nom = fiche?.surnom || d.surnom || 'sans surnom';
  const avecNote = !!(brut.passage_type || brut.hors_maraude);
  // questions ajoutées : réponses de la saisie, celles sur la personne complétées par sa fiche
  const surLaPersonne = Object.fromEntries(colonnesAjoutees().filter((c) => c.rattachement === 'personne')
    .map((c) => [c.id, brut.colonnes_personne?.[c.id] ?? fiche?.colonnes?.[c.id] ?? null]).filter(([, r]) => r !== null));
  const questions = champsColonnes({ ...surLaPersonne, ...brut.colonnes });
  const form = el('form', { class: 'formulaire-correction-validee', 'data-saisie': '' },
    el('h2', { text: 'Corriger le signalement' }),
    el('p', { class: 'message info', text: 'Ce signalement est déjà dans la main courante : la correction remplace sa ligne (et celle '
      + `de la feuille Google, si la copie automatique est en marche). La saisie d'origine de ${nomCompte(prop.propose_par)} est gardée.`
      + (etat.admin ? ' Pour changer qui l\'a fait : « 👤 Qui et quand ».' : '') }),
    el('label', { for: 'cv-jour', text: brut.hors_maraude && !brut.passage_type ? 'Date et heure' : 'Date et heure de la rencontre' }),
    el('div', { class: 'ligne-date-heure' },
      el('input', { type: 'date', id: 'cv-jour', name: 'jour', value: jourLocal(quand), max: jourLocal(new Date()), required: true }),
      el('input', { type: 'time', name: 'heure', value: heureLocale(quand), required: true, 'aria-label': 'Heure' })),
    el('label', { for: 'cv-surnom', text: 'Prénom, surnom ou signe particulier' }),
    el('input', { id: 'cv-surnom', name: 'surnom', type: 'text', maxlength: 60, value: d.surnom || '' }),
    el('label', { for: 'cv-description', text: 'Description du lieu, observations' }),
    el('textarea', { id: 'cv-description', name: 'description', maxlength: 500, text: d.description || '' }),
    champsLieu({ adresse: d.adresse, arrondissement: d.arrondissement }),
    champSexe(d.sexe || ''),
    champAge(d.age || ''),
    champTelephone(d.telephone),
    avecNote && [el('label', { for: 'cv-note', text: brut.passage_type ? 'Note sur la rencontre' : 'Note' }),
      el('textarea', { id: 'cv-note', name: 'note', maxlength: 500, text: brut.note || '' })],
    besoins.map((b, i) => el('fieldset', { class: 'besoin-corrige' },
      el('legend', { text: besoins.length > 1 ? `Besoin signalé (${i + 1})` : 'Besoin signalé' }),
      el('label', { for: `cv-categorie-${i}`, text: 'Catégorie' }),
      el('select', { id: `cv-categorie-${i}`, name: `categorie_${i}` },
        Object.entries(CATEGORIES_BESOIN).map(([c, t]) => el('option', { value: c, text: t, selected: c === b.categorie }))),
      el('textarea', { name: `precisions_${i}`, maxlength: 500, 'aria-label': 'Précisions', text: b.precisions || '' }),
      el('label', { class: 'inline' }, el('input', { type: 'checkbox', name: `urgent_${i}`, checked: !!b.urgent }), 'Urgent'))),
    questions,
    fiche && el('label', { class: 'inline case-report' }, el('input', { type: 'checkbox', name: 'fiche', checked: true }),
      el('span', { text: `Reporter aussi sur la fiche de « ${nom} » (surnom, sexe, âge, téléphone, adresse)`
        + `${besoins.length ? ` et sur ${besoins.length > 1 ? 'ses besoins' : 'son besoin'}` : ''}` })),
    el('p', { class: 'aide', text: 'La correction est notée dans la chronologie de la personne (qui, quand, avant → après).' }),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', class: 'succes', text: 'Enregistrer la correction' }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler',
        onclick: () => { if (abandonnerSaisie()) fermerPanneau(true); } })));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = lireFormulaire(form);
    const correction = {};
    const valeurs = { surnom: (v.surnom || '').trim(), description: (v.description || '').trim(), adresse: (v.adresse || '').trim(),
      arrondissement: lireArrondissement(v), sexe: v.sexe || '', age: lireAge(v), telephone: (v.telephone || '').trim() };
    for (const k of CHAMPS_IDENTITE) if (valeurs[k] !== String(d[k] || '')) correction[k] = valeurs[k];
    if (avecNote && (v.note || '') !== (brut.note || '')) correction.note = v.note || '';
    if (v.jour !== jourLocal(quand) || v.heure !== heureLocale(quand)) {
      const nouvelle = new Date(`${v.jour}T${v.heure}`);
      if (Number.isNaN(nouvelle.getTime())) { toast('Date ou heure illisible.', 'erreur'); return; }
      if (nouvelle > new Date()) { toast('La rencontre ne peut pas être dans le futur.', 'erreur'); return; }
      correction.fait_le = nouvelle.toISOString();
    }
    const nouveaux = besoins.map((b, i) => ({ categorie: v[`categorie_${i}`] || b.categorie, precisions: (v[`precisions_${i}`] || '').trim(),
      urgent: !!v[`urgent_${i}`] }));
    const anciens = besoins.map((b) => ({ categorie: b.categorie, precisions: (b.precisions || '').trim(), urgent: !!b.urgent }));
    if (JSON.stringify(nouveaux) !== JSON.stringify(anciens)) correction.besoins_nouveaux = nouveaux;
    if (questions) {
      const lues = lireColonnes(form, { effacer: true });
      if (!memesReponses(lues.colonnes, brut.colonnes)) correction.colonnes = lues.colonnes;
      if (!memesReponses(lues.colonnes_personne, surLaPersonne)) correction.colonnes_personne = lues.colonnes_personne;
    }
    if (!Object.keys(correction).length) { toast('Rien n\'a été changé.'); return; }
    const bouton = form.querySelector('button[type=submit]');
    bouton.disabled = true;
    const { error } = await sb.rpc('corriger_signalement', { p_id: prop.id, p_donnees: correction, p_fiche: !!v.fiche });
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    fermerPanneau(true);
    toast('Signalement corrigé : la main courante est à jour.', 'ok');
    mc.charge = null;
    sobriete.signature = null;
    await charger();
  });
  return form;
}

// ---------------------------------------------------------------------
// Qui et quand (administrateurs, à tout moment) : formulaire commun (ui.js).
// ---------------------------------------------------------------------
const optionsAuteur = () => ({ comptes: etat.comptes, nomCompte, apres: async () => {
  mc.charge = null;
  sobriete.signature = null;
  await charger();
} });

/** Bouton « 👤 Qui et quand » d'une saisie (signalement, passage, besoin). */
const boutonAuteur = (prop) => etat.admin && auteurModifiable(prop)
  && boutonQuiEtQuand(() => ouvrirPanneau(formulaireAuteur(prop, optionsAuteur())));

/** Même bouton, pour un passage ou un besoin connu par l'id de sa saisie (fiche). */
const boutonAuteurDe = (propositionId) => etat.admin && propositionId
  && boutonQuiEtQuand((bouton) => ouvrirQuiEtQuand(propositionId, optionsAuteur(), bouton));

/** « ✎ corrigée le 5 déc. par Alice » (main courante). */
const mentionCorrigee = (prop) => prop?.corrige_le && el('small', { class: 'mention-corrigee',
  text: `✎ corrigée le ${jourLisible(prop.corrige_le)} par ${nomCompte(prop.corrige_par)}` });
/** Bouton « ✎ Corriger » d'une ligne validée de la main courante. */
const boutonCorrigerLigne = (prop) => prop?.statut === 'validee' && el('button', { type: 'button', class: 'secondaire petit corriger-ligne',
  text: '✎ Corriger', title: 'Corriger ce signalement', onclick: (e) => corrigerSignalementValide(prop.id, e.currentTarget) });

/** Bouton « 🗑 Supprimer » d'une ligne validée de la main courante (administrateurs). */
const boutonSupprimerLigne = (prop, ligne, cellules) => etat.admin && prop?.statut === 'validee' && el('button', { type: 'button',
  class: 'danger petit supprimer-ligne', text: '🗑 Supprimer', title: 'Supprimer cette ligne de la main courante',
  onclick: () => ouvrirPanneau(formulaireSuppressionLigne(prop, ligne, cellules)) });

/** Nom court d'un besoin dans les choix (« Autre » : son texte). */
const nomBesoin = (b) => (b.categorie === 'autre' && b.precisions) || CATEGORIES_BESOIN[b.categorie] || b.categorie;

/** Statut de la ligne changé (scinder, regrouper) : tableau redessiné, sans tout relire. */
function redessinerMainCourante() {
  const resultats = $('resultats-main-courante');
  if (resultats) afficherMainCourante(resultats);
}

/**
 * « ✂ Scinder » : sur la ligne commune d'un signalement qui a plusieurs besoins (hors soins,
 * déjà à part), met un besoin sur sa propre ligne, avec son propre statut (une ligne de
 * suivi_signalements à sa catégorie ; elle reprend le statut écrit de la ligne commune).
 */
const boutonScinder = (prop, ligne) => {
  const categories = [...new Set((ligne?.besoins || []).map((b) => b.categorie))];
  if (!prop || ligne.cle !== '' || categories.length < 2) return false;
  return el('button', { type: 'button', class: 'secondaire petit scinder-ligne', text: '✂ Scinder',
    title: 'Mettre un des besoins sur sa propre ligne', onclick: () => ouvrirPanneau(formulaireScinder(prop, categories)) });
};

function formulaireScinder(prop, categories) {
  const besoins = donneesSignalement(prop).besoins_nouveaux || [];
  const form = el('form', { class: 'formulaire-scinder' },
    el('h2', { text: 'Scinder la ligne' }),
    el('p', { class: 'aide', text: 'Le besoin choisi passe sur sa propre ligne, avec son propre statut (dans l\'application '
      + 'et dans la feuille Google). Les autres besoins restent ensemble. « Regrouper » le remet sur la ligne commune.' }),
    el('fieldset', {}, el('legend', { text: 'Quel besoin mettre sur sa propre ligne ?' }),
      categories.map((c, i) => el('label', { class: 'inline' },
        el('input', { type: 'radio', name: 'categorie', value: c, required: true, checked: i === 0 }),
        besoins.filter((b) => b.categorie === c).map(nomBesoin).join(', ')))),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: '✂ Scinder' }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler', onclick: () => fermerPanneau(true) })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { categorie } = lireFormulaire(form);
    const statut = etat.suivis.get(cleSuivi(prop.id, '')) || '';
    const bouton = form.querySelector('button[type=submit]');
    bouton.disabled = true;
    const { error } = await sb.from('suivi_signalements').upsert({ proposition_id: prop.id, categorie, statut,
      modifie_le: new Date().toISOString(), modifie_par: etat.profil.id }, { onConflict: 'proposition_id,categorie' });
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    etat.suivis.set(cleSuivi(prop.id, categorie), statut);
    fermerPanneau(true);
    toast('Besoin mis sur sa propre ligne.', 'ok');
    redessinerMainCourante();
  });
  return form;
}

/** « ⤺ Regrouper » : remet un besoin scindé sur la ligne commune (son statut à part est oublié). */
const boutonRegrouper = (prop, ligne) => prop && ligne && ligne.cle !== '' && ligne.cle !== 'soin'
  && el('button', { type: 'button', class: 'secondaire petit regrouper-ligne', text: '⤺ Regrouper',
    title: 'Remettre ce besoin sur la ligne commune du signalement', onclick: async (e) => {
      const cle = cleSuivi(prop.id, ligne.cle);
      if (etat.suivis.get(cle) && !confirm(`Remettre ce besoin sur la ligne commune ? Son statut « ${etat.suivis.get(cle)} » sera oublié.`)) return;
      e.currentTarget.disabled = true;
      const { error } = await sb.from('suivi_signalements').delete().eq('proposition_id', prop.id).eq('categorie', ligne.cle);
      if (error) { e.currentTarget.disabled = false; toast(messageErreur(error), 'erreur'); return; }
      etat.suivis.delete(cle);
      toast('Besoin remis sur la ligne commune.', 'ok');
      redessinerMainCourante();
    } });

/**
 * Supprimer une ligne validée de la main courante (et de la feuille Google). Avec une
 * rencontre, l'administrateur choisit : garder le passage (un passage saisi comme un
 * besoin) ou tout supprimer (erreur, essai, doublon). Corbeille 30 jours.
 */
function formulaireSuppressionLigne(prop, ligne, c) {
  const d = prop.donnees || {};
  const rencontre = !!d.passage_type;
  const choix = (valeur, titre, texte) => el('label', { class: 'inline choix-suppression' },
    el('input', { type: 'radio', name: 'quoi', value: valeur, required: true }),
    el('span', {}, el('strong', { text: titre }), el('br'), texte));
  // plusieurs besoins dans le signalement : on peut n'en supprimer qu'un (les autres lignes restent)
  const plusieurs = (donneesSignalement(prop).besoins_nouveaux || []).length > 1;
  const unSeul = plusieurs ? [...new Set((ligne?.besoins || []).map((b) => b.categorie))].map((cat) => choix(`besoin:${cat}`,
    `Seulement le besoin « ${ligne.besoins.filter((b) => b.categorie === cat).map(nomBesoin).join(', ')} »`,
    'Signalé par erreur. Les autres besoins du signalement restent dans la main courante.')) : [];
  const ficheAussi = prop.type === 'nouveau_point'
    ? ' Si c\'est ce signalement qui a créé la fiche et qu\'elle n\'a rien d\'autre, la fiche est supprimée aussi.' : '';
  const form = el('form', { class: 'formulaire-suppression-ligne' },
    el('h2', { text: 'Supprimer la ligne' }),
    el('div', { class: 'carte-item resume-ligne' },
      el('div', { class: 'titre', text: c[7] || 'Sans prénom ni signe particulier' }),
      el('div', { class: 'meta', text: [texteCellule(c[COL_HORODATEUR]), c[3] && String(c[3]), c[COL_SIGNALE_PAR]].filter(Boolean).join(' · ') }),
      el('div', { text: `Requête : ${c[10]}` }),
      c[11] && el('div', { class: 'doux', text: c[11] })),
    rencontre || plusieurs
      ? el('fieldset', {}, el('legend', { text: 'Que faut-il supprimer ?' }),
        unSeul,
        rencontre && choix('passage', plusieurs ? 'Tous les besoins : c\'était un passage' : 'Seulement le besoin : c\'était un passage',
          'La personne a bien été rencontrée. La ligne et ses besoins disparaissent ; le passage reste dans son historique '
          + `(${TYPES_PASSAGE[d.passage_type] || d.passage_type}${(d.dons || []).length ? ` : ${(d.dons || []).map((x) => DONS[x] || x).join(', ')}` : ''}).`),
        choix('tout', 'Tout : erreur, essai ou doublon', rencontre
          ? `Le signalement (toutes ses lignes), ses besoins et le passage noté avec disparaissent.${ficheAussi}`
          : `Le signalement (toutes ses lignes) et ses besoins disparaissent.${ficheAussi}`))
      : el('p', { text: `La ligne et ses besoins disparaissent.${ficheAussi}` }),
    el('p', { class: 'aide', text: 'Elle disparaît aussi de la feuille Google (si la copie automatique est en marche). '
      + 'Vous pourrez la restaurer pendant 30 jours : onglet Données, Corbeille.' }),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', class: 'danger', text: '🗑 Supprimer la ligne' }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler', onclick: () => fermerPanneau(true) })));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const quoi = (rencontre || plusieurs) ? lireFormulaire(form).quoi : 'tout';
    const garder = rencontre && quoi === 'passage';
    const categorie = quoi.startsWith('besoin:') ? quoi.slice(7) : null;
    const bouton = form.querySelector('button[type=submit]');
    bouton.disabled = true;
    const { data, error } = await sb.rpc('supprimer_signalement', categorie
      ? { p_id: prop.id, p_garder_passage: false, p_categorie: categorie } : { p_id: prop.id, p_garder_passage: garder });
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    fermerPanneau(true);
    toast(categorie ? 'Besoin supprimé (corbeille, 30 jours).' : data?.fiche ? 'Ligne supprimée, avec la fiche que ce signalement avait créée (corbeille, 30 jours).'
      : garder ? 'Ligne supprimée : le passage est gardé (corbeille, 30 jours).' : 'Ligne supprimée (corbeille, 30 jours).', 'ok');
    mc.charge = null;
    sobriete.signature = null;
    await charger();
  });
  return form;
}

/** Refus en deux temps : choisir un motif (ou l'écrire), puis confirmer. */
function ouvrirRefus(prop, zone, texte) {
  const motif = el('input', { type: 'text', class: 'motif-refus', maxlength: 500, value: texte,
    placeholder: 'Ou écrivez le motif', 'aria-label': 'Motif du refus' });
  const puces = PARAMETRES.motifs_refus.map((m) => el('button', { type: 'button', class: 'puce-motif', 'aria-pressed': String(m === texte), text: m,
    onclick: () => {
      motif.value = m;
      for (const b of puces) b.setAttribute('aria-pressed', String(b.textContent === m));
    } }));
  motif.addEventListener('input', () => { for (const b of puces) b.setAttribute('aria-pressed', String(b.textContent === motif.value)); });
  zone.replaceChildren(
    el('p', { class: 'titre-refus', text: 'Pourquoi refuser ? Le bénévole verra ce motif dans « Mes propositions ».' }),
    el('div', { class: 'motifs-refus' }, puces),
    motif,
    el('div', { class: 'rangee-boutons' },
      el('button', { class: 'danger', text: 'Confirmer le refus', onclick: (e) => traiter(prop, 'refuser', motif.value, e.currentTarget) }),
      el('button', { class: 'secondaire', text: 'Annuler', onclick: () => { zone.hidden = true; } })));
  zone.hidden = false;
  zone.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function fusionner(prop, point, commentaire, bouton) {
  if (!confirm(`Fusionner ce signalement avec « ${point.surnom || 'sans surnom'} » ? `
    + 'Il deviendra une visite de cette personne au lieu d\'un nouveau point.')) return;
  bouton.disabled = true;
  const { error } = await sb.rpc('fusionner_proposition',
    { p_id: prop.id, p_point: point.id, p_commentaire: commentaire || null });
  if (error) { toast(messageErreur(error), 'erreur'); bouton.disabled = false; return; }
  toast('Fusionné avec la personne déjà sur la carte.', 'ok');
  surbrillance?.remove();
  await charger();
}

/** Deux signalements en attente de la même personne : on valide l'un, puis on y fusionne l'autre. */
async function fusionnerDeuxSignalements(prop, autre, commentaire, bouton) {
  const nom = autre.donnees.surnom || 'sans surnom';
  if (!confirm(`Valider le signalement « ${nom} », puis y fusionner celui-ci ? `
    + 'Ce signalement deviendra une visite de cette personne au lieu d\'un second point.')) return;
  bouton.disabled = true;
  const { data: point, error } = await sb.rpc('valider_proposition', { p_id: autre.id, p_commentaire: null });
  if (error) { toast(messageErreur(error), 'erreur'); bouton.disabled = false; return; }
  const res = await sb.rpc('fusionner_proposition', { p_id: prop.id, p_point: point, p_commentaire: commentaire || null });
  if (res.error) {
    toast(`« ${nom} » est validé, mais la fusion a échoué : ${messageErreur(res.error)}. Réessayez avec « Fusionner avec ».`, 'erreur');
  } else {
    toast('Les deux signalements sont réunis en une seule personne.', 'ok');
  }
  surbrillance?.remove();
  await charger();
}

async function traiter(prop, action, commentaire, bouton) {
  bouton.disabled = true;
  const { error } = action === 'valider'
    ? await sb.rpc('valider_proposition', { p_id: prop.id, p_commentaire: commentaire || null })
    : await sb.rpc('refuser_proposition', { p_id: prop.id, p_motif: commentaire || null });
  if (error) { toast(messageErreur(error), 'erreur'); bouton.disabled = false; return; }
  toast(action === 'valider' ? 'Validé.' : 'Refusé.', action === 'valider' ? 'ok' : '');
  surbrillance?.remove();
  // propositions affichées après celle-ci, puis avant : on enchaîne sur la suivante
  const cartes = [...document.querySelectorAll('#onglet-validation [id^="prop-"]')].map((x) => x.id);
  const i = cartes.indexOf(`prop-${prop.id}`);
  const suivantes = i < 0 ? [] : [...cartes.slice(i + 1), ...cartes.slice(0, i).reverse()];
  await charger();
  const suivante = suivantes.find((id) => document.getElementById(id));
  if (suivante) defilerVers(suivante);
}

// ---------------------------------------------------------------------
// Onglet « Points »
// ---------------------------------------------------------------------
function ongletPoints() {
  const zone = vider($('onglet-points'));
  const regroupement = lireRegroupement('points', 'arrondissement');
  const recherche = el('input', { type: 'search', placeholder: 'Rechercher un surnom, une adresse, un code postal…', value: etat.recherche });
  const archives = el('label', { class: 'inline' }, el('input', { type: 'checkbox', checked: etat.voirArchives }), 'Archivés');
  const liste = el('div');
  if (!etat.voirArchives) zone.append(tableauRecapitulatif(etat.points.filter((p) => p.statut === 'actif' && filtrer(p))), blocAbsences());
  zone.append(el('div', { class: 'barre-recherche' }, recherche, archives),
    el('div', { class: 'barre-recherche' }, choixRegroupement('points', ['arrondissement', 'type', 'visite', 'aucun'], regroupement)),
    liste);

  const remplir = () => {
    vider(liste);
    const mots = motsRecherche(etat.recherche);
    const tries = etat.points
      .filter((p) => (etat.voirArchives ? p.statut === 'archive' : p.statut === 'actif'))
      .filter((p) => !etat.filtres || correspond(p, etat.filtres))
      .sort((a, b) => (urgentPoint(b) - urgentPoint(a)) || (new Date(a.vu_le || 0) - new Date(b.vu_le || 0)));
    // recherche : surnom d'abord, puis adresse ou code postal, puis description et téléphone
    const items = mots.length ? trierRecherche(tries, mots, (p) => p, (p) => p.telephone || '') : tries;
    if (!items.length) { liste.append(el('p', { class: 'vide', text: 'Aucun point.' })); return; }
    afficherParRubriques(liste, items, regroupement, (p) => p, cartePoint,
      (ps) => { const u = ps.filter(urgentPoint).length; return u ? `dont ${u} urgent${u > 1 ? 's' : ''}` : ''; });
  };
  recherche.addEventListener('input', () => { etat.recherche = recherche.value; remplir(); });
  // le récapitulatif ne compte que les points actifs : il disparaît quand on regarde les archivés
  archives.querySelector('input').addEventListener('change', (e) => { etat.voirArchives = e.target.checked; ongletPoints(); });
  remplir();
}

/** Nombre d'absences d'affilée d'une personne présente sur la carte s'il atteint le seuil (Paramètres), sinon 0. */
function absencesRepetees(p) {
  const n = p.statut === 'actif' ? etat.absences.get(p.id)?.absences || 0 : 0;
  return n >= PARAMETRES.absences.seuil ? n : 0;
}

/** « 2 besoins à faire seront fermés, dont 1 en cours. » (départ d'une personne), sinon ''. */
function besoinsFermesAuDepart(p) {
  const b = p.besoinsOuverts || [];
  if (!b.length) return '';
  const enCours = b.filter((x) => x.en_cours_le).length;
  return `${nb(b.length, 'besoin à faire sera fermé', 'besoins à faire seront fermés')}${enCours ? `, dont ${enCours} en cours` : ''}.`;
}

/** Archiver la fiche d'une personne partie, après confirmation (besoins fermés annoncés). */
async function archiverPoint(p, bouton) {
  const fermes = besoinsFermesAuDepart(p);
  if (!confirm(`Archiver « ${p.surnom || 'sans surnom'} » (personne partie) ?\n\n${fermes ? `${fermes}\n` : ''}`
    + 'La fiche reste consultable (case « Archivés ») et revient sur la carte au prochain passage où la personne est vue.')) return;
  bouton.disabled = true;
  const { error } = await sb.from('points').update({ statut: 'archive', modifie_le: new Date().toISOString() }).eq('id', p.id);
  bouton.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  toast('Fiche archivée.', 'ok');
  await charger();
}

/** Onglet Points : personnes absentes lors des N derniers passages (seuil des Paramètres). Rien d'automatique. */
function blocAbsences() {
  const seuil = PARAMETRES.absences.seuil;
  const liste = etat.points.filter(absencesRepetees)
    .sort((a, b) => absencesRepetees(b) - absencesRepetees(a) || (a.surnom || '').localeCompare(b.surnom || ''));
  if (!liste.length) return null;
  return el('details', { class: 'recapitulatif bloc-absences', open: true },
    el('summary', {}, el('strong', { text: `🚶 Absentes plusieurs fois de suite (${liste.length})` })),
    el('p', { class: 'aide', text: `Personnes absentes lors des ${seuil} derniers passages ou plus. Rien n'est automatique : `
      + 'si la personne est partie, archivez sa fiche ; elle revient sur la carte dès qu\'elle est revue.'
      + (etat.admin ? ' Nombre réglable dans Paramètres.' : '') }),
    el('ul', { class: 'liste' }, liste.map((p) => el('li', {},
      el('div', {}, el('strong', { text: p.surnom || 'Sans surnom' }),
        ` — absente lors des ${absencesRepetees(p)} derniers passages (première absence : ${dateRelative(etat.absences.get(p.id).depuis)})`),
      el('div', { class: 'rangee-boutons' },
        el('button', { class: 'secondaire', text: 'Voir', onclick: () => montrer(p.lat, p.lng) }),
        el('button', { class: 'secondaire', text: 'Archiver…', onclick: (e) => archiverPoint(p, e.currentTarget) }))))));
}

function cartePoint(p) {
  const { cle, libelle } = etatPoint(p);
  const ouvert = etat.pointOuvert === p.id;
  const absences = absencesRepetees(p);
  const item = el('article', { class: 'carte-item', id: `point-${p.id}` },
    el('div', { class: 'titre' }, el('span', { class: `etiquette ${cle}`, text: libelle }), p.surnom || 'Sans surnom'),
    el('div', { class: 'meta', text: `Vue : ${dateRelative(p.vu_le)} · créé le ${dateComplete(p.cree_le)}` }),
    p.nombre > 1 && el('div', { class: 'meta', text: texteGroupe(p.nombre) }),
    absences > 0 && el('div', { class: 'meta absences', text: `🚶 Absente lors des ${absences} derniers passages` }),
    el('div', { class: 'rangee-boutons' },
      el('button', { class: 'secondaire', text: ouvert ? 'Fermer' : 'Détails / modifier', onclick: () => {
        etat.pointOuvert = ouvert ? null : p.id; ongletPoints(); if (!ouvert) defilerVers(`point-${p.id}`);
      } }),
      el('button', { class: 'secondaire', text: 'Voir', onclick: () => montrer(p.lat, p.lng) }),
      lienGoogleMaps(p.lat, p.lng)),
  );
  if (ouvert) item.append(formulairePoint(p));
  return item;
}

function formulairePoint(p) {
  const historique = el('ol', { class: 'chronologie' }, el('li', { class: 'vide', text: 'Chargement…' }));
  const form = el('form', {},
    champsLieu(p),
    el('label', { text: 'Description du lieu, observations' }),
    el('textarea', { name: 'description', maxlength: 500 }),
    champPersonnes(p.nombre),
    champSexe(p.sexe),
    champAge(p.age),
    el('label', { text: 'Prénom, surnom ou signe particulier' }),
    el('input', { name: 'surnom', type: 'text', maxlength: 60, value: p.surnom }),
    champTelephone(p.telephone),
    champsColonnes(p.colonnes || {}, { personne: true }),
    (p.besoinsOuverts || []).length > 0 && el('div', { class: 'bloc-a-prevoir' },
      el('h3', { text: '📋 Besoins en cours' }),
      el('ul', { class: 'liste' }, p.besoinsOuverts.map((b) => ligneBesoin(b, {
        aFaire: true,
        par: nomCompte(b.signale_par),
        auteur: boutonAuteurDe(b.proposition_id),
        action: el('button', { type: 'button', class: 'secondaire petit', text: 'Marquer comme réglé',
          onclick: (e) => reglerBesoinAdmin(b, e.currentTarget) }) })))),
    el('label', { text: 'Type' }),
    el('select', { name: 'nature' },
      el('option', { value: 'personne', selected: p.nature !== 'spot', text: 'Personne rencontrée' }),
      el('option', { value: 'spot', selected: p.nature === 'spot', text: '📌 Lieu habituel (pas encore rencontré)' })),
    el('label', { text: 'Statut' }),
    el('select', { name: 'statut' },
      el('option', { value: 'actif', selected: p.statut === 'actif', text: 'Actif (visible sur la carte)' }),
      el('option', { value: 'archive', selected: p.statut === 'archive', text: 'Archivé' })),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: 'Enregistrer' }),
      el('button', { type: 'button', class: 'secondaire', text: '📍 Déplacer', onclick: () => deplacerPoint(p) }),
      etat.admin && el('button', { type: 'button', class: 'danger', text: 'Supprimer…', onclick: () => supprimerPoint(p) })),
    blocFusion(p),
    el('div', { class: 'bloc' }, el('h3', { text: '🕘 Chronologie' }),
      el('p', { class: 'aide', text: 'Signalement, passages, besoins, suivi et modifications : qui et quand (le plus récent en haut).' }),
      historique),
  );
  form.elements.description.value = p.description;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const fermes = p.statut === 'actif' && f.statut.value === 'archive' && besoinsFermesAuDepart(p);
    if (fermes && !confirm(`Archiver « ${p.surnom || 'sans surnom'} » ?\n\n${fermes}`)) return;
    const { error } = await sb.from('points').update({
      surnom: f.surnom.value.trim(),
      description: f.description.value.trim(),
      ...(() => {
        const v = lireFormulaire(form);
        return {
          sexe: v.sexe || '', age: lireAge(v), telephone: (v.telephone || '').trim(), nombre: lireNombre(v),
          adresse: (v.adresse || '').trim(), arrondissement: v.arrondissement || '',
          // réponses aux questions sur la personne (Paramètres) ; une question retirée garde sa réponse
          colonnes: Object.fromEntries(Object.entries({ ...p.colonnes, ...lireColonnes(form, { effacer: true }).colonnes_personne })
            .filter(([, r]) => r !== null)),
        };
      })(),
      nature: f.nature.value,
      statut: f.statut.value,
      modifie_le: new Date().toISOString(),
    }).eq('id', p.id);
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    toast('Point enregistré.', 'ok');
    await charger();
  });

  afficherChronologie(p, historique);
  return form;
}

async function supprimerPoint(p) {
  if (!confirm(`Supprimer « ${p.surnom || 'sans surnom'} » et tout son historique ?\n\n`
    + 'La fiche va dans la corbeille (onglet Données) : vous pourrez la restaurer pendant 30 jours. '
    + 'Si la personne a demandé l\'effacement de ses données, videz-la aussi de la corbeille.')) return;
  // .select('id') : la base renvoie les fiches réellement effacées (une règle d'accès écarte sans erreur)
  const { data, error } = await sb.from('points').delete().eq('id', p.id).select('id');
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  if (!data?.length) {
    toast('La fiche n\'a pas été supprimée : seul un administrateur peut le faire. Rechargez la page et réessayez.', 'erreur');
    await rechargerTout();
    return;
  }
  toast('Fiche mise à la corbeille (restaurable 30 jours, onglet Données).', 'ok');
  etat.pointOuvert = null;
  // retirée tout de suite de la liste, du récapitulatif et de la carte, puis tout est relu
  etat.points = etat.points.filter((x) => x.id !== p.id);
  dessinerCarte();
  dessinerOnglet();
  await rechargerTout();
}

// ---------------------------------------------------------------------
// Fusion de deux fiches de la même personne (doublon déjà validé)
// ---------------------------------------------------------------------
function blocFusion(p) {
  const zone = el('div');
  const bloc = el('details', { class: 'bloc-fusion' },
    el('summary', { text: '⇄ Fusionner un doublon dans cette fiche' }),
    el('p', { class: 'aide', text: 'Même personne sur deux fiches ? Choisissez l\'autre fiche : elle disparaît, et ses passages, '
      + 'besoins et saisies sont rattachés à celle-ci, dont les champs vides sont complétés. '
      + 'Un administrateur peut annuler la fusion pendant 30 jours (Données › Corbeille).' }),
    zone);
  bloc.addEventListener('toggle', () => {
    if (!bloc.open || zone.firstChild) return;
    const recherche = el('input', { type: 'search', placeholder: 'Chercher l\'autre fiche (surnom, adresse…)', 'aria-label': 'Chercher l\'autre fiche' });
    const liste = el('div', { class: 'candidats-fusion' });
    const remplir = () => {
      vider(liste);
      const mots = motsRecherche(recherche.value);
      const proches = etat.points.filter((x) => x.id !== p.id)
        .map((x) => ({ x, d: Math.round(distanceEntre(p, x)) })).sort((a, b) => a.d - b.d);
      // avec une recherche : surnom d'abord, puis lieu, puis description (les plus proches en tête à rang égal)
      const candidats = (mots.length ? trierRecherche(proches, mots, (c) => c.x) : proches.filter(({ d }) => d <= 500)).slice(0, 8);
      const q = mots.length;
      if (!candidats.length) {
        liste.append(el('p', { class: 'vide', text: q ? 'Aucune fiche trouvée.' : 'Aucune autre fiche à moins de 500 m : cherchez-la par son surnom ou son adresse.' }));
        return;
      }
      for (const { x, d } of candidats) {
        liste.append(el('div', { class: 'candidat-fusion' },
          el('div', {}, el('strong', { text: x.surnom || 'Sans surnom' }),
            el('div', { class: 'meta', text: [x.adresse || ARRONDISSEMENTS[x.arrondissement] || '', `à ${d} m`,
              x.statut === 'archive' ? 'archivée' : `vue ${dateRelative(x.vu_le)}`].filter(Boolean).join(' · ') })),
          el('button', { type: 'button', class: 'secondaire petit', text: 'Fusionner ici',
            onclick: (e) => fusionnerPoints(p, x, e.currentTarget) })));
      }
    };
    recherche.addEventListener('input', remplir);
    zone.append(recherche, liste);
    remplir();
  });
  return bloc;
}

async function fusionnerPoints(garde, doublon, bouton) {
  if (!confirm(`« ${doublon.surnom || 'Sans surnom'} » va disparaître : ses passages, besoins et saisies seront rattachés `
    + `à « ${garde.surnom || 'Sans surnom'} ».\n\nContinuer ?`)) return;
  bouton.disabled = true;
  const { data, error } = await sb.rpc('fusionner_points', { p_garde: garde.id, p_doublon: doublon.id });
  bouton.disabled = false;
  if (error) {
    toast(/fusionner_points|function/i.test(error.message || '')
      ? 'Fusion disponible après la mise à jour de la base (script de la phase 5).' : messageErreur(error), 'erreur');
    return;
  }
  toast(`Fiches fusionnées : ${nb(data.passages, 'passage')} et ${nb(data.besoins, 'besoin')} rattachés.`, 'ok');
  await rechargerTout();
}

// ---------------------------------------------------------------------
// Chronologie d'une personne : signalement, passages, besoins, suivi et
// modifications — qui et quand. Chargée à la demande (sobriété).
// ---------------------------------------------------------------------
const ACTIONS_JOURNAL = {
  creation: 'Création', modification: 'Modifié', archivage: 'Départ (archivé)', reactivation: 'Retour (réactivé)',
  suppression: 'Supprimé (corbeille)', restauration: 'Restauré depuis la corbeille', fusion: 'Fusion d\'un doublon',
  annulation_fusion: 'Fusion annulée', regle: 'Besoin réglé', clos: 'Besoin clos (départ)', clos_absent: 'Besoin clos (personne absente)',
  rouvert: 'Besoin rouvert',
  suivi: 'Suivi du besoin', retablissement: 'Valeurs par défaut rétablies', suppression_definitive: 'Effacé définitivement',
  purge: 'Données anciennes effacées', suppression_signalement: 'Ligne de la main courante supprimée',
  restauration_signalement: 'Ligne de la main courante restaurée', fusion_absences: 'Deux absences fusionnées',
  suppression_passage: 'Passage supprimé (corbeille)', restauration_passage: 'Passage restauré', restauration_besoin: 'Besoin restauré',
  ajout_besoin: 'Besoin ajouté à un passage', deplacement_passage: 'Passage déplacé vers une autre personne',
  deplacement_besoin: 'Besoin déplacé vers une autre personne',
};
const CHAMPS_JOURNAL = {
  surnom: 'surnom', description: 'description', adresse: 'adresse', arrondissement: 'arrondissement', sexe: 'sexe', age: 'âge',
  telephone: 'téléphone', nombre: 'nombre de personnes', lat: 'position', lng: 'position', nature: 'type', statut: 'statut', categorie: 'besoin',
  precisions: 'précisions', urgent: 'urgent', clos_absent: 'personne absente', absence: 'absence', personne: 'personne', date: 'date', responsable: 'responsable', echeance: 'échéance', en_cours_le: 'en cours',
  nom_affiche: 'nom', role: 'rôle', confiance: 'de confiance', deconnecte_le: 'déconnecté à distance',
};
const STATUTS_JOURNAL = { actif: 'actif', archive: 'archivé', a_faire: 'à faire', regle: 'réglé', clos: 'clos' };

function valeurJournal(champ, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'oui' : 'non';
  switch (champ) {
    case 'arrondissement': return ARRONDISSEMENTS[v] || v;
    case 'sexe': return SEXES[v] || v;
    case 'age': return libelleAge(v);
    case 'nature': return { personne: 'personne', spot: 'lieu habituel' }[v] || v;
    case 'statut': return STATUTS_JOURNAL[v] || v;
    case 'categorie': return CATEGORIES_BESOIN[v] || v;
    case 'responsable': return nomCompte(v);
    case 'role': return ROLES[v] || v;
    case 'echeance': return new Date(`${v}T12:00:00`).toLocaleDateString('fr-FR');
    case 'en_cours_le': case 'deconnecte_le': case 'absence': return dateComplete(v);
    default: return String(v);
  }
}

/** « adresse : « » → « 5 rue… » » pour chaque champ changé. */
function decrireChangements(ch = {}) {
  const lignes = [];
  for (const [champ, avantApres] of Object.entries(ch)) {
    if (!Array.isArray(avantApres)) continue;
    const nom = CHAMPS_JOURNAL[champ] || champ;
    if (champ === 'lng' && 'lat' in ch) continue;
    const [avant, apres] = avantApres;
    if (champ === 'lat' || champ === 'lng') {
      // « déplacé de 60 m vers le nord-est » (coordonnée inchangée : celle du centre de Paris, sans effet sur la distance)
      const [lat0, lat1] = Array.isArray(ch.lat) ? ch.lat.map(Number) : [48.86, 48.86];
      const [lng0, lng1] = Array.isArray(ch.lng) ? ch.lng.map(Number) : [2.35, 2.35];
      lignes.push([lat0, lat1, lng0, lng1].every(Number.isFinite)
        ? `déplacé de ${deplacementEnMots({ lat: lat0, lng: lng0 }, { lat: lat1, lng: lng1 })}` : 'position déplacée');
    }
    else if (avant === null && apres === null) lignes.push(`${nom} modifiées`);
    else if (valeurJournal(champ, avant) !== valeurJournal(champ, apres)) {
      lignes.push(`${nom} : ${valeurJournal(champ, avant)} → ${valeurJournal(champ, apres)}`);
    }
  }
  return lignes;
}

const parQui = (id, sinon = 'système') => (id ? nomCompte(id) : sinon);

/** Événements de la chronologie : { quand, titre, par, details[] }. */
function evenementsChronologie({ props, passages, besoins, suivis, journal }) {
  const ev = [];
  const ajouter = (quand, titre, par, details = [], prop = null) => {
    if (quand) ev.push({ quand, titre, par, details: details.filter(Boolean), prop });
  };
  // saisie faite par un administrateur au nom d'un autre bénévole
  const saisiPar = (x) => x?.saisi_par && `saisi par ${nomCompte(x.saisi_par)}`;
  const propDe = (id) => id && props.find((x) => x.id === id);
  const validation = (x) => (x.statut === 'validee'
    ? (x.traite_par ? `validé par ${nomCompte(x.traite_par)}` : 'validé d\'office')
    : x.statut === 'refusee' ? `refusé${x.commentaire_admin ? ` : ${x.commentaire_admin}` : ''}` : 'en attente de validation');
  for (const x of props) {
    const d = x.donnees || {};
    if (x.corrige_le && x.donnees_origine) {
      const avant = x.donnees_origine;
      const champs = Object.keys(LIBELLES_CORRECTION).filter((k) => JSON.stringify(avant[k] ?? null) !== JSON.stringify(d[k] ?? null));
      ajouter(x.corrige_le, x.traite_le && x.corrige_le > x.traite_le ? 'Signalement corrigé' : 'Saisie corrigée avant validation',
        parQui(x.corrige_par), champs.map((k) => `${LIBELLES_CORRECTION[k]} : ${valeurLisible(k, avant[k])} → ${valeurLisible(k, d[k])}`));
    }
    if (x.type === 'nouveau_point') {
      ajouter(d.fait_le || x.propose_le, d.nature === 'spot' ? 'Lieu habituel signalé' : 'Personne signalée', parQui(x.propose_par),
        [validation(x), x.commentaire_admin && x.statut === 'validee' ? x.commentaire_admin : null, saisiPar(x)], x);
    } else if (x.type === 'modification') {
      ajouter(x.propose_le, 'Modification proposée', parQui(x.propose_par),
        [Object.keys(d).filter((k) => CHAMPS_JOURNAL[k]).map((k) => `${CHAMPS_JOURNAL[k]} : ${valeurJournal(k, d[k])}`).join(' · '),
          validation(x)]);
    } else if (x.type === 'archivage') {
      ajouter(x.propose_le, 'Départ signalé', parQui(x.propose_par), [d.motif, validation(x)]);
    } else if (x.statut !== 'validee') {
      // passages et besoins validés : ils figurent ci-dessous tels qu'enregistrés
      ajouter(x.propose_le, `${TYPES_PROPOSITION[x.type] || x.type} proposé`, parQui(x.propose_par), [validation(x), saisiPar(x)], x);
    }
  }
  for (const ps of passages) {
    const prop = propDe(ps.proposition_id);
    ajouter(ps.fait_le, TYPES_PASSAGE[ps.type] || ps.type, parQui(ps.fait_par),
      [ps.nombre > 1 && ps.type !== 'absent' && `👥 ${ps.nombre} personnes`,
        ps.dons?.length ? ps.dons.map((c) => DONS[c] || c).join(', ') : null, ps.note, saisiPar(prop)], prop);
  }
  for (const b of besoins) {
    const nom = libelleBesoin(b);
    ajouter(b.signale_le, `Besoin signalé${b.urgent ? ' (urgent)' : ''}`, parQui(b.signale_par), [nom]);
    if (b.en_cours_le) ajouter(b.en_cours_le, 'Besoin pris en charge (en cours)', null, [nom]);
    if (b.statut === 'regle') {
      const ps = b.regle_passage_id && passages.find((x) => x.id === b.regle_passage_id);
      ajouter(b.regle_le, 'Besoin réglé', parQui(b.regle_par), [nom, ps
        ? `lors du passage du ${jourLisible(ps.fait_le)} (${(TYPES_PASSAGE[ps.type] || ps.type).toLowerCase()}, ${parQui(ps.fait_par)})`
        : 'sans passage']);
    }
    if (b.statut === 'clos' && b.clos_absent) {
      const ps = b.regle_passage_id && passages.find((x) => x.id === b.regle_passage_id);
      ajouter(b.regle_le, 'Besoin clos (personne absente)', parQui(b.regle_par),
        [nom, ps && `lors du passage du ${jourLisible(ps.fait_le)}`]);
    } else if (b.statut === 'clos') ajouter(b.regle_le, 'Besoin clos (départ de la personne)', null, [nom]);
  }
  for (const c of suivis) {
    const b = besoins.find((x) => x.id === c.besoin_id);
    ajouter(c.cree_le, 'Suivi', parQui(c.cree_par), [b && libelleBesoin(b), c.texte]);
  }
  for (const j of journal) {
    // déjà racontés par les saisies validées, les besoins ou la fusion elle-même
    if ((j.proposition_id && j.origine !== 'correction') || ['fusion', 'restauration'].includes(j.origine) && j.action === 'modification') continue;
    if (j.objet === 'besoin' && !['suivi', 'rouvert'].includes(j.action)) continue;
    const { en_cours_le: _ignore, ...changements } = j.changements || {};
    const details = decrireChangements(j.objet === 'besoin' ? changements : j.changements);
    if (j.objet === 'besoin' && !details.length) continue;
    if (j.action === 'fusion') details.push(`fiche « ${j.changements?.surnom_doublon || 'sans surnom'} » rattachée`);
    if (j.action === 'suppression_signalement') {
      const x = j.changements || {};
      details.push([x.date && `ligne du ${x.date}`, x.besoins != null && nb(Number(x.besoins), 'besoin'),
        x.passage === 'gardé' ? 'passage gardé' : x.passage === 'supprimé' ? 'passage supprimé' : ''].filter(Boolean).join(', '));
    }
    const auto = j.origine === 'archivage des inactifs';
    ajouter(j.quand, `${ACTIONS_JOURNAL[j.action] || j.action}${auto ? ' automatiquement (pas vue depuis longtemps)' : ''}`
      + `${j.origine === 'correction' ? ' (correction d\'un signalement)' : ''}`,
      auto ? null : parQui(j.par), details);
  }
  return ev.sort((a, b) => (a.quand < b.quand ? 1 : a.quand > b.quand ? -1 : 0));
}

async function afficherChronologie(p, liste) {
  const [rProps, rPassages, rBesoins, rJournal] = await Promise.all([
    sb.from('propositions').select('*').eq('point_id', p.id),
    sb.from('passages').select('id, type, dons, note, nombre, fait_le, fait_par, proposition_id').eq('point_id', p.id),
    sb.from('besoins').select('*').eq('point_id', p.id),
    sb.from('journal').select('quand, par, objet, action, origine, proposition_id, changements').eq('point_id', p.id)
      .order('quand', { ascending: false }).limit(200),
  ]);
  vider(liste);
  const erreur = [rProps, rPassages, rBesoins].find((r) => r.error)?.error;
  if (erreur) { liste.append(el('li', { class: 'vide', text: messageErreur(erreur) })); return; }
  const besoins = rBesoins.data;
  const rSuivis = besoins.length
    ? await sb.from('besoins_suivi').select('besoin_id, texte, cree_le, cree_par').in('besoin_id', besoins.map((b) => b.id))
    : { data: [] };
  const evenements = evenementsChronologie({ props: rProps.data, passages: rPassages.data, besoins,
    suivis: rSuivis.data || [], journal: rJournal.error ? [] : rJournal.data });
  if (!evenements.length) { liste.append(el('li', { class: 'vide', text: 'Rien pour l\'instant.' })); return; }
  const ligne = (e) => el('li', {},
    el('div', {}, el('strong', { text: e.titre }), ' ', el('small', { class: 'doux', text: `${dateComplete(e.quand)}${e.par ? ` · ${e.par}` : ''}` })),
    e.details.map((t) => el('div', { class: 'doux texte-libre', text: t })),
    boutonAuteur(e.prop));
  const premiers = evenements.slice(0, 30);
  liste.append(...premiers.map(ligne));
  if (evenements.length > premiers.length) {
    const plus = el('li', { class: 'plus' }, el('button', { type: 'button', class: 'lien', text: `Afficher les ${evenements.length - premiers.length} plus anciens`,
      onclick: () => { plus.replaceWith(...evenements.slice(premiers.length).map(ligne)); } }));
    liste.append(plus);
  }
  if (rJournal.error) liste.append(el('li', { class: 'vide', text: 'Modifications directes : disponibles après la mise à jour de la base (phase 5).' }));
}

// ---------------------------------------------------------------------
// Onglet « Comptes » (administrateurs) : rôles, bénévoles de confiance,
// invitations par lien, déconnexion à distance
// ---------------------------------------------------------------------
const AIDE_ROLES = {
  equipier: 'membre d\'une équipe : carte réduite (zones des maraudes du soir, sans prénom ni description), saisies '
    + 'pendant la maraude seulement, validées d\'abord par le chef de sa maraude, puis ici',
  maraudeur: 'chef de maraude : la carte et les saisies ; ses propositions attendent une validation (sauf bénévole '
    + '« de confiance ») ; valide sur sa carte les saisies de ses équipiers',
  coordinateur: 'en plus : valide les propositions, suit les besoins (À faire), règle la soirée et les points ; '
    + 'ne voit ni les comptes, ni les paramètres, ni les exports, et ne peut rien effacer',
  admin: 'tout : comptes, paramètres, sauvegardes, effacement des données',
};
const comptesUi = { invitationsOuvertes: false };

function ongletComptes() {
  const zone = vider($('onglet-comptes'));
  zone.append(
    blocInvitations(),
    el('details', { class: 'carte-item aide-roles' },
      el('summary', { text: 'Qui peut faire quoi ?' }),
      el('ul', { class: 'doux liste-aide' }, Object.entries(AIDE_ROLES).map(([r, t]) => el('li', {}, el('strong', { text: ROLES[r] }), ` : ${t}.`)))),
    el('p', { class: 'doux', text: 'Un compte créé sans lien d\'invitation arrive « En attente » : vérifiez qu\'il s\'agit bien '
      + 'd\'un bénévole avant de l\'activer.' }));
  for (const c of etat.comptes) zone.append(carteCompte(c));
}

function carteCompte(c) {
  const moi = c.id === etat.profil.id;
  const nom = c.nom_affiche || c.email || '(sans nom)';
  const select = el('select', { 'aria-label': `Rôle de ${nom}` },
    Object.entries(ROLES).map(([v, lib]) => el('option', { value: v, selected: v === c.role, text: lib })));
  select.addEventListener('change', async () => {
    if (moi && select.value !== 'admin'
        && !confirm('Vous allez retirer vos propres droits d\'administrateur. Continuer ?')) { select.value = c.role; return; }
    const { error } = await sb.from('profils').update({ role: select.value }).eq('id', c.id);
    if (error) { toast(messageErreur(error), 'erreur'); select.value = c.role; return; }
    toast(`${nom} : ${ROLES[select.value]}.`, 'ok');
    if (moi && select.value !== 'admin') { location.replace('index.html'); return; }
    await charger();
  });

  // bénévole de confiance : ses propositions sont validées d'office (maraudeur seulement)
  const confiance = c.role === 'maraudeur' && el('label', { class: 'inline case-confiance' },
    el('input', { type: 'checkbox', checked: !!c.confiance, onchange: async (e) => {
      const valeur = e.target.checked;
      if (valeur && !confirm(`Les propositions de ${nom} seront validées d'office, sans relecture. Continuer ?`)) {
        e.target.checked = false; return;
      }
      e.target.disabled = true;
      const { error } = await sb.from('profils').update({ confiance: valeur }).eq('id', c.id);
      e.target.disabled = false;
      if (error) { e.target.checked = !valeur; toast(messageErreur(error), 'erreur'); return; }
      c.confiance = valeur;
      ongletComptes();
      toast(valeur ? `${nom} : bénévole de confiance, propositions validées d'office.`
        : `${nom} : ses propositions seront de nouveau relues.`, 'ok');
    } }),
    'De confiance : propositions validées d\'office');

  // prénom et nom : corrigés par l'administrateur seulement (base mise à jour : liste_comptes les renvoie)
  const avecPrenom = etat.admin && 'prenom' in c;
  const nomIncomplet = avecPrenom && (!c.prenom || !c.nom);

  // compte en attente : activé d'un toucher avec le rôle qu'il a demandé à l'inscription (sinon équipier, le plus
  // limité) ; un autre rôle se choisit dans la liste. Administrateur ou coordinateur : confirmation.
  const demande = ROLES[c.role_demande] ? c.role_demande : 'equipier';
  const activer = c.role === 'en_attente' && el('button', { type: 'button', class: 'petit bouton-activer',
    text: `✓ Activer comme ${ROLES[demande].toLowerCase()}`, onclick: () => {
      if (['admin', 'coordinateur'].includes(demande)
        && !confirm(`Donner à ${nom} le rôle « ${ROLES[demande]} » ? Vérifiez d'abord qu'il s'agit bien de cette personne.`)) return;
      select.value = demande;
      select.dispatchEvent(new Event('change'));
    } });
  const deconnecter = c.role !== 'en_attente' && el('button', { type: 'button', class: 'secondaire petit',
    text: '⏏ Déconnecter partout', onclick: (e) => deconnecterPartout(c, e.currentTarget) });

  return el('article', { class: 'carte-item' },
    el('div', { class: 'ligne-compte' },
      el('div', {},
        el('div', { class: 'titre' }, nom,
          c.role === 'en_attente' && el('span', { class: 'etiquette orange', text: 'À activer' }),
          c.role === 'en_attente' && ROLES[c.role_demande] && el('span', { class: 'etiquette bleu role-demande',
            text: `Demande : ${ROLES[c.role_demande]}` }),
          c.role === 'maraudeur' && c.confiance && el('span', { class: 'etiquette vert', text: 'De confiance' }),
          nomIncomplet && el('span', { class: 'etiquette gris', text: 'Prénom et nom à compléter' })),
        c.email && el('div', { class: 'meta', text: c.email }),
        el('div', { class: 'meta', text: `Compte créé le ${dateComplete(c.cree_le)} · dernière connexion : ${c.derniere_connexion ? dateRelative(c.derniere_connexion) : 'jamais'}` }),
        c.deconnecte_le && el('div', { class: 'meta', text: `Déconnecté à distance ${dateRelative(c.deconnecte_le)}` })),
      select),
    (confiance || deconnecter || activer) && el('div', { class: 'rangee-boutons actions-compte' }, activer, confiance, deconnecter),
    avecPrenom && el('details', { class: 'corriger-nom' },
      el('summary', { text: '✎ Corriger le prénom et le nom' }), formulaireNomCompte(c)));
}

/** L'administrateur corrige le prénom et le nom d'un compte (le nom affiché suit). */
function formulaireNomCompte(c) {
  const champ = (cle, libelle) => {
    const id = `${cle}-${c.id}`;
    return [el('label', { for: id, text: libelle }),
      el('input', { id, name: cle, type: 'text', maxlength: 30, required: true, value: c[cle] || '' })];
  };
  return el('form', { class: 'formulaire-nom', oninput: marquerModifie, onsubmit: async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const bouton = form.querySelector('button[type=submit]');
    const v = { prenom: form.elements.prenom.value.trim(), nom: form.elements.nom.value.trim() };
    if (!v.prenom || !v.nom) { toast('Indiquez le prénom et le nom.', 'erreur'); return; }
    bouton.disabled = true;
    const { error } = await sb.from('profils').update(v).eq('id', c.id);
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    delete form.dataset.modifie;
    Object.assign(c, v, { nom_affiche: `${v.prenom} ${v.nom}` });
    if (c.id === etat.profil.id) $('menu-nom').textContent = c.nom_affiche;
    ongletComptes();
    toast(`Nom enregistré : ${c.nom_affiche}.`, 'ok');
  } },
  champ('prenom', 'Prénom'), champ('nom', 'Nom'),
  el('div', { class: 'rangee-boutons' }, el('button', { type: 'submit', class: 'petit', text: 'Enregistrer le nom' })));
}

/** Téléphone perdu ou volé : tous les appareils du compte sont déconnectés et vidés. */
async function deconnecterPartout(c, bouton) {
  const nom = c.nom_affiche || c.email || 'ce compte';
  const moi = c.id === etat.profil.id;
  if (!confirm(`Déconnecter ${moi ? 'votre compte' : nom} sur tous ses appareils ?\n`
    + 'Chaque téléphone sera vidé (saisies non envoyées comprises) à sa prochaine connexion au réseau. '
    + `${moi ? 'Vous devrez vous reconnecter vous aussi.' : 'La personne pourra se reconnecter avec son mot de passe : '
      + 'changez-le ou désactivez le compte si le téléphone a été volé.'}`)) return;
  bouton.disabled = true;
  const { error } = await sb.rpc('deconnecter_partout', { p_compte: c.id });
  bouton.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  if (moi) { await deconnexion(); return; }
  c.deconnecte_le = new Date().toISOString();
  ongletComptes();
  toast(`${nom} : déconnecté de tous ses appareils.`, 'ok');
}

// --- Invitations : lien à usage unique, le compte créé avec est activé directement
const DUREES_INVITATION = [[1, '1 jour'], [3, '3 jours'], [7, '7 jours'], [14, '14 jours'], [30, '30 jours']];

function blocInvitations() {
  const liste = el('div', { id: 'liste-invitations' }, el('p', { class: 'vide', text: 'Chargement…' }));
  const resultat = el('div', { id: 'lien-invitation' });
  const form = el('form', { class: 'formulaire-invitation' },
    el('label', { for: 'inv-role', text: 'Rôle du compte' }),
    el('select', { id: 'inv-role', name: 'role' }, ['equipier', 'maraudeur', 'coordinateur'].map((r) => el('option', { value: r, text: ROLES[r] }))),
    el('label', { for: 'inv-note', text: 'Pour qui ? (repère pour vous, facultatif)' }),
    el('input', { id: 'inv-note', name: 'note', type: 'text', maxlength: '60', placeholder: 'Ex. Camille, équipe du mardi' }),
    el('label', { for: 'inv-jours', text: 'Valable pendant' }),
    el('select', { id: 'inv-jours', name: 'jours' },
      DUREES_INVITATION.map(([v, t]) => el('option', { value: v, text: t, selected: v === 7 }))),
    el('button', { type: 'submit', text: '✉ Créer le lien' }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bouton = form.querySelector('button[type=submit]');
    bouton.disabled = true;
    const role = form.elements.role.value;
    const { data, error } = await sb.rpc('creer_invitation', {
      p_role: role, p_note: form.elements.note.value.trim(), p_jours: Number(form.elements.jours.value) });
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    form.reset();
    afficherLienInvitation(resultat, data, role);
    chargerInvitations(liste);
  });
  chargerInvitations(liste);
  const bloc = el('details', { class: 'carte-item bloc-invitations', id: 'bloc-invitations', open: comptesUi.invitationsOuvertes },
    el('summary', { text: '✉ Inviter un bénévole (lien à usage unique)',
      onclick: () => { comptesUi.invitationsOuvertes = !bloc.open; } }),
    el('p', { class: 'doux', text: 'La personne ouvre le lien sur son téléphone et crée son compte : il est activé directement, '
      + 'sans attente. Le lien ne sert qu\'une seule fois : envoyez-le à cette personne seulement (SMS, messagerie).' }),
    form, resultat,
    el('h4', { text: 'Liens créés' }), liste);
  return bloc;
}

function afficherLienInvitation(zone, jeton, role) {
  const lien = `${new URL('index.html', location.href).href}#invitation=${jeton}`;
  const champ = el('input', { type: 'text', readonly: true, value: lien, id: 'champ-lien-invitation', 'aria-label': 'Lien d\'invitation',
    onfocus: (e) => e.target.select() });
  const copier = async () => {
    try { await navigator.clipboard.writeText(lien); toast('Lien copié.', 'ok'); } catch {
      champ.select(); toast('Sélectionné : copiez-le avec « Copier » de votre téléphone ou Ctrl+C.');
    }
  };
  const texte = `Bonjour, voici votre lien pour créer votre compte ${CONFIG.nomAssociation} (valable une seule fois) : ${lien}`;
  zone.replaceChildren(el('div', { class: 'message ok lien-invitation', role: 'status' },
    el('p', {}, el('strong', { text: `Lien créé (${ROLES[role]}).` }),
      ' Copiez-le maintenant : pour votre sécurité, il ne sera plus affiché.'),
    champ,
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', text: '📋 Copier le lien', onclick: copier }),
      typeof navigator.share === 'function' && el('button', { type: 'button', class: 'secondaire', text: '↗ Envoyer…',
        onclick: () => navigator.share({ text: texte }).catch(() => {}) }))));
}

async function chargerInvitations(zone) {
  const { data, error } = await sb.from('invitations')
    .select('id, role, note, cree_le, expire_le, utilisee_le, utilisee_par')
    .order('cree_le', { ascending: false }).limit(30);
  if (error) {
    zone.replaceChildren(el('p', { class: 'aide', text: 'Invitations : disponibles après la mise à jour de la base (phase 4).' }));
    return;
  }
  if (!data.length) { zone.replaceChildren(el('p', { class: 'vide', text: 'Aucun lien pour le moment.' })); return; }
  const maintenant = new Date();
  zone.replaceChildren(el('ul', { class: 'liste liste-invitations' }, data.map((i) => {
    const expiree = !i.utilisee_le && new Date(i.expire_le) <= maintenant;
    const etatLien = i.utilisee_le ? ['vert', 'Utilisé'] : expiree ? ['gris', 'Expiré'] : ['bleu', 'En attente'];
    return el('li', { class: 'ligne-invitation' },
      el('div', {},
        el('div', {}, el('span', { class: `etiquette ${etatLien[0]}`, text: etatLien[1] }), ' ',
          el('strong', { text: i.note || ROLES[i.role] }), i.note ? ` · ${ROLES[i.role]}` : ''),
        el('div', { class: 'meta', text: i.utilisee_le
          ? `Compte créé ${dateRelative(i.utilisee_le)} : ${i.utilisee_par ? nomCompte(i.utilisee_par) : 'compte supprimé'}`
          : expiree ? `Expiré ${dateRelative(i.expire_le)}` : `Créé ${dateRelative(i.cree_le)} · valable jusqu'au ${dateComplete(i.expire_le)}` })),
      !i.utilisee_le && !expiree && el('button', { type: 'button', class: 'secondaire petit', text: 'Annuler',
        'aria-label': `Annuler le lien ${i.note || ''}`.trim(), onclick: async (e) => {
          if (!confirm('Annuler ce lien ? Il ne pourra plus servir.')) return;
          e.currentTarget.disabled = true;
          const { error: err } = await sb.from('invitations').delete().eq('id', i.id);
          if (err) { toast(messageErreur(err), 'erreur'); return; }
          toast('Lien annulé.', 'ok');
          chargerInvitations(zone);
        } }));
  })));
}

// ---------------------------------------------------------------------
// Onglet « Données »
// ---------------------------------------------------------------------
// ---------------------------------------------------------------------
// Formule gratuite de Supabase : où en est-on ?
// ---------------------------------------------------------------------
const LIMITE_BASE_MO = 500; // formule gratuite (à vérifier dans Supabase > Usage)

// Onglet Données : taille de la base et passages de la semaine, demandés à l'ouverture de
// l'onglet seulement (pas à chaque redessin : filtre, rechargement automatique).
const memoDonnees = new Map();
const unefois = (cle, requete) => {
  if (!memoDonnees.has(cle)) memoDonnees.set(cle, Promise.resolve(requete()).catch((error) => ({ error })));
  return memoDonnees.get(cle);
};

function blocFormuleGratuite() {
  const texte = el('p', { id: 'taille-base', text: 'Taille de la base : calcul…' });
  const jauge = el('div', { class: 'jauge-base', 'aria-hidden': 'true' }, el('i', {}));
  const alerte = el('p', { class: 'message erreur', hidden: true,
    text: 'La base approche de la limite gratuite : exportez, puis demandez de l\'aide avant qu\'elle ne soit pleine.' });
  unefois('taille', () => sb.rpc('taille_base')).then(({ data, error }) => {
    if (error || data == null) { texte.textContent = 'Taille de la base : indisponible (script Supabase de la phase 0 bis à appliquer).'; return; }
    const mo = data / 1048576;
    const part = Math.min(100, (100 * mo) / LIMITE_BASE_MO);
    texte.textContent = `Taille de la base : ${mo < 10 ? mo.toFixed(1) : Math.round(mo)} Mo sur ${LIMITE_BASE_MO} Mo (${Math.round(part)} %).`;
    jauge.firstChild.style.width = `${part}%`;
    jauge.classList.toggle('pleine', part >= 80);
    alerte.hidden = part < 80;
  });
  const projet = new URL(CONFIG.supabaseUrl).hostname.split('.')[0];
  return el('article', { class: 'carte-item' },
    el('h3', { text: 'Formule gratuite de Supabase' }),
    texte, jauge, alerte,
    el('p', { class: 'doux', text: 'Bande passante (données envoyées aux téléphones) : environ 5 Go par mois. '
      + 'Le site ne retélécharge les données que si elles ont changé. Vérifiez de temps en temps la page « Usage » de Supabase.' }),
    el('a', { class: 'bouton secondaire', href: `https://supabase.com/dashboard/project/${projet}/usage`,
      target: '_blank', rel: 'noopener', text: 'Ouvrir « Usage » dans Supabase' }));
}

async function ongletDonnees() {
  const zone = vider($('onglet-donnees'));
  const actifs = etat.points.filter((p) => p.statut === 'actif');
  const stat = (nombre, libelle) => el('div', { class: 'stat' }, el('div', { class: 'nombre', text: nombre }), el('div', { class: 'libelle', text: libelle }));
  const statPassages = stat('…', 'passages sur 7 jours');
  zone.append(el('div', { class: 'stats' },
    stat(actifs.length, 'points actifs'),
    stat(actifs.filter(urgentPoint).length, 'personnes avec un besoin urgent'),
    stat(etat.propositions.length, 'à valider'),
    statPassages));

  const depuis = new Date(Date.now() - 7 * 864e5).toISOString();
  unefois('passages', () => sb.from('passages').select('id', { count: 'exact', head: true }).gte('fait_le', depuis))
    .then(({ count }) => { statPassages.querySelector('.nombre').textContent = count ?? '?'; });

  zone.append(blocFormuleGratuite());

  // durées proposées : réglées dans « Paramètres »
  const joursArchive = el('input', { type: 'number', min: 1, value: PARAMETRES.conservation.archivage_jours, style: 'width:6rem' });
  const joursPurge = el('input', { type: 'number', min: 30, value: PARAMETRES.conservation.purge_jours, style: 'width:6rem' });
  const zoneInactifs = el('div', { id: 'zone-inactifs' });
  joursArchive.addEventListener('input', () => vider(zoneInactifs));

  zone.append(
    el('p', { class: 'doux' }, 'Pour sauvegarder les données : ',
      el('button', { class: 'lien', text: 'onglet « Sauvegarde »', onclick: () => ouvrirOnglet('sauvegarde') }), '.'),
    el('article', { class: 'carte-item' },
      el('h3', { text: 'Carte pour Google My Maps' }),
      el('p', { class: 'doux', text: 'Fichier KML des points actifs. Attention : l\'application Google Maps '
        + 'ne sait pas ouvrir ce fichier directement (toucher le fichier ne marche pas). Il faut l\'importer :' }),
      el('ol', { class: 'doux' },
        el('li', { text: 'sur un ordinateur, ouvrir google.com/mymaps (compte Google de l\'association) ;' }),
        el('li', { text: '« Créer une carte », puis sous « Calque sans titre » : « Importer » ;' }),
        el('li', { text: 'choisir le fichier .kml téléchargé.' })),
      el('p', { class: 'doux', text: 'La carte apparaît ensuite dans Google Maps sur téléphone '
        + '(Enregistrés → Cartes). On peut aussi ouvrir le fichier avec Google Earth. '
        + 'C\'est une photo à l\'instant T : elle ne se met pas à jour. '
        + 'Gardez cette carte privée, ne la partagez jamais par lien public.' }),
      el('button', { class: 'secondaire', text: 'Carte (KML)', onclick: exporterKml })),
    el('article', { class: 'carte-item' },
      el('h3', { text: 'Archiver les points inactifs' }),
      el('p', { class: 'doux' }, 'Retire de la carte les personnes non vues depuis ', joursArchive, ' jours '
        + '(jamais les lieux habituels). La liste est montrée avant : rien n\'est archivé sans votre accord.'),
      zoneInactifs,
      el('button', { class: 'secondaire', id: 'btn-voir-inactifs', text: 'Voir la liste…',
        onclick: () => montrerInactifs(zoneInactifs, Number(joursArchive.value)) })),
    el('article', { class: 'carte-item' },
      el('h3', { text: 'Effacer les données anciennes (RGPD)' }),
      el('p', { class: 'doux' }, 'Supprime définitivement les passages, besoins réglés, propositions traitées, points archivés, '
        + 'lignes de l\'ancienne main courante importée, journal des modifications et erreurs des appareils de plus de ',
      joursPurge, ' jours.'),
      el('button', { class: 'danger', text: 'Effacer', onclick: async () => {
        if (!confirm('Suppression définitive. Avez-vous fait un export récent ?')) return;
        const { data, error } = await sb.rpc('purger_donnees_anciennes', { p_jours: Number(joursPurge.value) });
        if (error) { toast(messageErreur(error), 'erreur'); return; }
        toast(`Supprimés : ${nb(data.points, 'point')}, ${nb(data.passages, 'passage')}, `
          + `${nb(data.besoins ?? 0, 'besoin réglé ou clos', 'besoins réglés ou clos')}, ${nb(data.propositions, 'proposition')}`
          + `${data.archive ? `, ${nb(data.archive, 'ligne de l\'archive', 'lignes de l\'archive')}` : ''}.`, 'ok');
        await charger();
      } })),
    blocCorbeille(),
    blocJournal(),
    blocErreurs(),
  );
}

/**
 * « Archiver les inactifs » : même règle que la base (archiver_points_non_vus), montrée
 * d'abord : combien, dont combien avec un besoin à faire, et la liste ; puis confirmation.
 */
function montrerInactifs(zone, jours) {
  vider(zone);
  if (!Number.isInteger(jours) || jours < 1) { toast('Nombre de jours invalide.', 'erreur'); return; }
  const limite = Date.now() - jours * 864e5;
  const liste = etat.points.filter((p) => p.statut === 'actif' && p.nature !== 'spot'
    && new Date(p.vu_le || p.cree_le).getTime() < limite)
    .sort((a, b) => new Date(a.vu_le || a.cree_le) - new Date(b.vu_le || b.cree_le));
  if (!liste.length) { zone.append(el('p', { class: 'message info', text: `Aucune personne sans passage depuis ${jours} jours.` })); return; }
  const avecBesoin = liste.filter((p) => (p.besoinsOuverts || []).length);
  const annoncer = `${nb(liste.length, 'personne sera archivée', 'personnes seront archivées')}`
    + (avecBesoin.length ? `, dont ${avecBesoin.length} avec un besoin à faire (${avecBesoin.length > 1 ? 'leurs' : 'ses'} besoins seront fermés)` : '');
  zone.append(el('div', { class: 'message info' },
    el('p', { text: `${annoncer}.` }),
    el('details', {}, el('summary', { text: 'Voir la liste' }),
      el('ul', { class: 'liste' }, liste.map((p) => el('li', {},
        el('strong', { text: p.surnom || 'Sans surnom' }),
        ` — vue : ${dateRelative(p.vu_le)}${(p.besoinsOuverts || []).length
          ? ` · ${nb(p.besoinsOuverts.length, 'besoin à faire', 'besoins à faire')}` : ''}`)))),
    el('div', { class: 'rangee-boutons' },
      el('button', { class: 'secondaire', text: liste.length > 1 ? `Archiver ces ${liste.length}` : 'Archiver cette personne',
        onclick: async (e) => {
        e.currentTarget.disabled = true;
        const { data, error } = await sb.rpc('archiver_points_non_vus', { p_jours: jours });
        if (error) { e.currentTarget.disabled = false; toast(messageErreur(error), 'erreur'); return; }
        vider(zone);
        toast(`${nb(data, 'point archivé', 'points archivés')}.`, 'ok'); await charger();
      } }),
      el('button', { class: 'secondaire', text: 'Annuler', onclick: () => vider(zone) }))));
}

/** Bloc repliable chargé à l'ouverture ; reste ouvert d'un affichage à l'autre. */
const blocsOuverts = new Set(['corbeille']);
function blocRepliable(cle, titre, remplir) {
  const contenu = el('div', {}, el('p', { class: 'vide', text: 'Chargement…' }));
  const bloc = el('details', { class: 'carte-item bloc-donnees', id: `bloc-${cle}`, open: blocsOuverts.has(cle) },
    el('summary', {}, el('strong', { text: titre })), contenu);
  let charge = false;
  const ouvrir = () => { if (bloc.open && !charge) { charge = true; remplir(contenu); } };
  bloc.addEventListener('toggle', () => {
    if (bloc.open) blocsOuverts.add(cle); else blocsOuverts.delete(cle);
    ouvrir();
  });
  ouvrir();
  return bloc;
}

const indisponible = (error, quoi) => (/corbeille|journal|erreurs|relation|schema cache|function/i.test(error?.message || '')
  ? `${quoi} : disponible après la mise à jour de la base (script de la phase 5 dans Supabase).` : messageErreur(error));

function blocCorbeille() {
  return blocRepliable('corbeille', '🗑 Corbeille (30 jours)', async (zone) => {
    const { data, error } = await sb.from('corbeille').select('id, type, point_id, libelle, supprime_le, supprime_par')
      .order('supprime_le', { ascending: false });
    vider(zone);
    if (error) { zone.append(el('p', { class: 'vide', text: indisponible(error, 'Corbeille') })); return; }
    zone.append(el('p', { class: 'aide', text: 'Fiches supprimées, lignes de la main courante supprimées et fusions de doublons : '
      + 'restaurables pendant 30 jours, '
      + 'puis effacées définitivement. Pour une demande d\'effacement (RGPD), supprimez-les définitivement tout de suite.' }));
    if (!data.length) { zone.append(el('p', { class: 'vide', text: 'La corbeille est vide.' })); return; }
    for (const c of data) {
      const reste = Math.max(0, 30 - Math.floor((Date.now() - new Date(c.supprime_le)) / 864e5));
      zone.append(el('div', { class: 'ligne-corbeille', dataset: { id: c.id } },
        el('div', {}, el('strong', { text: c.libelle || 'Fiche' }),
          el('div', { class: 'meta', text: `${{ fusion: 'Fusionnée', signalement: 'Ligne de la main courante supprimée' }[c.type]
            || 'Supprimée'} ${dateRelative(c.supprime_le)} `
            + `par ${parQui(c.supprime_par, 'un compte supprimé')} · effacée définitivement dans ${nb(reste, 'jour')}` })),
        el('div', { class: 'rangee-boutons' },
          el('button', { type: 'button', class: 'secondaire petit',
            text: { fusion: '↩ Annuler la fusion', signalement: '↩ Restaurer la ligne' }[c.type] || '↩ Restaurer',
            onclick: (e) => restaurerCorbeille(c, e.currentTarget) }),
          el('button', { type: 'button', class: 'danger petit', text: 'Supprimer définitivement',
            onclick: (e) => viderCorbeille(c, e.currentTarget) }))));
    }
    if (data.length > 1) {
      zone.append(el('button', { type: 'button', class: 'danger', text: `Vider la corbeille (${data.length})`,
        onclick: (e) => viderCorbeille(null, e.currentTarget) }));
    }
  });
}

async function restaurerCorbeille(c, bouton) {
  bouton.disabled = true;
  const { error } = await sb.rpc('restaurer_corbeille', { p_id: c.id });
  bouton.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  toast({ fusion: 'Fusion annulée : les deux fiches sont revenues.', signalement: 'Ligne restaurée dans la main courante.' }[c.type]
    || 'Fiche restaurée avec tout son historique.', 'ok');
  await rechargerTout();
  dessinerOnglet();
}

async function viderCorbeille(c, bouton) {
  if (!confirm(c ? `Effacer définitivement « ${c.libelle} » ? Ce sera impossible à annuler.`
    : 'Effacer définitivement tout ce qui est dans la corbeille ? Ce sera impossible à annuler.')) return;
  bouton.disabled = true;
  const { data, error } = await sb.rpc('vider_corbeille', { p_id: c ? c.id : null });
  bouton.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  toast(`${nb(data, 'élément effacé', 'éléments effacés')} définitivement.`, 'ok');
  dessinerOnglet();
}

const OBJETS_JOURNAL = { point: 'Fiches', besoin: 'Besoins', compte: 'Comptes', parametre: 'Paramètres', donnees: 'Données' };
const journalUi = { objet: '', vus: 50 };

function blocJournal() {
  return blocRepliable('journal', '📜 Journal des modifications', async (zone) => {
    const filtre = el('select', { 'aria-label': 'Que montrer' },
      el('option', { value: '', text: 'Tout' }),
      Object.entries(OBJETS_JOURNAL).map(([k, v]) => el('option', { value: k, selected: journalUi.objet === k, text: v })));
    const liste = el('ol', { class: 'chronologie journal' });
    const plus = el('button', { type: 'button', class: 'secondaire', text: 'Plus anciens' });
    const remplir = async () => {
      let requete = sb.from('journal').select('*').order('id', { ascending: false }).range(0, journalUi.vus - 1);
      if (journalUi.objet) requete = requete.eq('objet', journalUi.objet);
      const { data, error } = await requete;
      vider(liste);
      if (error) { liste.append(el('li', { class: 'vide', text: indisponible(error, 'Journal') })); plus.hidden = true; return; }
      if (!data.length) liste.append(el('li', { class: 'vide', text: 'Rien pour l\'instant.' }));
      for (const j of data) liste.append(ligneJournal(j));
      plus.hidden = data.length < journalUi.vus;
    };
    filtre.addEventListener('change', () => { journalUi.objet = filtre.value; journalUi.vus = 50; remplir(); });
    plus.addEventListener('click', () => { journalUi.vus += 50; remplir(); });
    vider(zone).append(
      el('p', { class: 'aide', text: 'Tenu par la base : qui a changé quoi, et quand. Les 10 000 dernières lignes ; '
        + 'effacé avec les données anciennes. Les précisions des besoins (santé) n\'y sont jamais recopiées.' }),
      el('div', { class: 'barre-recherche' }, filtre), liste, plus);
    await remplir();
  });
}

/** Ce que concerne une ligne du journal : la fiche, le compte, la rubrique… */
function sujetJournal(j) {
  if (j.objet === 'point' || j.objet === 'besoin') {
    const pt = pointPar(j.point_id);
    return `${j.objet === 'besoin' ? 'Besoin de ' : ''}« ${pt ? pt.surnom || 'sans surnom' : 'fiche supprimée'} »`;
  }
  if (j.objet === 'compte') return `Compte « ${nomCompte(j.ligne)} »`;
  if (j.objet === 'parametre') return `Paramètres › ${j.changements?.cle || ''}`;
  return 'Données';
}

function ligneJournal(j) {
  const details = j.objet === 'parametre' ? [] : j.action === 'purge'
    ? [`plus de ${j.changements?.jours} jours : ${nb(j.changements?.points ?? 0, 'fiche')}, ${nb(j.changements?.passages ?? 0, 'passage')}`]
    : j.action === 'suppression_definitive' ? [nb(j.changements?.nombre ?? 0, 'élément')]
      : decrireChangements(j.changements);
  if (j.action === 'fusion') details.push(`fiche « ${j.changements?.surnom_doublon || 'sans surnom'} » rattachée`);
  const origine = j.origine ? ` (${j.origine})` : '';
  return el('li', {},
    el('div', {}, el('strong', { text: `${ACTIONS_JOURNAL[j.action] || j.action}${origine}` }), ' — ', sujetJournal(j)),
    el('small', { class: 'doux', text: `${dateComplete(j.quand)} · ${parQui(j.par)}` }),
    details.map((t) => el('div', { class: 'doux texte-libre', text: t })));
}

function blocErreurs() {
  return blocRepliable('erreurs', '⚠ Erreurs des appareils', async (zone) => {
    const { data, error } = await sb.from('erreurs').select('*').order('derniere', { ascending: false }).limit(100);
    vider(zone);
    if (error) { zone.append(el('p', { class: 'vide', text: indisponible(error, 'Erreurs') })); return; }
    zone.append(el('p', { class: 'aide', text: 'Erreurs techniques survenues sur les téléphones, pour les faire corriger. '
      + 'Sans compte ni donnée personnelle : la page, le message, le fichier, la version du site et le type d\'appareil.' }));
    if (!data.length) { zone.append(el('p', { class: 'vide', text: 'Aucune erreur signalée.' })); return; }
    zone.append(el('ul', { class: 'liste erreurs-appareils' }, data.map((e) => el('li', {},
      el('div', {}, el('strong', { text: e.message })),
      el('small', { class: 'doux', text: [dateComplete(e.derniere), `page ${e.page}`, e.source, e.version, e.appareil,
        e.nombre > 1 ? `${e.nombre} fois` : ''].filter(Boolean).join(' · ') })))),
    el('button', { type: 'button', class: 'secondaire', text: 'Tout effacer', onclick: async (ev) => {
      ev.currentTarget.disabled = true;
      const { error: err } = await sb.from('erreurs').delete().gte('nombre', 0);
      if (err) { toast(messageErreur(err), 'erreur'); return; }
      toast('Erreurs effacées.', 'ok');
      dessinerOnglet();
    } }));
  });
}

async function toutLire(table) {
  const lignes = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await sb.from(table).select('*').range(debut, debut + 999);
    if (error) throw error;
    lignes.push(...data);
    if (data.length < 1000) return lignes;
  }
}

function telecharger(nom, contenu, type) {
  const url = URL.createObjectURL(contenu instanceof Blob ? contenu : new Blob([contenu], { type }));
  const a = el('a', { href: url, download: nom });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const horodatage = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

async function exporterJson(bouton) {
  bouton.disabled = true;
  try {
    // tout, y compris la colonne « Statut » de la main courante (suivi_signalements)
    const [points, passages, propositions, besoins, suivi_signalements, consignes, passages_express, besoins_suivi,
      archive_main_courante, parametres] = await Promise.all([
      ...['points', 'passages', 'propositions', 'besoins', 'suivi_signalements'].map(toutLire),
      // tables absentes tant que les mises à jour « phase 2 » à « phase 4 » ne sont pas faites
      ...['consignes', 'passages_express', 'besoins_suivi', 'archive_main_courante'].map((t) => toutLire(t).catch(() => [])),
      sb.from('parametres').select('*').then((r) => r.data || []),
    ]);
    const comptes = etat.comptes.map(({ id, nom_affiche, role, confiance, cree_le }) => ({ id, nom_affiche, role, confiance, cree_le }));
    telecharger(`maraudes-export-${horodatage()}.json`,
      JSON.stringify({ exporte_le: new Date().toISOString(), points, passages, propositions, besoins, suivi_signalements,
        consignes, passages_express, besoins_suivi, archive_main_courante, parametres, comptes }, null, 2),
      'application/json');
    await noterExport();
  } catch (err) {
    toast(messageErreur(err), 'erreur');
  } finally { bouton.disabled = false; }
}

// Export KML (format standard de Google Earth / Google My Maps).
// Ne sont volontairement PAS exportés vers Google : besoin médical (donnée de santé),
// téléphone, sexe et âge.
// Chaque point porte une colonne « État » : dans My Maps, « Style → Regrouper
// les lieux par → État » colore les points comme dans l'application.
const ICONES_KML = {
  rouge: 'red-circle', vert: 'grn-circle', orange: 'orange-circle', gris: 'wht-circle', spot: 'wht-blank',
};

function exporterKml() {
  if (!confirm('Ce fichier contient des données personnelles. Une fois importé dans Google My Maps, '
    + 'la carte doit rester privée (pas de partage par lien public). Continuer ?')) return;

  // Échappement XML + suppression des caractères de contrôle invisibles (un
  // copier-coller peut en introduire) qui rendraient le fichier illisible.
  const x = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
  const actifs = etat.points.filter((p) => p.statut === 'actif');

  const styles = Object.entries(ICONES_KML).map(([cle, icone]) => `
    <Style id="${cle}"><IconStyle><Icon><href>https://maps.google.com/mapfiles/kml/paddle/${icone}.png</href></Icon></IconStyle></Style>`).join('');

  const repere = (p) => {
    // besoins en cours, sauf soins (donnée de santé) : ni listés, ni comptés dans la couleur
    const horsSoins = (p.besoinsOuverts || []).filter((b) => b.categorie !== 'soin');
    const { cle, libelle } = etatPoint({ ...p, besoinsOuverts: horsSoins, besoinsEnAttente: [], reglesEnAttente: [] });
    const aPrevoir = horsSoins.map(libelleBesoin).join(' ; ');
    const lignes = [
      cle === 'rouge' && (horsSoins.some((b) => b.urgent) ? '⚠ URGENT' : '⚠ Besoin à faire'),
      p.description && `Description : ${p.description}`,
      aPrevoir && `À prévoir : ${aPrevoir}`,
      `Vue : ${p.vu_le ? dateComplete(p.vu_le) : 'jamais'}`,
    ].filter(Boolean);
    return `
    <Placemark>
      <name>${x(p.surnom || 'Sans surnom')}</name>
      <description>${x(lignes.join('\n'))}</description>
      <styleUrl>#${cle}</styleUrl>
      <ExtendedData>
        <Data name="État"><value>${x(libelle)}</value></Data>
        <Data name="À prévoir"><value>${x(aPrevoir)}</value></Data>
        <Data name="Vue le"><value>${x(p.vu_le ? dateComplete(p.vu_le) : 'jamais')}</value></Data>
      </ExtendedData>
      <Point><coordinates>${p.lng},${p.lat},0</coordinates></Point>
    </Placemark>`;
  };

  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${x(CONFIG.nomAssociation)} — ${x(dateComplete(new Date()))}</name>
    <description>Confidentiel — usage interne de l'association. Ne pas partager publiquement.</description>${styles}
    ${actifs.map(repere).join('')}
  </Document>
</kml>
`;
  telecharger(`maraudes-carte-${horodatage()}.kml`, kml, 'application/vnd.google-earth.kml+xml');
}

function exporterCsv() {
  const cols = ['surnom', 'nombre', 'nature', 'sexe', 'age', 'telephone', 'adresse', 'arrondissement', 'description',
    'besoins_en_cours', 'vu_le', 'lat', 'lng', 'cree_le'];
  // Un texte saisi qui commence par = + - @ serait lu comme une formule par le
  // tableur (qui pourrait alors envoyer le contenu du fichier sur Internet) : une
  // apostrophe devant le neutralise. Les nombres et téléphones (+33 6…) restent tels quels.
  const sansFormule = (t) => (/^[=+\-@\t\r]/.test(t) && !/^[+-]?[\d\s.,()/-]*$/.test(t) ? `'${t}` : t);
  const echap = (v) => `"${sansFormule(String(v ?? '')).replace(/"/g, '""')}"`;
  const valeur = (p, c) => (c === 'besoins_en_cours'
    ? (p.besoinsOuverts || []).map((b) => `${b.urgent ? '[URGENT] ' : ''}${libelleBesoin(b)}`).join(' ; ')
    : p[c]);
  const lignes = etat.points.filter((p) => p.statut === 'actif').map((p) => cols.map((c) => echap(valeur(p, c))).join(';'));
  telecharger(`maraudes-points-${horodatage()}.csv`, `﻿${cols.join(';')}\n${lignes.join('\n')}`, 'text/csv;charset=utf-8');
}

// ---------------------------------------------------------------------
// Onglet « Paramètres » (administrateurs) : réglages de l'association, lus
// par tous les téléphones à leur prochaine actualisation. Jamais de donnée
// sur une personne ici.
// ---------------------------------------------------------------------
async function enregistrerParametre(cle, valeur, bouton, autres = {}) {
  bouton.disabled = true;
  const le = new Date().toISOString();
  const lignes = Object.entries({ [cle]: valeur, ...autres })
    .map(([c, v]) => ({ cle: c, valeur: v, modifie_le: le, modifie_par: etat.profil.id }));
  const { error } = await sb.from('parametres').upsert(lignes.length > 1 ? lignes : lignes[0]);
  bouton.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  toast('Enregistré. Les téléphones en tiendront compte à leur prochaine actualisation.', 'ok');
  await rechargerParametres();
}

async function retablirParametre(cle, bouton) {
  if (!confirm('Revenir aux valeurs par défaut pour cette rubrique ?')) return;
  bouton.disabled = true;
  const { error } = await sb.from('parametres').delete().eq('cle', cle);
  bouton.disabled = false;
  if (error) { toast(messageErreur(error), 'erreur'); return; }
  toast('Valeurs par défaut rétablies.', 'ok');
  await rechargerParametres();
}

async function rechargerParametres() {
  const { data, error } = await requeteParametres();
  if (!error) retenirParametres(data);
  dessinerCarte();
  ongletParametres();
}

/**
 * Une rubrique : titre, explication, champs, « Enregistrer » et « Valeurs par défaut ».
 * `autres(valeur)` : rubriques à enregistrer en même temps ({ cle: valeur }).
 */
function rubriqueParametre(cle, titre, aide, champs, lireValeur, autres = () => ({})) {
  const form = el('form', { class: 'carte-item rubrique-parametre', id: `parametre-${cle}`, oninput: marquerModifie },
    el('h3', { text: titre }),
    aide && el('p', { class: 'doux', text: aide }),
    champs,
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: 'Enregistrer' }),
      personnalises.has(cle) && el('button', { type: 'button', class: 'secondaire', text: 'Valeurs par défaut',
        onclick: (e) => retablirParametre(cle, e.currentTarget) })));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const valeur = lireValeur(form);
    if (valeur) enregistrerParametre(cle, valeur, form.querySelector('button[type=submit]'), autres(valeur));
  });
  return form;
}

const champNombre = (nom, valeur, min, max, unite) => el('span', { class: 'champ-nombre' },
  el('input', { type: 'number', name: nom, value: valeur, min, max, step: 1, required: true, inputmode: 'numeric' }), ` ${unite}`);

/** Une durée : un nombre et une unité au choix (heures, jours, semaines, mois, années). */
const champDuree = (nom, d, libelle) => el('span', { class: 'champ-nombre' },
  el('input', { type: 'number', name: `${nom}_nombre`, value: d.nombre, min: 1, max: MAX_NOMBRE_DUREE, step: 1, required: true,
    inputmode: 'numeric', 'aria-label': `${libelle} : nombre` }),
  el('select', { name: `${nom}_unite`, 'aria-label': `${libelle} : unité` },
    Object.entries(UNITES_DUREE).map(([u, [, , pluriel]]) => el('option', { value: u, selected: u === d.unite, text: pluriel }))));
const lireDuree = (f, nom) => dureeValide({ nombre: Number(f.elements[`${nom}_nombre`].value), unite: f.elements[`${nom}_unite`].value });

/** Code d'un nouveau don, tiré de son libellé (« Kit hygiène » → kit_hygiene). */
function codeDon(libelle, existants) {
  const base = sansAccents(libelle).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 26) || 'don';
  let code = base;
  for (let i = 2; existants.includes(code); i += 1) code = `${base}_${i}`;
  return code;
}

// ---------------------------------------------------------------------
// Maraudes du soir, arrondissements de chaque maraude (semaine et exceptions),
// « Arrondissements mis en évidence » (zones entourées et bandeau des téléphones)
// ---------------------------------------------------------------------
/** Date AAAA-MM-JJ → « samedi 12 décembre 2026 » (toujours avec l'année). */
const jourEnMots = (cle) => {
  const [a, m, j] = cle.split('-').map(Number);
  return new Date(a, m - 1, j, 12).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};
/** Date AAAA-MM-JJ → « lundi »… (clé du planning de la semaine). */
const jourDeLaDate = (cle) => {
  const [a, m, j] = cle.split('-').map(Number);
  return JOURS[(new Date(a, m - 1, j, 12).getDay() + 6) % 7];
};
const NOMS_JOURS = { lundi: 'Lundi', mardi: 'Mardi', mercredi: 'Mercredi', jeudi: 'Jeudi', vendredi: 'Vendredi', samedi: 'Samedi', dimanche: 'Dimanche' };

function rubriqueMaraudes() {
  const lignes = el('div', { class: 'liste-maraudes' });
  const ligne = (m) => el('div', { class: 'maraude-ligne', 'data-id': m.id },
    puceMaraude(m),
    el('input', { type: 'text', name: 'nom', value: m.nom, maxlength: String(LONGUEUR_NOM_MARAUDE), required: true,
      'aria-label': 'Nom de la maraude' }),
    el('label', { class: 'heure-maraude' }, 'de ', el('input', { type: 'time', name: 'debut', value: m.debut, required: true,
      'aria-label': 'Début' })),
    el('label', { class: 'heure-maraude' }, 'à ', el('input', { type: 'time', name: 'fin', value: m.fin, required: true,
      'aria-label': 'Fin' })),
    el('button', { type: 'button', class: 'secondaire petit', text: 'Retirer', onclick: (e) => {
      if (lignes.children.length <= 1) { toast('Il faut au moins une maraude.', 'erreur'); return; }
      e.currentTarget.closest('.maraude-ligne').remove();
      lignes.closest('form').dataset.modifie = '1';
    } }));
  lignes.append(...PARAMETRES.maraudes.map(ligne));
  const ajouter = el('button', { type: 'button', class: 'secondaire', text: '+ Ajouter une maraude', onclick: () => {
    const pris = [...lignes.children].map((x) => x.dataset.id);
    const id = IDS_MARAUDES.find((x) => !pris.includes(x));
    if (!id) { toast(`${MAX_MARAUDES} maraudes au plus.`, 'erreur'); return; }
    lignes.append(ligne({ id, nom: `Maraude ${IDS_MARAUDES.indexOf(id) + 1}`, debut: '19:00', fin: '00:00' }));
    lignes.closest('form').dataset.modifie = '1';
  } });
  const lire = () => [...lignes.children].map((x) => ({
    id: x.dataset.id,
    nom: x.querySelector('[name=nom]').value.trim(),
    debut: x.querySelector('[name=debut]').value,
    fin: x.querySelector('[name=fin]').value,
  }));
  return rubriqueParametre('maraudes', '🚐 Maraudes du soir',
    'Les équipes qui tournent le soir, avec leur créneau. Par défaut : une seule maraude, de 19 h à minuit. '
    + 'Chacune a sa couleur sur la carte.',
    [lignes, el('div', { class: 'rangee-boutons' }, ajouter)],
    () => {
      const liste = lire();
      if (liste.some((m) => !m.nom)) { toast('Donnez un nom à chaque maraude.', 'erreur'); return null; }
      if (liste.some((m) => !heureValide(m.debut) || !heureValide(m.fin))) { toast('Indiquez l\'heure de début et de fin.', 'erreur'); return null; }
      return liste;
    },
    // une maraude retirée : ses arrondissements aussi (une nouvelle maraude repart de zéro)
    (liste) => (PARAMETRES.maraudes.some((m) => !liste.some((x) => x.id === m.id)) && personnalises.has('zones_maraudes')
      ? { zones_maraudes: zonesValides(PARAMETRES.zones_maraudes, liste) } : {}));
}

function rubriqueZones() {
  const maraudes = PARAMETRES.maraudes;
  const aujourdhui = dateLocale(debutSoiree());
  // brouillon : modifié par « OK », enregistré par « Enregistrer » (soirées différentes passées oubliées)
  const brouillon = JSON.parse(JSON.stringify(PARAMETRES.zones_maraudes));
  brouillon.inactifs ||= {};
  for (const m of maraudes) {
    brouillon.exceptions[m.id] ||= {};
    for (const d of Object.keys(brouillon.exceptions[m.id])) if (d < aujourdhui) delete brouillon.exceptions[m.id][d];
  }
  const tableau = el('div', { class: 'tableau-semaine' });
  const exceptions = el('div', { class: 'liste-exceptions' });
  const edition = el('div', { class: 'edition-jour', hidden: true });
  let form;

  const puces = (codes, m, vide = 'Arrondissements non choisis') => (codes?.length
    ? el('span', { class: 'puces-zones' }, codes.map((c) => el('span', { class: `puce-zone puce-${m.id}`, text: libelleZone(c) })))
    : el('span', { class: 'doux', text: vide }));
  /** La maraude tourne-t-elle d'habitude ce jour de la semaine ? (par défaut : oui, tous les jours) */
  const tourne = (m, j) => !(brouillon.inactifs[m.id] || []).includes(j);
  const changerTourne = (m, j, oui) => {
    const jours = new Set(brouillon.inactifs[m.id] || []);
    if (oui) jours.delete(j); else jours.add(j);
    brouillon.inactifs[m.id] = JOURS.filter((x) => jours.has(x));
    form.dataset.modifie = '1';
    dessiner();
  };
  const fermerEdition = () => {
    edition.hidden = true;
    vider(edition);
    etat.apercuZones = null;
    majZonesAdmin();
  };

  /** Réglage d'une soirée : une grille d'arrondissements par maraude (ou pour une seule) ; la carte montre le résultat. */
  const editer = (titre, journee, enregistrer, seules = maraudes, soiree = false) => {
    const choix = Object.fromEntries(seules.map((m) => [m.id, new Set(journee[m.id] || [])]));
    const apercu = () => {
      etat.apercuZones = seules.map((m) => ({ ...m, couleur: COULEURS_MARAUDES[m.id], codes: CODES_ZONES.filter((c) => choix[m.id].has(c)) }))
        .filter((m) => m.codes.length);
      majZonesAdmin();
    };
    const resultat = () => Object.fromEntries(seules.map((m) => [m.id, CODES_ZONES.filter((c) => choix[m.id].has(c))])
      .filter(([, codes]) => codes.length));
    vider(edition).append(
      el('strong', { text: titre }),
      ...seules.map((m) => el('div', { class: 'grille-maraude' },
        el('p', {}, puceMaraude(m), el('strong', { text: m.nom }), ' — touchez les arrondissements :'),
        el('div', { class: 'grille-zones', role: 'group', 'aria-label': `Arrondissements de ${m.nom}` }, CODES_ZONES.map((c) => {
          const b = el('button', { type: 'button', class: `secondaire zone-${m.id}`, text: libelleZone(c),
            'aria-pressed': String(choix[m.id].has(c)), title: libelleZone(c) });
          b.addEventListener('click', () => {
            if (choix[m.id].has(c)) choix[m.id].delete(c); else choix[m.id].add(c);
            b.setAttribute('aria-pressed', String(choix[m.id].has(c)));
            apercu();
          });
          return b;
        })))),
      soiree ? '' : el('p', { class: 'doux', text: 'Une maraude qui ne tourne pas ce jour-là (case « Tourne » décochée) garde '
        + 'ses arrondissements : ils resserviront si vous la cochez de nouveau.' }),
      el('div', { class: 'rangee-boutons' },
        el('button', { type: 'button', text: soiree ? 'Tourne ce soir-là' : 'OK', onclick: () => {
          const r = resultat();
          if (soiree && !Object.keys(r).length) { toast('Touchez au moins un arrondissement, ou choisissez « Ne tourne pas ce soir-là ».', 'erreur'); return; }
          enregistrer(r); form.dataset.modifie = '1'; fermerEdition(); dessiner();
        } }),
        soiree ? el('button', { type: 'button', class: 'secondaire', text: 'Ne tourne pas ce soir-là',
          onclick: () => { enregistrer({}); form.dataset.modifie = '1'; fermerEdition(); dessiner(); } }) : '',
        el('button', { type: 'button', class: 'secondaire', text: 'Annuler', onclick: fermerEdition })),
    );
    edition.hidden = false;
    form.dataset.modifie = '1'; // pas de rechargement automatique de l'onglet pendant le réglage
    apercu();
    edition.scrollIntoView({ block: 'nearest' });
  };

  /** Liste des soirées différentes d'une maraude, et ajout d'une soirée. */
  const listeMaraude = (m) => {
    const soirees = brouillon.exceptions[m.id];
    const dates = Object.keys(soirees).sort();
    const idDate = `date-exception-${m.id}`;
    const champDate = el('input', { type: 'date', id: idDate, value: aujourdhui, min: aujourdhui, 'aria-label': `Soirée de ${m.nom}` });
    // départ : la soirée déjà réglée, sinon le planning habituel de ce jour de la semaine
    const regler = (d) => editer(`${m.nom} — soirée du ${jourEnMots(d)} seulement`
      + (tourne(m, jourDeLaDate(d)) ? '' : ' (d\'habitude, elle ne tourne pas ce jour-là)'),
      { [m.id]: soirees[d]?.length ? soirees[d] : (brouillon.semaine[jourDeLaDate(d)]?.[m.id] ?? []) },
      (r) => { soirees[d] = r[m.id] || []; }, [m], true);
    const texte = (d) => {
      if (!soirees[d].length) return el('div', { class: 'doux', text: 'Ne tourne pas ce soir-là' });
      return el('div', {}, el('span', { class: 'doux', text: tourne(m, jourDeLaDate(d)) ? 'Autres arrondissements : ' : 'Tourne exceptionnellement : ' }),
        puces(soirees[d], m));
    };
    return el('div', { class: `exceptions-maraude bord-${m.id}`, 'data-maraude': m.id },
      el('h5', {}, puceMaraude(m), el('span', { text: m.nom }),
        el('small', { class: 'doux', text: dates.length ? `(${dates.length} soirée${dates.length > 1 ? 's' : ''})` : '(aucune)' })),
      dates.length ? el('ul', { class: 'liste' }, dates.map((d) => el('li', { class: 'exception-zone', 'data-date': d },
        el('div', { class: 'exception-texte' }, el('strong', { text: jourEnMots(d) }), texte(d)),
        el('div', { class: 'rangee-boutons' },
          el('button', { type: 'button', class: 'secondaire petit', text: 'Modifier', onclick: () => regler(d) }),
          el('button', { type: 'button', class: 'secondaire petit', text: 'Retirer',
            onclick: () => { delete soirees[d]; form.dataset.modifie = '1'; dessiner(); } })))))
        : '',
      el('div', { class: 'ajout-exception' }, el('label', { for: idDate, text: 'Soirée du' }), champDate,
        el('button', { type: 'button', class: 'secondaire', text: '+ Ajouter cette soirée', onclick: () => {
          const d = champDate.value;
          if (!d || d < aujourdhui) { toast('Choisissez une soirée à venir.', 'erreur'); return; }
          regler(d);
        } })));
  };

  const dessiner = () => {
    vider(tableau).append(el('table', { class: 'semaine' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: 'Jour' }),
        maraudes.map((m) => el('th', { scope: 'col' }, puceMaraude(m), m.nom, el('small', { class: 'doux', text: creneauEnMots(m) }))),
        el('th', {}))),
      el('tbody', {}, JOURS.map((j) => el('tr', { 'data-jour': j },
        el('th', { scope: 'row', text: NOMS_JOURS[j] }),
        maraudes.map((m) => el('td', { class: tourne(m, j) ? '' : 'ne-tourne-pas', 'data-maraude': m.id },
          el('label', { class: 'inline case-tourne' },
            el('input', { type: 'checkbox', name: `tourne-${m.id}-${j}`, checked: tourne(m, j),
              'aria-label': `${m.nom} tourne le ${j}`, onchange: (e) => changerTourne(m, j, e.target.checked) }),
            el('span', { text: 'Tourne' })),
          tourne(m, j) ? puces(brouillon.semaine[j]?.[m.id], m) : el('span', { class: 'doux', text: 'Ne tourne pas' }))),
        el('td', {}, el('button', { type: 'button', class: 'secondaire petit', text: 'Modifier', 'aria-label': `Modifier ${NOMS_JOURS[j]}`,
          onclick: () => editer(`${NOMS_JOURS[j]} (chaque semaine)`, brouillon.semaine[j] || {},
            (r) => { if (Object.keys(r).length) brouillon.semaine[j] = r; else delete brouillon.semaine[j]; }) })))))));
    vider(exceptions).append(
      el('h4', { text: 'Soirées différentes (exceptions)' }),
      el('p', { class: 'doux', text: 'Pour chaque maraude, la liste des soirées où elle ne fait pas comme d\'habitude : '
        + 'd\'autres arrondissements, elle tourne un jour où elle ne tourne pas d\'habitude, ou elle ne tourne pas. '
        + 'Autant de soirées que nécessaire. Le planning de la semaine reprend ensuite tout seul.' }),
      ...maraudes.map(listeMaraude),
    );
  };
  dessiner();
  form = rubriqueParametre('zones_maraudes', '🗺 Arrondissements de chaque maraude',
    'Pour chaque jour de la semaine, si chaque maraude tourne (case « Tourne », cochée par défaut : tous les jours) '
    + 'et où : sa zone est entourée sur la carte ce soir-là (voir « Arrondissements mis en évidence »). '
    + 'Un jour où elle ne tourne pas, ou sans arrondissement choisi, rien n\'est entouré.',
    [tableau, edition, exceptions],
    () => {
      const valeur = zonesValides(brouillon, maraudes);
      if (JSON.stringify(valeur).length > TAILLE_MAX_ZONES) { toast('Trop de soirées à enregistrer : retirez-en quelques-unes.', 'erreur'); return null; }
      return valeur;
    });
  return form;
}

function rubriqueMiseEnEvidence() {
  const e = PARAMETRES.mise_en_evidence;
  return rubriqueParametre('mise_en_evidence', '✨ Arrondissements mis en évidence',
    'La zone de chaque maraude est entourée d\'une fine ligne de sa couleur, sur les téléphones et ici. À l\'ouverture de '
    + 'l\'application, un bandeau donne pour chaque maraude le nombre de besoins à faire dans sa zone et les personnes à voir '
    + '(les urgents d\'abord). Décochez pour ne plus rien entourer ni montrer : le planning reste enregistré.',
    el('div', { class: 'champs-parametre' },
      el('label', { class: 'inline case-fonction' }, el('input', { type: 'checkbox', name: 'actif', checked: e.actif }),
        el('span', {}, el('strong', { text: 'Entourer la zone de chaque maraude et montrer le bandeau « Maraudes de ce soir »' }))),
      el('div', { class: 'ligne-heures' }, 'Affiché de ',
        el('input', { type: 'time', name: 'de', value: e.de, required: true, 'aria-label': 'Début de l\'affichage' }),
        ' le jour de la maraude jusqu\'à ',
        el('input', { type: 'time', name: 'a', value: e.a, required: true, 'aria-label': 'Fin de l\'affichage' }),
        el('span', { class: 'doux', text: ' (le lendemain si l\'heure est plus tôt)' }))),
    (f) => {
      const v = { actif: f.elements.actif.checked, de: f.elements.de.value, a: f.elements.a.value };
      if (!heureValide(v.de) || !heureValide(v.a)) { toast('Indiquez les deux heures.', 'erreur'); return null; }
      return v;
    });
}

// ---------------------------------------------------------------------
// Colonnes de la main courante : titres renommés et colonnes ajoutées (une question
// posée dans chaque signalement). Mêmes titres dans l'écran, l'export Excel, les
// anciens signalements et la feuille Google (public.main_courante_copie).
// ---------------------------------------------------------------------
function rubriqueColonnes() {
  const reglage = PARAMETRES.colonnes_main_courante;
  const titres = el('div', { class: 'titres-colonnes' }, COLONNES_BASE.map(([cle, origine], i) => el('label', { class: 'titre-colonne' },
    el('span', { class: 'doux', text: `${i + 1}. ${origine}` }),
    el('input', { type: 'text', name: `titre_${cle}`, value: reglage.titres[cle] || '', placeholder: origine,
      maxlength: String(LIMITES_COLONNES.titre), 'aria-label': `Nouveau titre de la colonne « ${origine} »` }))));

  let dernier = reglage.dernier;
  const liste = el('div', { class: 'liste-colonnes-ajoutees' });
  const modifie = () => { liste.closest('form').dataset.modifie = '1'; };
  const bloc = (c) => {
    const choix = el('label', { class: 'choix-colonne' }, 'Réponses proposées (une par ligne) *',
      el('textarea', { name: 'choix', rows: '4', text: c.choix.join('\n'),
        placeholder: 'Ex.\nSeul\nEn couple\nEn groupe' }));
    const format = el('select', { name: 'format', 'aria-label': 'Format de la réponse',
      onchange: () => { choix.hidden = !format.value.startsWith('choix'); } },
    Object.entries(FORMATS_COLONNE).map(([f, [lib]]) => el('option', { value: f, text: lib, selected: f === c.format })));
    choix.hidden = !c.format.startsWith('choix');
    const deplacer = (sens) => (e) => {
      const b = e.currentTarget.closest('.colonne-ajoutee');
      const voisin = sens < 0 ? b.previousElementSibling : b.nextElementSibling;
      if (!voisin) return;
      if (sens < 0) voisin.before(b); else voisin.after(b);
      modifie();
    };
    return el('fieldset', { class: 'colonne-ajoutee', 'data-id': c.id },
      el('legend', { text: `Colonne ajoutée (${c.id})` }),
      el('label', {}, 'Titre de la colonne (et question posée) *',
        el('input', { type: 'text', name: 'titre', value: c.titre, required: true, maxlength: String(LIMITES_COLONNES.titre),
          placeholder: 'Ex. Accompagné d\'un animal' })),
      el('label', {}, 'Format de la réponse', format),
      choix,
      el('fieldset', { class: 'rattachement' }, el('legend', { text: 'La réponse concerne' }),
        el('label', { class: 'inline' }, el('input', { type: 'radio', name: `ratt_${c.id}`, value: 'signalement',
          checked: c.rattachement !== 'personne' }), 'Ce signalement seulement'),
        el('label', { class: 'inline' }, el('input', { type: 'radio', name: `ratt_${c.id}`, value: 'personne',
          checked: c.rattachement === 'personne' }), 'La personne (gardée sur sa fiche, reprise dans ses signalements suivants)')),
      el('label', { class: 'inline' }, el('input', { type: 'checkbox', name: 'obligatoire', checked: c.obligatoire }),
        'Réponse obligatoire'),
      el('label', {}, 'Aide sous la question (facultatif)',
        el('input', { type: 'text', name: 'aide', value: c.aide, maxlength: String(LIMITES_COLONNES.aide) })),
      el('div', { class: 'rangee-boutons' },
        el('button', { type: 'button', class: 'secondaire petit', text: '↑', title: 'Monter', 'aria-label': 'Monter', onclick: deplacer(-1) }),
        el('button', { type: 'button', class: 'secondaire petit', text: '↓', title: 'Descendre', 'aria-label': 'Descendre', onclick: deplacer(1) }),
        el('button', { type: 'button', class: 'secondaire petit', text: 'Retirer', onclick: (e) => {
          if (!confirm('Retirer cette colonne ? Elle disparaît de la main courante, de la feuille Google et des formulaires. '
            + 'Les réponses déjà données restent enregistrées, mais ne sont plus affichées.')) return;
          e.currentTarget.closest('.colonne-ajoutee').remove();
          modifie();
        } })));
  };
  liste.append(...reglage.ajoutees.map(bloc));
  const ajouter = el('button', { type: 'button', class: 'secondaire', id: 'ajouter-colonne', text: '+ Ajouter une colonne', onclick: () => {
    if (liste.children.length >= LIMITES_COLONNES.colonnes) { toast(`${LIMITES_COLONNES.colonnes} colonnes ajoutées au plus.`, 'erreur'); return; }
    if (dernier >= 99) { toast('Plus de numéro de colonne disponible.', 'erreur'); return; }
    dernier += 1;
    const b = bloc({ id: `c${dernier}`, titre: '', format: 'texte', choix: [], rattachement: 'signalement', obligatoire: false, aide: '' });
    liste.append(b);
    b.querySelector('[name=titre]').focus();
    modifie();
  } });

  return rubriqueParametre('colonnes_main_courante', '🧾 Colonnes de la main courante',
    'Renommez une colonne (laissez vide pour garder son titre d\'origine) ou ajoutez-en : chaque colonne ajoutée devient une '
    + 'question des formulaires de signalement (« Signaler » et « Signaler un besoin »). Les titres changent partout : tableau, '
    + 'anciens signalements, export Excel et feuille Google.',
    [
      el('details', { class: 'bloc-titres-colonnes' }, el('summary', { text: 'Renommer les colonnes' }), titres),
      el('h4', { text: 'Colonnes ajoutées' }),
      el('p', { class: 'message info', text: '⚠ Données de personnes vulnérables : ne demandez jamais de nom de famille, de '
        + 'photo, d\'origine, de religion ni d\'information de santé (les soins passent par le besoin « Soins »). Ne posez que '
        + 'les questions vraiment utiles à l\'association.' }),
      liste,
      el('div', { class: 'rangee-boutons' }, ajouter),
    ],
    (f) => {
      const v = {
        titres: Object.fromEntries(COLONNES_BASE.map(([cle]) => [cle, f.elements[`titre_${cle}`].value.trim()]).filter(([, t]) => t)),
        ajoutees: [...liste.children].map((b) => ({
          id: b.dataset.id,
          titre: b.querySelector('[name=titre]').value.trim(),
          format: b.querySelector('[name=format]').value,
          choix: b.querySelector('[name=choix]').value.split('\n').map((x) => x.trim()).filter(Boolean),
          rattachement: b.querySelector(`[name=ratt_${b.dataset.id}]:checked`)?.value || 'signalement',
          obligatoire: b.querySelector('[name=obligatoire]').checked,
          aide: b.querySelector('[name=aide]').value.trim(),
        })),
        dernier,
      };
      if (v.ajoutees.some((c) => !c.titre)) { toast('Donnez un titre à chaque colonne ajoutée.', 'erreur'); return null; }
      if (v.ajoutees.some((c) => c.format.startsWith('choix') && !c.choix.length)) {
        toast('Écrivez au moins une réponse proposée pour chaque liste de choix.', 'erreur'); return null;
      }
      if (v.ajoutees.some((c) => c.choix.length > LIMITES_COLONNES.choix
        || c.choix.some((x) => x.length > LIMITES_COLONNES.libelle_choix))) {
        toast(`${LIMITES_COLONNES.choix} réponses proposées au plus, de ${LIMITES_COLONNES.libelle_choix} caractères au plus.`, 'erreur');
        return null;
      }
      return colonnesValides(v);
    });
}

function ongletParametres() {
  const zone = vider($('onglet-parametres'));
  if (etat.apercuZones) { etat.apercuZones = null; majZonesAdmin(); }
  if (etat.parametresIndisponibles) {
    zone.append(el('p', { class: 'aide', text: 'Paramètres : disponibles après la mise à jour de la base (phase 4).' }));
    return;
  }
  const P = PARAMETRES;
  zone.append(el('p', { class: 'doux', text: 'Réglages communs à toute l\'association. Les consignes du soir et les boutons '
    + 'de passage express se règlent dans l\'onglet Soirée.' }));

  zone.append(rubriqueMaraudes(), rubriqueZones(), rubriqueMiseEnEvidence());
  zone.append(rubriqueColonnes());

  // Couleurs des points
  zone.append(rubriqueParametre('couleurs', '🎨 Couleurs des points',
    'Une personne avec un besoin à faire est toujours en rouge avec « ! ». Sinon, elle est en vert si elle a été vue '
    + 'récemment, en orange ensuite, puis en gris. Choisissez pour chaque couleur un nombre et une unité.',
    el('div', { class: 'champs-parametre' },
      el('div', { class: 'ligne-duree' }, el('span', { class: 'puce-couleur vert', 'aria-hidden': 'true' }), 'Vert si vue il y a moins de ',
        champDuree('vert', P.couleurs.vert, 'Vert')),
      el('div', { class: 'ligne-duree' }, el('span', { class: 'puce-couleur orange', 'aria-hidden': 'true' }), 'Orange si vue il y a moins de ',
        champDuree('orange', P.couleurs.orange, 'Orange'))),
    (f) => {
      const vert = lireDuree(f, 'vert');
      const orange = lireDuree(f, 'orange');
      if (!vert || !orange) { toast('Durée trop longue : 10 ans au plus.', 'erreur'); return null; }
      if (enHeures(orange) <= enHeures(vert)) { toast('Le délai « orange » doit être plus long que le délai « vert ».', 'erreur'); return null; }
      return { vert, orange };
    }));

  // Conservation
  zone.append(rubriqueParametre('conservation', '🗄 Durées proposées pour l\'entretien des données',
    'Valeurs proposées dans l\'onglet Données. Rien n\'est archivé ni effacé tout seul : il faut toujours appuyer sur le bouton.',
    el('div', { class: 'champs-parametre' },
      el('label', {}, 'Archiver les personnes non vues depuis ', champNombre('archivage_jours', P.conservation.archivage_jours, 1, 3650, 'jours')),
      el('label', {}, 'Effacer les données de plus de ', champNombre('purge_jours', P.conservation.purge_jours, 30, 3650, 'jours'))),
    (f) => ({ archivage_jours: Number(f.elements.archivage_jours.value), purge_jours: Number(f.elements.purge_jours.value) })));

  // Absences répétées
  zone.append(rubriqueParametre('absences', '🚶 Absences répétées',
    'Une personne absente lors de plusieurs passages de suite est signalée (onglet Points, validation, fiche des bénévoles). '
    + 'Rien n\'est automatique : c\'est vous qui décidez d\'archiver sa fiche.',
    el('div', { class: 'champs-parametre' },
      el('label', {}, 'Signaler une personne absente lors des ', champNombre('seuil', P.absences.seuil, 2, 20, 'derniers passages'))),
    (f) => ({ seuil: Number(f.elements.seuil.value) })));

  // Modification par le chef de son propre passage ou besoin
  zone.append(rubriqueParametre('modification_chef', '✎ Modification par le chef',
    'Un chef (ou un coordinateur) peut modifier son propre passage ou son besoin (type de rencontre, dons, note ; '
    + 'catégorie, précisions, urgence) pendant ce délai après l\'avoir envoyé : icône ✎ sur la fiche. Ni la date ni l\'auteur. '
    + '0 = jamais. Vous, administrateur, pouvez toujours tout modifier.',
    el('div', { class: 'champs-parametre' },
      el('label', {}, 'Modification possible pendant ', champNombre('heures', P.modification_chef.heures, 0, MAX_HEURES_MODIFICATION, 'heures'))),
    (f) => ({ heures: Number(f.elements.heures.value) })));

  // Dons
  const lignesDons = el('ol', { class: 'liste-dons-parametre' });
  const ligneDon = (d) => el('li', { 'data-cle': d.cle },
    el('input', { type: 'text', name: 'libelle', value: d.libelle, maxlength: String(LIMITES.libelle), required: true,
      'aria-label': `Libellé du don ${d.libelle}` }),
    el('label', { class: 'inline' }, el('input', { type: 'checkbox', name: 'actif', checked: d.actif !== false }), 'Proposé'));
  lignesDons.append(...P.dons.map(ligneDon));
  const nouveau = el('input', { type: 'text', id: 'nouveau-don', maxlength: String(LIMITES.libelle), placeholder: 'Ex. Kit hygiène' });
  const ajouter = el('button', { type: 'button', class: 'secondaire', text: '+ Ajouter', onclick: () => {
    const libelle = nouveau.value.trim();
    if (!libelle) { nouveau.focus(); return; }
    const existants = [...lignesDons.children].map((li) => li.dataset.cle);
    if (existants.length >= LIMITES.dons) { toast(`${LIMITES.dons} dons au plus.`, 'erreur'); return; }
    lignesDons.append(ligneDon({ cle: codeDon(libelle, existants), libelle, actif: true }));
    nouveau.value = '';
    lignesDons.closest('form').dataset.modifie = '1';
  } });
  zone.append(rubriqueParametre('dons', '🎁 Dons (« Action initiée »)',
    'Ce que les bénévoles peuvent cocher lors d\'une visite. Un don décoché n\'est plus proposé mais reste lisible dans '
    + 'l\'historique ; un libellé modifié change aussi dans l\'historique.',
    [lignesDons, el('div', { class: 'ajout-don' }, el('label', { for: 'nouveau-don', text: 'Nouveau don' }), nouveau, ajouter)],
    () => [...lignesDons.children].map((li) => ({
      cle: li.dataset.cle,
      libelle: li.querySelector('[name=libelle]').value.trim(),
      actif: li.querySelector('[name=actif]').checked,
    }))));

  // Motifs de refus
  zone.append(rubriqueParametre('motifs_refus', '✋ Motifs de refus proposés',
    `Un motif par ligne (${LIMITES.motifs} au plus) : ils sont proposés d'un toucher au moment de refuser une proposition, `
    + 'et le bénévole voit le motif choisi.',
    el('textarea', { name: 'motifs', rows: String(Math.max(5, P.motifs_refus.length + 1)), 'aria-label': 'Motifs de refus, un par ligne',
      text: P.motifs_refus.join('\n') }),
    (f) => {
      const motifs = f.elements.motifs.value.split('\n').map((m) => m.trim()).filter(Boolean);
      if (motifs.length > LIMITES.motifs || motifs.some((m) => m.length > LIMITES.motif)) {
        toast(`${LIMITES.motifs} motifs au plus, de ${LIMITES.motif} caractères au plus.`, 'erreur'); return null;
      }
      return motifs;
    }));

  // Fonctions
  zone.append(rubriqueParametre('fonctions', '🔧 Fonctions proposées aux bénévoles',
    'Décochez une fonction dont l\'association ne veut pas : elle disparaît des téléphones.',
    el('div', { class: 'pile-cases' }, Object.entries(FONCTIONS).map(([nom, [titre, aide]]) => el('label', { class: 'inline case-fonction' },
      el('input', { type: 'checkbox', name: nom, checked: P.fonctions[nom] !== false }),
      el('span', {}, el('strong', { text: titre }), el('small', { class: 'doux', text: aide }))))),
    (f) => Object.fromEntries(Object.keys(FONCTIONS).map((nom) => [nom, f.elements[nom].checked]))));
}

init();
