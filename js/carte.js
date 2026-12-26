// Interface maraudeur : carte, signalements, passages, propositions.
import {
  CONFIG, sb, exigerRole, deconnexion, el, vider, toast, messageErreur, dateRelative, dateComplete,
  DONS, TYPES_PASSAGE, TYPES_PROPOSITION, ROLES, CATEGORIES_BESOIN, SEXES, ARRONDISSEMENTS, AGES, libelleAge,
  arrondir, enregistrerServiceWorker, brancherAffichage, nb, auteursPossibles, MARAUDE_MEDICALE, NOM_MEDICALE, ROLES_CARTE, estEquipier, peutCoordonner, sessionRevoquee,
  brancherErreurs, grouperPar, jourLisible, dureeDepuis, motsRecherche, trierRecherche, guidesPour, lienGuide,
} from './commun.js';
import { chargerParametres, retenirParametres, requeteParametres, fonctionActive, PARAMETRES } from './parametres.js';
import {
  creerCarte, marqueurPoint, marqueurAttente, ajouterLegende, etatPoint, besoinsDesPropositions, besoinsAFaire, calquePersonnes, dessinerPersonnes, reperesVides, attenteVide, poserAttente, categoriesAFaire, derniersEvenements, ouvrirApercu, suivrePosition, suivreSiAutorise, dansParis,
  brancherOrientation, repereFixe, positionRecente,
  lienGoogleMaps, distanceEntre, capVers, pointCardinal, texteDistance, ordonnerEtapes, liensItineraire, deplacementEnMots, DEPLACEMENT_LOIN,
} from './carte-base.js';
import {
  envoyerProposition, fileAttente, saisiesRefusees, demarrerSynchro, renvoyerSaisie, retirerSaisie, corrigerSaisie,
} from './hors-ligne.js';
import { chercherAdresse, adresseDe, positionDepuisLien } from './lieux.js';
import {
  brancherFiltres, correspond, pointDepuisAttente, debutSoiree, nombreFiltres, resumeFiltres,
} from './filtres.js';
import {
  ouvrirPanneau, fermerPanneau, brancherInstallation, abandonnerSaisie, brancherBrouillon, lireBrouillon, effacerBrouillon, remplirFormulaire,
  champRencontre, lireRencontre, champAbsence, lireAbsence, libelleHorsMaraude, rappelRgpd, lireFormulaire, jourLocal, heureLocale,
  champSexe, champAge, lireAge, champTelephone, champsLieu, remplirAdresse, blocIdentite,
  champBesoins, lireBesoins, ligneBesoin, lireArrondissement, champDons, PRECISIONS_OBLIGATOIRES,
  champsColonnes, lireColonnes, blocColonnes, champPersonnes, lireNombre, texteGroupe,
} from './ui.js';
import {
  soireeEnEvidence, maraudesDu, dessinerZones, chargerContours, dansLaZone, creneauEnMots, libelleZone, puceMaraude, dateLocale,
} from './zones.js';

const $ = (id) => document.getElementById(id);

const etat = {
  natureAjout: 'personne', // « ＋ Ajouter » : 'personne' ou 'spot' (lieu habituel)
  intentionAjout: 'besoin', // « ＋ Ajouter » : 'besoin', 'passage' ou 'spot' (voir INTENTIONS_AJOUT)
  profil: null,
  points: [],
  attente: [],      // propositions en attente côté serveur
  filtres: null,    // filtres de la carte (filtres.js)
  passagesCeSoir: new Set(), // points rencontrés (contact, aperçue) depuis midi, passage validé
  absentsCeSoir: new Set(),   // points avec un passage « absente » validé depuis midi
  consignes: [],    // consignes du soir écrites par l'administrateur
  kits: [],         // boutons « passage express » définis par l'administrateur
  maraudes: [],     // maraudes de ce soir (zones entourées), avec les personnes à voir
  placement: null,  // fonction appelée quand on touche la carte en mode placement
  annulerPlacement: null, // quitte le mode placement (ou l'étape « Le point est-il au bon endroit ? »)
  comptes: null,    // administrateur et coordinateur : noms des comptes (en mémoire seulement)
  equipier: false,  // équipier : carte réduite, saisies validées d'abord par le chef de sa maraude
  enMaraude: false, // équipier : une maraude est en cours (saisies permises)
  chefs: null,      // équipier : chefs qu'il peut désigner [{id, nom}]
  aValider: [],     // chef : saisies de ses équipiers à valider (bandeau)
  mesSaisies: new Map(), // chef, coordinateur : mes saisies validées encore modifiables (id → propose_le)
};

/** Saisies de l'équipier gardées sur le téléphone : jamais montrées sur sa carte (son chef valide d'abord). */
const fileVisible = () => (etat.equipier ? [] : fileAttente());

/** Administrateur ou coordinateur : la fiche dit qui a signalé chaque besoin et chaque passage. */
const voitAuteurs = () => peutCoordonner(etat.profil.role);

/** Administrateur (liste des comptes chargée) : il modifie tout, qui et quand compris. */
const modifieEnAdmin = () => etat.profil.role === 'admin' && !!etat.comptes;

/**
 * Chef ou coordinateur : sa propre saisie (passage ou besoin), pendant le délai des Paramètres
 * après l'envoi (`modification_chef`, même règle que public._modifiable_par_son_auteur, qui décide).
 */
function modifiableParMoi(cible) {
  if (etat.equipier || etat.profil.role === 'admin') return false;
  const heures = PARAMETRES.modification_chef.heures;
  if (!heures) return false;
  const recent = (le) => !!le && new Date(le).getTime() > Date.now() - heures * 3600e3;
  if (cible.attente) return cible.attente.propose_par === etat.profil.id && recent(cible.attente.propose_le);
  const id = cible.passage?.proposition_id || cible.besoin?.proposition_id;
  return !!id && recent(etat.mesSaisies.get(id));
}

/** Mes saisies validées encore modifiables (chef, coordinateur) : envoyées pendant le délai des Paramètres. */
function lireMesSaisies() {
  const heures = PARAMETRES.modification_chef.heures;
  if (etat.equipier || etat.profil.role === 'admin' || !heures) return Promise.resolve({ data: [] });
  return sb.from('propositions').select('id, propose_le').eq('propose_par', etat.profil.id).eq('statut', 'validee')
    .gte('propose_le', new Date(Date.now() - heures * 3600e3).toISOString());
}

/**
 * Icône ✎ sur un passage ou un besoin de la fiche, qui ouvre « Modifier ». Administrateur :
 * tout (qui, quand, et le reste) ; chef ou coordinateur : sa propre saisie, pendant le délai des
 * Paramètres. `cible` : {genre: 'passage'|'besoin', passage | besoin (déjà validé), ou attente
 * (la saisie en attente) et index (besoin)}.
 */
const boutonModifier = (cible) => !!cible && (modifieEnAdmin() || modifiableParMoi(cible))
  && el('button', { type: 'button', class: 'secondaire petit bouton-modifier', text: '✎',
    title: cible.genre === 'passage' ? 'Modifier ce passage' : 'Modifier ce besoin',
    'aria-label': cible.genre === 'passage' ? 'Modifier ce passage' : 'Modifier ce besoin',
    onclick: (e) => { e.stopPropagation(); ouvrirModification(cible, e.currentTarget); } });

/**
 * Tout modifier (administrateur) : actions rangées dans edition.js, chargé à la première fiche
 * ouverte. null pour les autres comptes, ou si le fichier n'a pas pu être chargé.
 */
let edition = null;
async function chargerEdition() {
  if (!modifieEnAdmin()) return null;
  try {
    edition ||= (await import('./edition.js')).creerEdition({ etat, charger, fichePoint, ficheAttente, nomCompte, demarrerPlacement,
      lignePassage, boutonModifier, corrigerProposition, peutCorriger, titreProposition, resumeProposition });
    return edition;
  } catch { return null; }
}

/** Emplacement rempli par `faire(edition)` dès que les actions de l'administrateur sont chargées. */
function placeEdition(faire) {
  if (!modifieEnAdmin()) return null;
  const place = el('div');
  chargerEdition().then((e) => { if (e) place.replaceWith(faire(e)); });
  return place;
}

/** Nom d'un compte (null si la liste n'est pas chargée, par exemple sans réseau). */
function nomCompte(id) {
  if (!etat.comptes || !id) return null;
  if (id === MARAUDE_MEDICALE) return NOM_MEDICALE;
  return etat.comptes.find((c) => c.id === id)?.nom_affiche || 'compte supprimé';
}

/** Noms des comptes, lus une fois (administrateur et coordinateur seulement). */
async function chargerComptes() {
  if (!voitAuteurs() || etat.comptes) return;
  const { data, error } = await sb.from('profils').select('id, nom_affiche, role');
  if (!error) etat.comptes = data;
}

let carte, calquePoints, marqueurTemp, synchroniserMaintenant;
const attente = attenteVide(); // cercles « en attente », dans le calque des personnes (bulles)

// ---------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------
async function init() {
  brancherErreurs('carte');
  const { profil } = await exigerRole(ROLES_CARTE);
  etat.profil = profil;
  etat.equipier = estEquipier(profil.role);
  document.body.classList.toggle('equipier', etat.equipier);
  enregistrerServiceWorker();
  await chargerParametres(); // seuils de couleur, dons, fonctions activées (avant la légende)

  document.title = CONFIG.nomAssociation;
  $('titre').textContent = CONFIG.nomAssociation;
  $('menu-nom').textContent = profil.nom_affiche || 'Mon compte';
  $('menu-mon-nom').hidden = !('prenom' in profil); // base pas encore mise à jour : rien
  $('menu-role').textContent = ROLES[profil.role];
  $('menu-admin').hidden = !peutCoordonner(profil.role);
  $('menu-parties').hidden = profil.role !== 'admin';
  $('menu-compte-rendu').hidden = $('btn-compte-rendu').hidden = profil.role !== 'admin';
  if (profil.role === 'coordinateur') $('menu-admin').textContent = 'Interface de coordination';
  brancherAffichage($('menu'));
  brancherInstallation($('menu'));

  carte = creerCarte('carte', { rotation: true });
  brancherOrientation(carte);
  ajouterLegende(carte);
  brancherFiltres(carte, 'maraudes_filtres_carte', (f) => { etat.filtres = f; dessiner(); });
  if (!etat.equipier) ajouterBoutonRecherche(); // la recherche se fait par surnom : pas pour l'équipier
  $('menu-equipier').hidden = !etat.equipier;
  calquePoints = calquePersonnes(carte);
  carte.on('click', (e) => { if (etat.placement) etat.placement(e.latlng); });

  brancherBoutons();
  appliquerFonctions();
  suivreSiAutorise(carte, { centrer: true }); // point bleu en direct, carte sur la camionnette, si la localisation est autorisée
  majReseau();
  majFile();
  window.addEventListener('online', majReseau);
  window.addEventListener('offline', majReseau);
  window.addEventListener('file-attente', majFile);

  await Promise.all([charger(), chargerComptes()]);
  synchroniserMaintenant = demarrerSynchro(charger);
  // un lien vers une fiche passe d'abord ; puis une saisie non terminée ; sinon, la première fois, la visite guidée
  // compte sans prénom ni nom (créé avant qu'ils soient demandés) : on les demande
  if (!ouvrirDepuisLien() && !proposerBrouillon() && !demanderMonNom()) {
    if (etat.equipier) accueilEquipier(); else proposerVisite();
  }
  window.addEventListener('hashchange', ouvrirDepuisLien);
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (navigator.onLine) charger().then((relu) => { if (!relu) majZones(); }); else majZones(); // l'heure avance
  }, 120000);
}

function brancherBoutons() {
  $('btn-actualiser').addEventListener('click', () => charger(true));
  $('btn-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    const m = $('menu');
    m.hidden = !m.hidden;
    $('btn-menu').setAttribute('aria-expanded', String(!m.hidden));
  });
  document.addEventListener('click', (e) => { if (!$('menu').contains(e.target)) $('menu').hidden = true; });
  $('menu-deconnexion').addEventListener('click', deconnexion);
  $('menu-mes-propositions').addEventListener('click', () => { $('menu').hidden = true; mesPropositions(); });
  $('menu-parties').addEventListener('click', async () => {
    $('menu').hidden = true;
    const e = await chargerEdition();
    if (e) e.personnesParties(); else toast('Liste indisponible sans réseau.', 'erreur');
  });
  $('menu-aide').addEventListener('click', () => { $('menu').hidden = true; ouvrirAide(); });
  $('menu-mon-nom').addEventListener('click', () => { $('menu').hidden = true; ouvrirMonNom(); });
  $('menu-consignes').addEventListener('click', () => { $('menu').hidden = true; ouvrirConsignes(); });
  $('menu-a-apporter').addEventListener('click', () => { $('menu').hidden = true; ouvrirAApporter(); });
  $('menu-maraudes').addEventListener('click', () => { $('menu').hidden = true; ouvrirMaraudes(); });
  $('menu-equipier').addEventListener('click', () => { $('menu').hidden = true; ouvrirAccueilEquipier(); });
  $('pastille-file').addEventListener('click', mesPropositions);

  $('btn-localiser').addEventListener('click', async () => {
    try { await suivrePosition(carte); } catch (err) { toast(err.message, 'erreur'); }
  });

  $('btn-signaler').addEventListener('click', choisirAjout);
  $('btn-autour').addEventListener('click', () => autourDeMoi());
  $('btn-compte-rendu').addEventListener('click', () => { location.href = $('menu-compte-rendu').href; });
  $('btn-annuler-placement').addEventListener('click', arreterPlacement);
  $('btn-placer-ici').addEventListener('click', async () => {
    try {
      const pos = await maPosition();
      etat.placement?.({ lat: pos.lat, lng: pos.lng, gps: true, precision: pos.precision });
    } catch (err) { toast(err.message, 'erreur'); }
  });
}

/** Bandeau « Hors ligne » sous l'en-tête ; la carte se décale d'autant. */
function majReseau() {
  const bandeau = $('pastille-reseau');
  bandeau.hidden = navigator.onLine;
  document.documentElement.style.setProperty('--haut-reseau', bandeau.hidden ? '0px' : `${bandeau.offsetHeight}px`);
  carte?.invalidateSize();
}

/** Compteur de l'en-tête : saisies refusées (rouge) ou en attente de réseau (jaune). */
function majFile() {
  const n = fileAttente().length;
  const refus = saisiesRefusees().length;
  const p = $('pastille-file');
  p.hidden = n === 0 && refus === 0;
  p.classList.toggle('refus', refus > 0);
  p.textContent = refus > 0 ? `⚠ ${refus} non envoyée${refus > 1 ? 's' : ''}` : `${n} à envoyer`;
  p.title = refus > 0 ? 'Saisies refusées, gardées sur le téléphone : voir « Mes propositions »'
    : 'Saisies gardées sur le téléphone, envoyées automatiquement au retour du réseau';
  if (carte) dessinerAttente();
}

// ---------------------------------------------------------------------
// Données
// ---------------------------------------------------------------------
// Sobriété (formule gratuite de Supabase) : toutes les 2 minutes, on demande
// seulement l'empreinte des données (quelques octets) ; on ne retélécharge
// tout que si elle a changé, ou au moins tous les quarts d'heure.
const sobriete = { signature: null, dernierComplet: 0, signatureRecue: null };
const RECHARGE_COMPLETE = 15 * 60e3;

const demanderSignature = () => sb.rpc('signature_donnees', { p_depuis: debutSoiree().toISOString() });

/**
 * Vrai si rien n'a changé depuis le dernier chargement complet ; sinon, l'empreinte
 * reçue est gardée pour le rechargement (une seule demande d'empreinte).
 */
async function rienNaChange() {
  if (!sobriete.signature || Date.now() - sobriete.dernierComplet > RECHARGE_COMPLETE) return false;
  const reponse = await demanderSignature();
  if (reponse.data === 'deconnecte') { await sessionRevoquee(); return true; }
  if (!reponse.error && reponse.data === sobriete.signature) return true;
  sobriete.signatureRecue = reponse;
  return false;
}

/** Fonctions que l'association a désactivées (« Paramètres ») : boutons masqués. */
function appliquerFonctions() {
  $('btn-autour').hidden = etat.equipier || !fonctionActive('autour');
}

/**
 * `apresEnvoi` : une saisie vient de partir, les données ont changé : pas besoin de
 * demander l'empreinte d'abord. Renvoie vrai si tout a été relu.
 */
async function charger(manuel = false, apresEnvoi = false) {
  if (etat.equipier) return chargerEquipier(manuel, apresEnvoi);
  try {
    sobriete.signatureRecue = null;
    if (!manuel && !apresEnvoi && await rienNaChange()) return false;
    const [rSignature, rPoints, rBesoins, rCeSoir, rAttente, rConsignes, rKits, rParametres, rAValider, rMesSaisies] = await Promise.all([
      sobriete.signatureRecue || demanderSignature(),
      sb.from('points')
        .select('id, lat, lng, surnom, description, urgent, adresse, arrondissement, '
          + 'sexe, age, telephone, nombre, colonnes, nature, statut, vu_le, modifie_le')
        .eq('statut', 'actif'),
      // en cours (« pris en charge ») et responsable : pour « À apporter ce soir »
      sb.from('besoins').select(`id, point_id, categorie, precisions, urgent, signale_le, en_cours_le, responsable, echeance, proposition_id${
        voitAuteurs() ? ', signale_par' : ''}`).eq('statut', 'a_faire'),
      sb.from('passages').select('point_id, type').gte('fait_le', debutSoiree().toISOString()),
      lireAttente(),
      sb.from('consignes').select('id, texte, cree_le, fin_le').order('cree_le', { ascending: false }),
      sb.from('passages_express').select('id, libelle, type, dons').order('cree_le'),
      requeteParametres(),
      // saisies de mes équipiers qui m'attendent (bandeau)
      sb.rpc('saisies_a_valider'),
      // mes saisies récentes, encore modifiables (✎ sur la fiche)
      lireMesSaisies(),
    ]);
    etat.mesSaisies = new Map((rMesSaisies.error ? [] : rMesSaisies.data || []).map((x) => [x.id, x.propose_le]));
    // appareil déconnecté à distance par un administrateur : tout est effacé
    if (rSignature.data === 'deconnecte') { await sessionRevoquee(); return; }
    if (rPoints.error) throw rPoints.error;
    if (rBesoins.error) throw rBesoins.error;
    if (rCeSoir.error) throw rCeSoir.error;
    etat.passagesCeSoir = new Set(rCeSoir.data.filter((x) => x.type !== 'absent').map((x) => x.point_id));
    etat.absentsCeSoir = new Set(rCeSoir.data.filter((x) => x.type === 'absent').map((x) => x.point_id));
    if (rAttente.error) throw rAttente.error;
    etat.points = rPoints.data;
    // besoins « à faire » rattachés à chaque personne (couleur, croix « soin », fiche)
    const parPoint = grouperPar(rBesoins.data, 'point_id');
    for (const pt of etat.points) pt.besoinsOuverts = parPoint.get(pt.id) || [];
    majAApporter();
    // saisie d'un équipier pas encore validée par son chef : rien sur la carte (le chef la voit dans son bandeau)
    etat.attente = rAttente.data.filter((a) => !(a.chef_id && !a.chef_vu_le));
    etat.aValider = rAValider.error ? [] : rAValider.data || [];
    // tables absentes (mise à jour de la base pas encore faite) : rien à montrer, la carte marche quand même
    etat.consignes = rConsignes.error ? [] : rConsignes.data;
    etat.kits = rKits.error ? [] : rKits.data;
    if (!rParametres.error) { retenirParametres(rParametres.data); appliquerFonctions(); }
    // empreinte indisponible (script Supabase pas encore appliqué) : tout est rechargé, comme avant
    sobriete.signature = rSignature.error ? null : rSignature.data;
    sobriete.dernierComplet = Date.now();
    dessiner();
    majConsignes();
    majZones();
    majBandeauChef();
    if (manuel) toast('Carte à jour.');
    return true;
  } catch (err) {
    toast(`Carte non actualisée : ${messageErreur(err)}`, 'erreur');
    return false;
  }
}

/** Propositions en attente (sans `signalement_id` tant que la base n'est pas mise à jour). */
async function lireAttente() {
  const requete = (colonnes) => sb.from('propositions').select(colonnes).eq('statut', 'en_attente').order('propose_le');
  const r = await requete('id, type, point_id, signalement_id, donnees, propose_par, propose_le, saisi_par, chef_id, chef_vu_le');
  if (!r.error) return r;
  const r2 = await requete('id, type, point_id, signalement_id, donnees, propose_par, propose_le');
  return r2.error ? requete('id, type, point_id, donnees, propose_par, propose_le') : r2;
}

/** Passages de ce soir en attente (ou pas encore envoyés) d'un point, du type voulu. */
const passagesEnAttenteCeSoir = (enAttente, debut, absent) => enAttente.some((a) => a.type === 'passage'
  && a.donnees?.passage_type && (a.donnees.passage_type === 'absent') === absent
  && (a.donnees?.fait_le || a.propose_le || new Date().toISOString()) >= debut);

/** Vrai si la personne a déjà été rencontrée ce soir (contact ou aperçue ; validé, en attente ou pas encore envoyé). */
function visiteCeSoir(pointId, enAttente = attentePour(pointId), debut = debutSoiree().toISOString()) {
  return etat.passagesCeSoir.has(pointId) || passagesEnAttenteCeSoir(enAttente, debut, false);
}

/** Absente ce soir et pas rencontrée depuis : à repasser. */
const absenteCeSoir = (pointId, enAttente, debut) => (etat.absentsCeSoir.has(pointId)
  || passagesEnAttenteCeSoir(enAttente, debut, true));

const reperes = reperesVides(); // repères déjà dessinés : seuls ceux qui changent sont refaits

/** Le point tel qu'il est maintenant (un repère peut avoir été fait avant le dernier rechargement). */
const pointActuel = (id, ancien) => etat.points.find((x) => x.id === id) || ancien;

function dessiner() {
  if (!calquePoints) return;
  // propositions en attente rangées par personne (file du téléphone lue une seule fois)
  const parPoint = grouperPar([...etat.attente, ...fileVisible().map((a) => ({ ...a, locale: true }))], 'point_id');
  const debut = debutSoiree().toISOString();
  for (const p of etat.points) {
    const enAttente = parPoint.get(p.id) || [];
    p.visiteCeSoir = visiteCeSoir(p.id, enAttente, debut);
    p.absenteCeSoir = !p.visiteCeSoir && absenteCeSoir(p.id, enAttente, debut);
    Object.assign(p, besoinsDesPropositions(enAttente)); // rouge « ! » dès l'envoi d'un besoin
  }
  calquePoints = dessinerPersonnes(carte, calquePoints, reperes, etat.points,
    (p) => !etat.filtres || correspond(p, etat.filtres),
    (p) => marqueurPoint(p, () => { const pt = pointActuel(p.id, p); if (etat.placement) dejaLa(pt); else ouvrirAuToucher(pt); }));
  dessinerAttente();
}

function dessinerAttente() {
  if (!calquePoints) return;
  const locales = fileVisible().map((p) => ({ ...p, locale: true, propose_par: p.propose_par || etat.profil.id }));
  const marqueurs = [];
  for (const prop of [...etat.attente, ...locales]) {
    if (prop.type !== 'nouveau_point') continue;
    if (etat.filtres && !correspond(pointDepuisAttente(prop), etat.filtres)) continue;
    const d = prop.donnees;
    marqueurs.push(marqueurAttente(d.lat, d.lng, d.surnom, () => (etat.placement ? dejaLa(prop) : ouvrirAuToucher(prop)),
      d.besoins_nouveaux || []));
  }
  poserAttente(calquePoints, attente, marqueurs);
}

// ---------------------------------------------------------------------
// Plusieurs personnes au même endroit (sous un même pont…) : leurs points se
// recouvrent ; un toucher propose la liste au lieu d'ouvrir celui du dessus.
// ---------------------------------------------------------------------
const RAYON_VOISINS = 22; // pixels : la moitié de la zone de toucher d'un point

/** Ce qui est dessiné sur la carte, avec de quoi ouvrir sa fiche. */
function affichesSurLaCarte({ filtres: avecFiltres = true } = {}) {
  const filtres = avecFiltres ? etat.filtres : null;
  const locales = fileVisible().map((p) => ({ ...p, locale: true, propose_par: p.propose_par || etat.profil.id }));
  return [
    ...etat.points.filter((p) => !filtres || correspond(p, filtres))
      // couleur et libellé calculés seulement si on les lit (un toucher n'en a besoin que pour les voisins)
      .map((p) => ({ cible: p, lat: p.lat, lng: p.lng, nom: p.surnom || 'Sans surnom', get cle() { return etatPoint(p).cle; },
        spot: p.nature === 'spot', get libelle() { return etatPoint(p).libelle; }, ouvrir: () => fichePoint(p) })),
    ...[...etat.attente, ...locales].filter((a) => a.type === 'nouveau_point'
      && (!filtres || correspond(pointDepuisAttente(a), filtres)))
      .map((a) => ({ cible: a, lat: a.donnees.lat, lng: a.donnees.lng, cle: 'attente', libelle: 'En attente de validation',
        nom: a.donnees.surnom || (a.donnees.nature === 'spot' ? 'Nouveau lieu habituel' : 'Nouvelle personne'),
        ouvrir: () => ficheAttente(a) })),
  ];
}

function ouvrirAuToucher(cible) {
  const tous = affichesSurLaCarte();
  const moi = tous.find((x) => x.cible.id === cible.id)
    || { lat: cible.lat ?? cible.donnees?.lat, lng: cible.lng ?? cible.donnees?.lng };
  const ici = carte.latLngToContainerPoint([moi.lat, moi.lng]);
  const voisins = tous.filter((x) => carte.latLngToContainerPoint([x.lat, x.lng]).distanceTo(ici) <= RAYON_VOISINS);
  if (voisins.length < 2) { apercu(cible, moi); return; }
  ouvrirPanneau(el('div', {},
    el('h2', { text: `${voisins.length} personnes à cet endroit` }),
    el('p', { class: 'aide', text: 'Leurs points se recouvrent sur la carte. Choisissez :' }),
    el('div', { class: 'pile-boutons' }, voisins.map((x) => el('button', { type: 'button', class: 'secondaire choix-voisin',
      onclick: x.ouvrir },
    el('span', { class: `point-carte point-${x.cle}${x.spot ? ' spot' : ''}`, 'aria-hidden': 'true' }),
    el('span', {}, el('strong', { text: x.nom }), el('br'), el('small', { text: x.libelle })))))));
}

/** Bulle d'aperçu d'une personne (ou d'un signalement pas encore validé) ; la fiche s'ouvre par son bouton. */
function apercu(cible, ici) {
  if (cible.donnees) {
    ouvrirApercu(carte, { lat: ici.lat, lng: ici.lng, nom: cible.donnees.surnom || 'Nouvelle personne',
      etat: 'En attente de validation', groupe: texteGroupe(cible.donnees.nombre), ouvrir: () => ficheAttente(cible) });
    return;
  }
  ouvrirApercu(carte, { lat: cible.lat, lng: cible.lng, nom: cible.surnom || 'Sans surnom', etat: etatPoint(cible).libelle,
    groupe: texteGroupe(cible.nombre), besoins: categoriesAFaire(cible, { avecAutre: true }),
    evenements: etat.equipier ? null : derniersEvenements(cible, attentePour(cible.id)),
    ouvrir: () => fichePoint(pointActuel(cible.id, cible)) });
}

/**
 * Personne signalée mais pas encore validée, vue comme un point : une autre
 * équipe peut y noter un passage ou un besoin, rattaché dès la validation.
 */
const pointDepuisSignalement = (prop) => ({
  id: null, signalement: prop, surnom: prop.donnees?.surnom || '', lat: prop.donnees?.lat, lng: prop.donnees?.lng,
  besoinsOuverts: [],
});
const cibleDe = (p) => (p.signalement ? { point_id: null, signalement_id: p.signalement.id } : { point_id: p.id });
const signalementEnAttente = (id) => etat.attente.find((a) => a.id === id && a.type === 'nouveau_point');

/** Saisies notées sur un signalement en attente (envoyées ou encore sur le téléphone). */
const lieesAuSignalement = (id) => [
  ...etat.attente.filter((a) => a.signalement_id === id),
  ...fileVisible().filter((a) => a.signalement_id === id).map((a) => ({ ...a, locale: true })),
];

const attentePour = (pointId) => [
  ...etat.attente.filter((a) => a.point_id === pointId),
  ...fileVisible().filter((a) => a.point_id === pointId).map((a) => ({ ...a, locale: true })),
];

// ---------------------------------------------------------------------
// Mode « placer un point sur la carte »
// ---------------------------------------------------------------------
function demarrerPlacement(texte, rappel) {
  fermerPanneau(true);
  etat.annulerPlacement = arreterPlacement;
  $('bandeau-texte').textContent = texte;
  $('bandeau-placement').hidden = false;
  $('bandeau-consignes').hidden = true;
  $('bandeau-zones').hidden = true;
  $('bandeau-chef').hidden = true;
  $('flottants').hidden = true;
  carte.getContainer().style.cursor = 'crosshair';
  etat.placement = (ll) => {
    if (!dansParis(ll.lat, ll.lng)) { toast('Cet endroit est en dehors de la zone couverte.', 'erreur'); return; }
    arreterPlacement();
    rappel(poserMarqueurTemp(ll), !!ll.gps, ll.precision);
  };
}

/** Marqueur bleu pointillé sur l'emplacement choisi ; renvoie la position arrondie. */
function poserMarqueurTemp(ll, { centrer = true, zoom = 17 } = {}) {
  retirerMarqueurTemp();
  const pos = { lat: arrondir(ll.lat), lng: arrondir(ll.lng) };
  marqueurTemp = repereFixe(pos.lat, pos.lng, 'point-choisie').addTo(carte);
  if (centrer) carte.setView([pos.lat, pos.lng], Math.max(carte.getZoom(), zoom));
  return pos;
}

function arreterPlacement() {
  etat.placement = null;
  etat.annulerPlacement = null;
  $('bandeau-placement').hidden = true;
  $('flottants').hidden = false;
  carte.getContainer().style.cursor = '';
  majConsignes();
  majBandeauChef();
}

function retirerMarqueurTemp() { marqueurTemp?.remove(); marqueurTemp = null; }

// ---------------------------------------------------------------------
// « Signaler » : choix de l'emplacement (position, carte, adresse, lien)
// ---------------------------------------------------------------------
const TEXTE_TOUCHER = 'Touchez la carte à l\'endroit exact où se trouve la personne.';

/**
 * « ＋ Ajouter » : trois intentions, chacune avec son questionnaire (toutes trois font un
 * `nouveau_point`, comme avant ; rien ne change pour la validation par le chef ou l'administrateur) :
 * - 'besoin' : signalement d'une personne qui a un besoin ou une situation à suivre ; besoins
 *   obligatoires ; en maraude, a posteriori ou hors maraude (`formulaireNouveau`) ;
 * - 'passage' : rencontre en maraude avec une personne pas encore sur la carte ; type de rencontre,
 *   dons, note ; besoins facultatifs ; jamais hors maraude (`formulaireNouveau`, intention 'passage') ;
 * - 'spot' : lieu habituel, sans rencontre ni besoin (`formulaireLieuHabituel`).
 * Une personne déjà sur la carte : sa fiche (« ✅ Passage », « 📋 Besoin »), proposée aussi
 * à la vérification de l'emplacement quand elle est tout près.
 */
const INTENTIONS_AJOUT = {
  besoin: { titre: '📋 Signaler un besoin ou une situation à suivre', nature: 'personne',
    detail: 'Une personne a besoin de quelque chose (vêtements, soins, renseignements…) ou sa situation est à suivre. '
      + 'En maraude, après coup, ou en dehors d\'une maraude (vue en passant, situation qu\'on vous a rapportée).' },
  passage: { titre: '✅ Signaler un passage', nature: 'personne',
    detail: 'Vous avez rencontré ou aperçu en maraude une personne qui n\'est pas encore sur la carte : la rencontre, '
      + 'ce qui a été donné. Un besoin peut être ajouté, s\'il y en a un.' },
  spot: { titre: '📌 Ajouter un lieu habituel', nature: 'spot',
    detail: 'Un endroit où une personne se trouve souvent, sans rencontre ni besoin à signaler : pour l\'avoir sur la carte.' },
};

function choisirIntention(intention) {
  etat.intentionAjout = INTENTIONS_AJOUT[intention] ? intention : 'besoin';
  etat.natureAjout = INTENTIONS_AJOUT[etat.intentionAjout].nature;
}

function choisirAjout() {
  arreterPlacement();
  if (etat.equipier && !etat.enMaraude) { toast(texteHorsMaraude(), 'erreur'); return; }
  const choix = (intention) => el('button', { type: 'button', class: 'secondaire choix-ajout', dataset: { intention },
    onclick: () => { choisirIntention(intention); choisirEmplacement(); } },
  el('span', { text: INTENTIONS_AJOUT[intention].titre }), el('small', { text: INTENTIONS_AJOUT[intention].detail }));
  ouvrirPanneau(el('div', {},
    el('h2', { text: 'Que voulez-vous ajouter ?' }),
    el('div', { class: 'pile-boutons' }, ['besoin', 'passage', 'spot'].map(choix)),
    el('p', { class: 'aide', text: 'La personne est déjà sur la carte ? Touchez son point, puis « Ouvrir la fiche » : '
      + '« ✅ Passage » ou « 📋 Besoin ».' }),
  ));
}

function choisirEmplacement() {
  arreterPlacement();
  const choix = (texte, action) => el('button', { type: 'button', class: 'secondaire choix-lieu', text: texte, onclick: action });
  ouvrirPanneau(el('div', {},
    el('h2', { text: etat.natureAjout === 'spot' ? 'Où se trouve ce lieu ?' : 'Où se trouve la personne ?' }),
    etat.natureAjout !== 'spot' && el('p', { class: 'aide', text: 'Si la personne est déjà sur la carte, elle vous sera '
      + 'proposée en vérifiant l\'emplacement.' }),
    el('div', { class: 'pile-boutons' },
      choix('📍 Ma position actuelle', utiliserMaPosition),
      choix('🗺️ Toucher un endroit sur la carte',
        () => demarrerPlacement(TEXTE_TOUCHER, (pos, gps, precision) => nouveauAvecAdresse(pos, null, gps, precision))),
      choix('🏠 Saisir une adresse', ecranAdresse),
      choix('🔗 Coller un lien Google Maps', ecranLien)),
  ));
}

/** Position du téléphone : tout de suite si le point bleu est récent, sinon par le GPS. */
async function maPosition() {
  const recente = positionRecente(carte);
  if (!recente) return suivrePosition(carte);
  carte.setView([recente.lat, recente.lng], Math.max(carte.getZoom(), 17));
  return recente;
}

async function utiliserMaPosition(e) {
  const bouton = e.currentTarget;
  bouton.parentElement.querySelector('.message.erreur')?.remove();
  let annule = false;
  const annuler = el('button', { type: 'button', class: 'secondaire', text: 'Annuler la recherche',
    onclick: () => { annule = true; remettre(); } });
  const remettre = () => { bouton.disabled = false; bouton.textContent = '📍 Ma position actuelle'; annuler.remove(); };
  if (!positionRecente(carte)) {
    bouton.disabled = true;
    bouton.textContent = 'Recherche de votre position… (jusqu\'à 15 s)';
    bouton.after(annuler);
  }
  try {
    const pos = await maPosition();
    if (annule) return;
    if (!dansParis(pos.lat, pos.lng)) throw new Error('Votre position est en dehors de la zone couverte.');
    fermerPanneau(true);
    nouveauAvecAdresse(poserMarqueurTemp(pos), null, true, pos.precision);
  } catch (err) {
    if (annule) return;
    remettre();
    // le message reste affiché (il disparaissait au bout de quelques secondes)
    bouton.after(el('p', { class: 'message erreur', role: 'alert', text: err.message }));
  }
}

/**
 * Étape de vérification avant le formulaire : la carte zoome sur le point, un
 * encadré en bas affiche l'adresse ; toucher la carte déplace le point.
 */
const PRECISION_FAIBLE = 50; // mètres : au-delà, le point risque d'être mal placé
const DEPLACEMENT_LEGER = 30; // mètres : le point est ajusté, l'adresse trouvée ou choisie reste

function nouveauAvecAdresse(pos, adresse = null, surPlace = false, precision = null) {
  fermerPanneau(true);
  const encadre = $('confirmation-emplacement');
  // Précision du GPS (seulement pour une position prise par le téléphone)
  const ligneGps = $('confirmation-precision');
  const majPrecision = (p) => {
    ligneGps.hidden = p == null;
    if (p == null) return;
    const m = Math.round(p);
    ligneGps.classList.toggle('faible', m > PRECISION_FAIBLE);
    ligneGps.textContent = m > PRECISION_FAIBLE
      ? `⚠ GPS peu précis (± ${m} m) : vérifiez l'emplacement, ou touchez la carte au bon endroit.`
      : `Précision du GPS : ± ${m} m.`;
  };
  majPrecision(precision);
  // `ou` : position à laquelle l'adresse a été trouvée ou choisie
  let courant = { pos, adresse, ou: pos };
  let numero = 0; // ignore une adresse arrivée après un nouveau déplacement
  // personnes parties autour (une demande, refaite seulement si le point s'éloigne de plus de 150 m)
  const parties = { autour: null, liste: [] };
  const majParties = () => {
    const ici = courant.pos;
    if (parties.autour && L.latLng(parties.autour.lat, parties.autour.lng).distanceTo([ici.lat, ici.lng]) < 150) return;
    parties.autour = ici;
    partiesAutour(ici).then((liste) => {
      if (parties.autour !== ici) return;
      parties.liste = liste;
      if (!encadre.hidden) majProximite(courant.pos, parties.liste);
    });
  };

  const afficherAdresse = () => {
    const ici = ++numero;
    const ligne = $('confirmation-adresse');
    majProximite(courant.pos, parties.liste);
    majParties();
    if (courant.adresse) { ligne.textContent = `📍 Près de : ${courant.adresse}`; return; }
    ligne.textContent = `📍 Position : ${courant.pos.lat.toFixed(5)}, ${courant.pos.lng.toFixed(5)}`;
    adresseDe(courant.pos.lat, courant.pos.lng).then((a) => {
      if (a && ici === numero) { Object.assign(courant, { adresse: a, ou: courant.pos }); ligne.textContent = `📍 Près de : ${a}`; }
    });
  };
  const terminer = () => {
    etat.placement = null;
    etat.annulerPlacement = null;
    encadre.hidden = true;
    $('flottants').hidden = false;
    carte.getContainer().style.cursor = '';
  };

  courant.pos = poserMarqueurTemp(pos, { zoom: 18 });
  // le point doit rester visible au-dessus de l'encadré du bas
  encadre.hidden = false;
  $('flottants').hidden = true;
  carte.panBy([0, encadre.offsetHeight / 2], { animate: false });
  carte.getContainer().style.cursor = 'crosshair';
  afficherAdresse();

  etat.placement = (ll) => {
    if (!dansParis(ll.lat, ll.lng)) { toast('Cet endroit est en dehors de la zone couverte.', 'erreur'); return; }
    const ici = poserMarqueurTemp(ll, { centrer: false });
    // petit déplacement (quelques mètres) : l'adresse reste ; au-delà, elle est cherchée à nouveau
    const leger = courant.adresse && L.latLng(courant.ou.lat, courant.ou.lng).distanceTo([ici.lat, ici.lng]) <= DEPLACEMENT_LEGER;
    courant = leger ? { ...courant, pos: ici } : { pos: ici, adresse: null, ou: ici };
    majPrecision(ll.gps ? ll.precision : null); // point déplacé à la main : la précision du GPS ne compte plus
    afficherAdresse();
  };
  etat.annulerPlacement = () => { terminer(); retirerMarqueurTemp(); };
  $('btn-confirmer-emplacement').onclick = () => {
    terminer();
    ouvrirFormulaireNouveau(courant.pos, courant.adresse, surPlace);
  };
  $('btn-annuler-confirmation').onclick = () => { terminer(); retirerMarqueurTemp(); };
}

// ---------------------------------------------------------------------
// Doublons : une personne (ou un signalement) déjà sur la carte à cet endroit
// ---------------------------------------------------------------------
const DISTANCE_DOUBLON = 30; // mètres : « Est-ce la même personne ? »
const DISTANCE_PROCHE = 100; // mètres : avertissement léger, avec la liste des fiches proches
const JOURS_RETOUR = 365; // une personne partie depuis moins d'un an est reconnue si elle revient

/** Personnes et signalements en attente, avec de quoi ouvrir leur fiche. */
function dejaSurLaCarte() {
  const locales = fileVisible().map((p) => ({ ...p, locale: true, propose_par: p.propose_par || etat.profil.id }));
  return [
    ...etat.points.map((p) => ({ nom: p.surnom || 'Sans surnom', lat: p.lat, lng: p.lng, attente: false, spot: p.nature === 'spot',
      ouvrir: () => fichePoint(p) })),
    ...[...etat.attente, ...locales].filter((a) => a.type === 'nouveau_point').map((a) => ({
      nom: a.donnees.surnom || (a.donnees.nature === 'spot' ? 'Nouveau lieu habituel' : 'Nouvelle personne'),
      lat: a.donnees.lat, lng: a.donnees.lng, attente: true, spot: a.donnees.nature === 'spot', ouvrir: () => ficheAttente(a) })),
  ];
}

/**
 * Personnes parties (fiches archivées depuis moins d'un an) autour d'une position, à 300 m
 * environ : une petite demande à la vérification de l'emplacement. Sans réseau : aucune.
 */
async function partiesAutour(pos) {
  if (!navigator.onLine || etat.equipier) return [];
  const [dLat, dLng] = [0.0027, 0.004];
  const { data, error } = await sb.from('points').select('*').eq('statut', 'archive')
    .gte('modifie_le', new Date(Date.now() - JOURS_RETOUR * 864e5).toISOString())
    .gte('lat', pos.lat - dLat).lte('lat', pos.lat + dLat).gte('lng', pos.lng - dLng).lte('lng', pos.lng + dLng)
    .limit(30);
  return error ? [] : data.map((p) => ({ nom: p.surnom || 'Sans surnom', lat: p.lat, lng: p.lng, partie: p.modifie_le,
    spot: p.nature === 'spot', ouvrir: () => reactiverFiche(p) }));
}

/** Une personne partie revient : un passage (vue ou contact) fait revenir sa fiche à la validation. */
function reactiverFiche(p) {
  formulairePassage({ ...p, besoinsOuverts: [] }, { reactivation: true });
}

/**
 * Encadré « Le point est-il au bon endroit ? » : prévient si quelqu'un est déjà tout près
 * (moins de 30 m), et montre les fiches à moins de 100 m, personnes parties comprises (`parties`).
 */
function majProximite(pos, parties = []) {
  const zone = $('confirmation-proche');
  const ici = L.latLng(pos.lat, pos.lng);
  const proches = [...dejaSurLaCarte(), ...parties]
    .map((c) => ({ ...c, d: ici.distanceTo([c.lat, c.lng]) }))
    .filter((c) => c.d <= DISTANCE_PROCHE)
    .sort((a, b) => a.d - b.d).slice(0, 4);
  zone.hidden = !proches.length;
  if (!proches.length) { zone.replaceChildren(); return; }
  const [premier] = proches;
  const fort = premier.d <= DISTANCE_DOUBLON;
  zone.classList.toggle('leger', !fort);
  const titre = !fort ? 'Fiches proches (moins de 100 m) : est-ce l\'une d\'elles ?'
    : premier.partie ? `⚠ À ${Math.round(premier.d)} m : « ${premier.nom} », partie (fiche archivée le `
      + `${jourLisible(premier.partie)}). Est-ce la même personne ?`
    : `⚠ ${premier.attente ? 'Signalement en attente' : 'Déjà sur la carte'} à ${Math.round(premier.d)} m : `
      + `« ${premier.nom} ». Est-ce la même personne ?`;
  const libelle = (c, i) => {
    if (i === 0 && fort) return c.partie ? 'Oui : réactiver sa fiche' : c.attente ? 'Voir ce signalement' : 'Oui : ouvrir sa fiche';
    return `${c.spot ? '📌 ' : ''}« ${c.nom} »${c.attente ? ' (en attente)' : c.partie ? ' (partie) : réactiver' : ''} · ${Math.round(c.d)} m`;
  };
  zone.replaceChildren(el('p', { text: titre }),
    ...proches.map((c, i) => el('button', { type: 'button', class: `secondaire${i || !fort ? ' petit' : ''}`, text: libelle(c, i),
      onclick: () => { etat.annulerPlacement?.(); c.ouvrir(); } })));
}

/** Point (ou signalement) touché pendant qu'on place un nouveau point. */
function dejaLa(cible) {
  const attente = !!cible.donnees;
  const nom = attente ? (cible.donnees.surnom || 'Nouvelle personne') : (cible.surnom || 'Sans surnom');
  const ll = attente ? { lat: cible.donnees.lat, lng: cible.donnees.lng } : { lat: cible.lat, lng: cible.lng };
  ouvrirPanneau(el('div', {},
    el('h2', { text: attente ? 'Un signalement en attente est déjà ici' : 'Une personne est déjà ici' }),
    el('p', { text: `« ${nom} » est déjà sur la carte à cet endroit. Est-ce la personne que vous voulez signaler ?` }),
    el('div', { class: 'pile-boutons' },
      el('button', { type: 'button', text: attente
        ? `Oui : voir ce signalement${cible.locale ? '' : ' (enregistrer un passage)'}` : 'Oui : ouvrir sa fiche (enregistrer un passage)',
        onclick: () => { etat.annulerPlacement?.(); if (attente) ficheAttente(cible); else fichePoint(cible); } }),
      el('button', { type: 'button', class: 'secondaire', text: 'Non, une autre personne : placer le point ici',
        onclick: () => { const placer = etat.placement; fermerPanneau(true); placer?.(ll); } }))));
}

/** Formulaire de signalement ; l'adresse approximative s'affiche dès qu'elle est trouvée. */
function ouvrirFormulaireNouveau(pos, adresse = null, surPlace = false) {
  if (etat.natureAjout === 'spot') formulaireLieuHabituel(pos, adresse);
  else formulaireNouveau(pos, adresse, surPlace, etat.intentionAjout === 'passage' ? 'passage' : 'besoin');
  if (adresse) return;
  adresseDe(pos.lat, pos.lng).then((a) => remplirAdresse(document.querySelector('#panneau form'), a));
}

function retourChoix() {
  return el('button', { type: 'button', class: 'secondaire', text: '← Retour', onclick: choisirEmplacement });
}

function mentionOsm() {
  return el('p', { class: 'aide', text: 'Adresses : IGN – Base Adresse Nationale, © les contributeurs d\'OpenStreetMap.' });
}

function ecranAdresse() {
  const champ = el('input', { id: 'f-recherche-adresse', type: 'search', name: 'adresse', required: true,
    autocomplete: 'off', enterkeyhint: 'search', placeholder: 'Ex. 12 rue de Rivoli, Paris' });
  const resultats = el('ul', { class: 'liste', id: 'resultats-adresse' });
  const bouton = el('button', { type: 'submit', text: 'Chercher' });
  const form = el('form', {},
    el('h2', { text: 'Saisir une adresse' }),
    el('label', { for: 'f-recherche-adresse', text: 'Adresse ou lieu (rue, numéro, place, station…)' }),
    champ,
    el('div', { class: 'rangee-boutons' }, bouton, retourChoix()),
    resultats,
    mentionOsm(),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    bouton.disabled = true;
    vider(resultats).append(el('li', { class: 'vide', text: 'Recherche…' }));
    try {
      const lieux = await chercherAdresse(champ.value);
      vider(resultats);
      if (!lieux.length) {
        resultats.append(el('li', { class: 'vide', text: 'Aucune adresse trouvée dans Paris et la petite couronne. '
          + 'Vérifiez l\'orthographe ou ajoutez la ville.' }));
      }
      for (const lieu of lieux) {
        resultats.append(el('li', {}, el('button', { type: 'button', class: 'lien-resultat', text: lieu.adresse,
          onclick: () => { fermerPanneau(true); nouveauAvecAdresse(poserMarqueurTemp(lieu), lieu.adresse); } })));
      }
    } catch (err) {
      vider(resultats);
      toast(err.message, 'erreur');
    } finally { bouton.disabled = false; }
  });
  ouvrirPanneau(form);
  champ.focus();
}

function ecranLien() {
  const champ = el('textarea', { id: 'f-lien', name: 'lien', required: true, rows: 3,
    placeholder: 'Ex. https://maps.app.goo.gl/… ou 48.85661, 2.35222' });
  const bouton = el('button', { type: 'submit', text: 'Trouver l\'endroit' });
  const form = el('form', {},
    el('h2', { text: 'Coller un lien Google Maps' }),
    el('p', { class: 'aide', text: 'Dans Google Maps : touchez le lieu, puis « Partager » → « Copier le lien », '
      + 'et collez-le ci-dessous. Des coordonnées (ex. 48.85661, 2.35222) fonctionnent aussi.' }),
    el('label', { for: 'f-lien', text: 'Lien ou coordonnées' }),
    champ,
    el('div', { class: 'rangee-boutons' }, bouton, retourChoix()),
    mentionOsm(),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    bouton.disabled = true;
    bouton.textContent = 'Recherche…';
    try {
      const lieu = await positionDepuisLien(champ.value);
      fermerPanneau(true);
      nouveauAvecAdresse(poserMarqueurTemp(lieu), lieu.adresse);
    } catch (err) {
      toast(err.message, 'erreur');
      bouton.disabled = false;
      bouton.textContent = 'Trouver l\'endroit';
    }
  });
  ouvrirPanneau(form);
}

// ---------------------------------------------------------------------
// Envoi d'une proposition
// ---------------------------------------------------------------------
async function soumettre(prop, bouton) {
  if (bouton.form?.dataset.correction) { await enregistrerCorrection(prop, bouton.form, bouton); return; }
  if (etat.equipier) { await soumettreEquipier(prop, bouton); return; }
  bouton.disabled = true;
  // administrateur : saisie au nom d'un autre bénévole (« Signalé par » de la main courante)
  const auNomDe = bouton.form?.elements.au_nom_de?.value || null;
  if (auNomDe) prop = { ...prop, propose_par: auNomDe };
  try {
    // saisie d'un administrateur : validée d'office, même envoyée plus tard (hors ligne) ;
    // sauf sur un signalement en attente : elle sera validée avec lui
    const autoValider = peutCoordonner(etat.profil.role) && !prop.signalement_id;
    const res = await envoyerProposition({ ...prop, auto_valider: autoValider });
    if (res.envoyee && autoValider) {
      const { error } = await sb.rpc('valider_proposition', { p_id: res.id, p_commentaire: null });
      if (error) throw error;
      toast(auNomDe ? `Enregistré sur la carte, au nom de ${nomCompte(auNomDe)}.` : 'Enregistré sur la carte.', 'ok');
    } else if (!res.envoyee) {
      toast('Pas de réseau : gardé sur le téléphone, envoi automatique dès que possible.');
    }
    effacerBrouillon();
    retirerMarqueurTemp();
    fermerPanneau(true);
    majFile();
    const relu = navigator.onLine && await charger(false, true);
    if (res.envoyee && !autoValider) {
      // bénévole « de confiance » : la base a pu la valider d'elle-même (elle n'est alors plus en attente)
      const dOffice = etat.profil.confiance
        && (relu ? !etat.attente.some((a) => a.id === res.id) : await valideeDOffice(res.id));
      if (dOffice) toast('Enregistré sur la carte (validé d\'office).', 'ok');
      else if (prop.signalement_id) toast('Envoyé : rattaché à cette personne dès que son signalement sera validé.', 'ok');
      else toast('Envoyé. Un administrateur va valider.', 'ok');
    }
  } catch (err) {
    toast(messageErreur(err), 'erreur');
    bouton.disabled = false;
  }
}

/** Vrai si la proposition a été validée d'office (bénévole de confiance). */
async function valideeDOffice(id) {
  const { data } = await sb.from('propositions').select('statut').eq('id', id).maybeSingle();
  return data?.statut === 'validee';
}

// ---------------------------------------------------------------------
// Corriger une proposition pas encore validée : le formulaire d'origine est
// rouvert, rempli ; « Enregistrer la correction » remplace son contenu.
// ---------------------------------------------------------------------
const originaux = new Map(); // id → contenu d'origine (garde la date de la rencontre)

/** Valeurs du formulaire correspondant au contenu d'une proposition (seulement les champs présents). */
function valeursDepuisDonnees(d, signalement = false) {
  const v = {};
  for (const k of ['surnom', 'description', 'adresse', 'sexe', 'telephone', 'nombre', 'motif', 'note']) if (d[k] !== undefined) v[k] = d[k];
  if (d.arrondissement !== undefined) v.arrondissement = d.arrondissement || (signalement ? 'np' : '');
  if (d.age !== undefined) {
    if (d.age === '' || d.age in AGES) v.age_choix = d.age;
    else { v.age_choix = 'autre'; v.age_autre = d.age; }
  }
  if (d.besoins_nouveaux) {
    v.besoin_categorie = d.besoins_nouveaux.map((b) => b.categorie);
    for (const b of d.besoins_nouveaux) {
      v[`besoin_precisions_${b.categorie}`] = b.precisions || '';
      v[`besoin_urgent_${b.categorie}`] = !!b.urgent;
    }
    if (signalement && !d.besoins_nouveaux.length) v.besoin_aucun = true;
  }
  if (d.besoins_regles) v.besoins_regles = d.besoins_regles;
  // réponses aux questions ajoutées (Paramètres) : oui/non → « oui » / « non »
  for (const [id, r] of Object.entries({ ...d.colonnes, ...d.colonnes_personne })) {
    if (r !== null) v[`col_${id}`] = r === true ? 'oui' : r === false ? 'non' : r;
  }
  // « Dans quel cadre ? » : une ancienne saisie « à distance, hors maraude » (sans `source`) = personne pas vue
  const horsMaraude = d.hors_maraude || (signalement && !d.passage_type);
  if (d.passage_type || horsMaraude) {
    v.cadre = horsMaraude ? 'hors' : d.saisi_le ? 'apres' : 'maintenant';
    if (horsMaraude) v.personne_vue = d.source === 'vue' ? 'vue' : 'informe';
    if (v.cadre !== 'maintenant' && d.fait_le) {
      const f = new Date(d.fait_le);
      v.quand_date = jourLocal(f);
      v.quand_heure = heureLocale(f);
    }
    if (d.passage_type) v.passage_type = d.passage_type;
    v.dons = d.dons || [];
  }
  return v;
}

/** Même contenu de saisie, aux champs vides près (le formulaire rouvert ajoute des listes vides). */
function memeContenu(x, y) {
  const net = (d) => JSON.stringify(Object.entries(d || {})
    .filter(([, v]) => v !== '' && v !== null && v !== undefined && !(Array.isArray(v) && !v.length)
      && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length))
    .sort(([k1], [k2]) => k1.localeCompare(k2)));
  return net(x) === net(y);
}

/**
 * Questionnaire d'une nouvelle personne déjà saisie (correction par son auteur ou par le chef) :
 * une rencontre en maraude sans besoin = « Signaler un passage » ; sinon « Signaler un besoin… ».
 */
function intentionDe(d = {}) {
  if (d.nature === 'spot') return 'spot';
  const besoins = Array.isArray(d.besoins_nouveaux) ? d.besoins_nouveaux : [];
  return !besoins.length && d.passage_type && !d.hors_maraude ? 'passage' : 'besoin';
}

/** Une proposition se corrige si son formulaire peut être rouvert. */
const peutCorriger = (p) => p.type === 'nouveau_point'
  || (['passage', 'besoin'].includes(p.type) && !p.point_id && !!signalementEnAttente(p.signalement_id)
    && (p.type === 'passage' || (p.donnees?.besoins_nouveaux || []).length > 0))
  || (['passage', 'modification', 'archivage'].includes(p.type) && etat.points.some((x) => x.id === p.point_id))
  || (p.type === 'besoin' && (p.donnees?.besoins_nouveaux || []).length > 0 && etat.points.some((x) => x.id === p.point_id));

/** `origine` : 'serveur' (en attente de validation), 'file' (pas encore envoyée) ou 'refusee'. */
function corrigerProposition(p, origine) {
  const d = p.donnees || {};
  const point = etat.points.find((x) => x.id === p.point_id)
    || (p.signalement_id && signalementEnAttente(p.signalement_id) && pointDepuisSignalement(signalementEnAttente(p.signalement_id)));
  if (p.type === 'nouveau_point') {
    choisirIntention(intentionDe(d));
    const pos = poserMarqueurTemp({ lat: d.lat, lng: d.lng });
    if (d.nature === 'spot') formulaireLieuHabituel(pos, d.adresse || null);
    else formulaireNouveau(pos, d.adresse || null, false, etat.intentionAjout);
  } else if (p.type === 'passage' && Array.isArray(d.besoins_absents)) {
    formulaireAbsence(point, { coches: d.besoins_absents });
  } else if (p.type === 'passage') formulairePassage(point);
  else if (p.type === 'besoin') formulaireBesoin(point);
  else if (p.type === 'modification') formulaireModification(point, null, d.lat != null ? { lat: d.lat, lng: d.lng } : null);
  else if (p.type === 'archivage') formulaireArchivage(point);
  const form = document.querySelector('#panneau form');
  if (!form) return;
  originaux.set(p.id, d);
  form.dataset.correction = p.id;
  form.dataset.origine = origine;
  form.dataset.typeOrigine = p.type;
  const titre = form.querySelector('h2');
  titre.textContent = `Corriger : ${titre.textContent}`;
  form.querySelector('button[type=submit]').textContent = 'Enregistrer la correction';
  form.querySelector('.bloc-emplacement button.lien')?.remove(); // l'emplacement ne se corrige pas ici
  form.querySelector('.au-nom-de')?.remove(); // l'auteur d'une saisie ne change pas
  remplirFormulaire(form, valeursDepuisDonnees(d, p.type === 'nouveau_point' && d.nature !== 'spot'));
  // une partie repliée qui contient une réponse (ex. nouveaux besoins d'un passage) est dépliée
  form.querySelectorAll('details').forEach((x) => { if (x.querySelector('input:checked')) x.open = true; });
}

async function enregistrerCorrection(prop, form, bouton) {
  const id = form.dataset.correction;
  const origine = form.dataset.origine;
  const donnees = { ...prop.donnees };
  if (!donnees.fait_le && originaux.get(id)?.fait_le) donnees.fait_le = originaux.get(id).fait_le;
  bouton.disabled = true;
  try {
    // « Signaler un besoin » : avec une rencontre, la saisie devient un passage
    const nouveauType = prop.type !== form.dataset.typeOrigine ? prop.type : null;
    if (origine === 'chef') {
      // le chef valide (et corrige) la saisie de son équipier : elle part à l'administration
      if (!navigator.onLine) throw new Error('Pas de réseau : la validation pourra être faite au retour du réseau.');
      if (nouveauType) throw new Error('Le genre de saisie ne peut pas changer : refusez-la et refaites-la vous-même.');
      // rien de changé : pas de « corrigée par le chef »
      const { error } = await sb.rpc('valider_par_chef', { p_id: id, p_donnees: memeContenu(donnees, originaux.get(id)) ? null : donnees });
      if (error) throw error;
      if (peutCoordonner(etat.profil.role)) {
        const r = await sb.rpc('valider_proposition', { p_id: id, p_commentaire: null });
        if (r.error) throw r.error;
      }
      originaux.delete(id);
      toast(peutCoordonner(etat.profil.role) ? 'Validé : enregistré sur la carte.'
        : 'Validé : transmis à l\'administrateur, qui va le valider à son tour.', 'ok');
      effacerBrouillon();
      retirerMarqueurTemp();
      fermerPanneau(true);
      await charger(false, true);
      return;
    }
    if (origine === 'admin') {
      // l'administrateur corrige la saisie d'un bénévole : la version d'origine est gardée par la base
      if (!navigator.onLine) throw new Error('Pas de réseau : la correction pourra être faite au retour du réseau.');
      if (nouveauType) throw new Error('Pour passer « en maraude » ou « hors maraude », touchez ✎ puis « Changer le cadre ».');
      if (memeContenu(donnees, originaux.get(id))) { toast('Rien n\'a été changé.'); return; }
      const { error } = await sb.from('propositions').update({ donnees }).eq('id', id);
      if (error) throw error;
      originaux.delete(id);
      effacerBrouillon();
      retirerMarqueurTemp();
      fermerPanneau(true);
      await charger(false, true);
      const neuve = etat.attente.find((a) => a.id === id);
      if (neuve?.type === 'nouveau_point') ficheAttente(neuve);
      else if (neuve) { const pt = etat.points.find((x) => x.id === neuve.point_id); if (pt) fichePoint(pt); }
      toast('Correction enregistrée : relisez, puis validez.', 'ok');
      return;
    }
    if (origine === 'serveur') {
      if (!navigator.onLine) throw new Error('Pas de réseau : la correction pourra être faite au retour du réseau.');
      if (nouveauType) {
        // le type d'une proposition envoyée ne change pas : elle est remplacée
        const { error } = await sb.from('propositions').delete().eq('id', id);
        if (error) throw error;
        await envoyerProposition({ ...prop, donnees });
      } else {
        const { error } = await sb.from('propositions').update({ donnees }).eq('id', id);
        if (error) throw error;
      }
    } else {
      corrigerSaisie(id, donnees, nouveauType);
      if (origine === 'refusee') await renvoyerSaisie(id).catch(() => {}); // nouveau refus : elle reste de côté
      else await synchroniserMaintenant?.();
    }
    originaux.delete(id);
    toast('Correction enregistrée.', 'ok');
    effacerBrouillon();
    retirerMarqueurTemp();
    fermerPanneau(true);
    majFile();
    if (navigator.onLine) await charger(false, true);
  } catch (err) {
    toast(messageErreur(err), 'erreur');
    bouton.disabled = false;
  }
}

// ---------------------------------------------------------------------
// Formulaires
// ---------------------------------------------------------------------
/**
 * Signalement d'une personne : le lieu, la personne, ses besoins, puis la
 * rencontre (« Dans quel cadre ? » : je suis en maraude, j'étais en maraude
 * et je signale après, ou en dehors d'une maraude). Sur place (GPS), « Je suis
 * en maraude » et « Visite » sont proposés d'office.
 */
/**
 * Nouvelle personne (`nouveau_point`). `intention` 'besoin' : besoins obligatoires, rencontre
 * en maraude, a posteriori ou hors maraude. 'passage' : la rencontre d'abord (jamais hors
 * maraude), besoins facultatifs ; les questions ajoutées seulement avec un besoin (comme ✅ Passage).
 */
function formulaireNouveau(pos, adresse = null, surPlace = false, intention = 'besoin') {
  const passage = intention === 'passage';
  const contexte = { type: 'nouveau', nature: 'personne', intention: passage ? 'passage' : 'besoin', pos, adresse, surPlace };
  const rencontre = champRencontre({ cadre: surPlace ? 'maintenant' : '', type: surPlace ? 'visite' : '', horsMaraude: !passage,
    legendeNote: passage ? 'Note sur ce passage' : undefined, verbe: passage ? 'j\'enregistre' : undefined,
    seulementMaintenant: etat.equipier });
  // une personne pas encore connue ne peut pas être « absente » (lieu sans rencontre : « Ajouter un lieu habituel »)
  if (passage) rencontre.querySelector('input[name=passage_type][value=absent]')?.closest('label')?.remove();
  const form = el('form', { 'data-saisie': 'signalement', dataset: { intention: contexte.intention } },
    el('h2', { text: passage ? 'Signaler un passage' : 'Signaler un besoin ou une situation à suivre' }),
    passage
      ? aideFormulaire('Une personne rencontrée ou aperçue en maraude, pas encore sur la carte. Décrivez le lieu et la personne '
        + '(surnom ou signe particulier, jamais de nom de famille), puis la rencontre : type, ce qui a été donné, une note. '
        + 'Saisie après coup : « J\'étais en maraude, j\'enregistre a posteriori ». Un besoin constaté peut être coché en bas.')
      : aideFormulaire('Décrivez le lieu et la personne (surnom ou signe particulier, jamais de nom de famille), cochez ses '
        + 'besoins, puis dites dans quel cadre : vous êtes en maraude ; vous étiez en maraude et vous signalez après ; ou vous '
        + 'signalez en dehors d\'une maraude (vue en passant dans la rue, ou situation qu\'on vous a rapportée).'),
    aideObligatoire(),
    groupeLieu(adresse, { changer: () => garder({ nouvelEmplacement: true }) }),
    rappelRgpd(),
    groupePersonne(),
    passage && rencontre,
    passage
      ? champBesoins('📋 Un besoin constaté ? (facultatif)', { precisions: PRECISIONS_OBLIGATOIRES })
      : el('fieldset', { class: 'groupe-formulaire' },
        el('legend', { text: 'Requête, suite à donner' }),
        champBesoins('Besoins constatés', { obligatoire: true })),
    passage ? questionsAvecBesoin() : champsColonnes(),
    !passage && rencontre,
    champAuteur(),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: 'Envoyer' }),
      boutonAnnuler()),
  );
  const garder = brancherBrouillon(form, contexte);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = lireFormulaire(form);
    const besoins = lireBesoins(form);
    soumettre({
      type: 'nouveau_point',
      donnees: {
        lat: pos.lat, lng: pos.lng,
        surnom: v.surnom, description: v.description,
        ...questionnaireDepuis(v),
        besoins_nouveaux: besoins,
        ...lireRencontre(v),
        // passage sans besoin : pas de ligne de la main courante, donc pas ses questions
        ...(!passage || besoins.length ? reponsesColonnes(form) : {}),
      },
    }, e.submitter || form.querySelector('[type=submit]'));
  });
  ouvrirPanneau(form, { onFermer: retirerMarqueurTemp });
  reprendreApresNouvelEmplacement(form, contexte, garder);
}

/**
 * Administrateur : enregistrer la saisie au nom d'un autre bénévole (qui n'a pas pu
 * ou pas su la faire). Il devient « Signalé par » dans la main courante, et l'auteur
 * du passage et des besoins ; la base garde qui a réellement saisi.
 */
function champAuNomDe() {
  if (etat.profil.role !== 'admin' || !etat.comptes) return null;
  const autres = autresComptes();
  const resume = el('summary', { text: '👤 Saisir au nom d\'un autre bénévole' });
  const choix = el('select', { id: 'f-au-nom-de', name: 'au_nom_de' },
    el('option', { value: '', text: `Moi (${etat.profil.nom_affiche || 'mon compte'})` }),
    autres.map((c) => el('option', { value: c.id, text: c.texte })));
  const bloc = el('details', { class: 'au-nom-de' }, resume,
    el('p', { class: 'aide', text: 'Pour un signalement ou un passage qu\'un bénévole voulait faire mais n\'a pas pu ou pas su '
      + 'enregistrer : il apparaîtra comme « Signalé par » dans la main courante.' }),
    el('label', { for: 'f-au-nom-de', text: 'Signalé par' }), choix);
  const maj = () => {
    resume.textContent = choix.value ? `👤 Au nom de : ${nomCompte(choix.value)}` : '👤 Saisir au nom d\'un autre bénévole';
    if (choix.value) bloc.open = true;
  };
  choix.addEventListener('change', maj); // aussi quand un brouillon est repris
  return bloc;
}

/** « Annuler » d'un nouveau signalement ou lieu habituel (avec confirmation si saisi). */
const boutonAnnuler = () => el('button', { type: 'button', class: 'secondaire', text: 'Annuler',
  onclick: () => { if (abandonnerSaisie()) { retirerMarqueurTemp(); fermerPanneau(); } } });

/** « Retour » vers la fiche d'une personne (avec confirmation si saisi). */
const boutonRetour = (p) => el('button', { type: 'button', class: 'secondaire', text: 'Retour',
  onclick: () => {
    if (!abandonnerSaisie()) return;
    retirerMarqueurTemp();
    if (p.signalement) ficheAttente(p.signalement); else fichePoint(p);
  } });

/**
 * Après « Changer l'emplacement » : ce qui avait été saisi est remis dans le
 * formulaire (sauf l'adresse et l'arrondissement, qui suivent le nouvel endroit).
 */
function reprendreApresNouvelEmplacement(form, contexte, garder) {
  const b = lireBrouillon();
  const c = b?.contexte;
  if (!c?.nouvelEmplacement || c.type !== contexte.type || c.nature !== contexte.nature
    || (c.intention || 'besoin') !== (contexte.intention || 'besoin')) return;
  const { adresse, arrondissement, ...valeurs } = b.valeurs || {};
  remplirFormulaire(form, valeurs);
  garder();
}

/**
 * Ordre du questionnaire « main courante » : arrondissement, adresse et
 * description du lieu, puis sexe, âge, prénom, téléphone. Identique pour un
 * signalement et pour un lieu habituel.
 */
function groupeLieu(adresse, { lieuHabituel = false, changer = null } = {}) {
  return el('div', { class: 'bloc-emplacement' },
    champsLieu({ adresse: adresse || '', obligatoire: true }),
    el('label', { for: 'f-desc', text: lieuHabituel
      ? 'Description du lieu, horaires habituels, observations'
      : 'Description du lieu, observations, comment la trouver' }),
    el('textarea', { id: 'f-desc', name: 'description', maxlength: 500,
      placeholder: lieuHabituel
        ? 'Ex. sous le porche du n° 12 ; présent surtout le soir, après 21 h'
        : 'Ex. sous le porche du n° 12, côté gauche ; présent surtout le soir' }),
    el('button', { type: 'button', class: 'lien', text: 'Changer l\'emplacement sur la carte',
      onclick: () => { changer?.(); retirerMarqueurTemp(); choisirEmplacement(); } }));
}

const aideObligatoire = () => el('p', { class: 'aide', text: '* obligatoire : choisissez « Non précisé » si vous ne savez pas.' });

function groupePersonne() {
  return el('fieldset', { class: 'groupe-formulaire' },
    el('legend', { text: 'La personne' }),
    champPersonnes(),
    champSexe('', { obligatoire: true }),
    champAge('', { obligatoire: true }),
    el('label', { for: 'f-surnom', text: 'Prénom, surnom ou signe particulier' }),
    el('input', { id: 'f-surnom', name: 'surnom', type: 'text', maxlength: 60,
      placeholder: 'Ex. « Monsieur au chien », « tente bleue »' }),
    champTelephone());
}

/** Lieu habituel : la personne et le lieu, sans rencontre ni besoins. */
function formulaireLieuHabituel(pos, adresse = null) {
  const contexte = { type: 'nouveau', nature: 'spot', pos, adresse };
  const form = el('form', { 'data-saisie': 'lieu' },
    el('h2', { text: 'Ajouter un lieu habituel' }),
    aideFormulaire('Pour un endroit où une personne se trouve souvent, sans rencontre ce soir. Si vous l\'avez rencontrée, '
      + 'utilisez plutôt « Signaler un passage » (ou « Signaler un besoin » si elle a besoin de quelque chose).'),
    el('p', { class: 'aide', text: 'Une personne s\'y trouve souvent. Le point apparaîtra en pointillés ; '
      + 'il deviendra un point normal dès qu\'une équipe l\'aura rencontrée.' }),
    aideObligatoire(),
    groupeLieu(adresse, { lieuHabituel: true, changer: () => garder({ nouvelEmplacement: true }) }),
    rappelRgpd(),
    groupePersonne(),
    etat.equipier && champChef(),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: 'Ajouter le lieu' }),
      boutonAnnuler()),
  );
  const garder = brancherBrouillon(form, contexte);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = lireFormulaire(form);
    soumettre({
      type: 'nouveau_point',
      donnees: {
        nature: 'spot', lat: pos.lat, lng: pos.lng,
        surnom: v.surnom, description: v.description,
        ...questionnaireDepuis(v),
      },
    }, e.submitter || form.querySelector('[type=submit]'));
  });
  ouvrirPanneau(form, { onFermer: retirerMarqueurTemp });
  reprendreApresNouvelEmplacement(form, contexte, garder);
}

/** Champs du questionnaire « main courante » saisis dans un formulaire. */
function questionnaireDepuis(v) {
  return {
    adresse: (v.adresse || '').trim(),
    arrondissement: lireArrondissement(v),
    sexe: v.sexe || '',
    age: lireAge(v),
    telephone: (v.telephone || '').trim(),
    nombre: lireNombre(v),
  };
}

/** Champs du questionnaire modifiés par rapport à la fiche (rien si inchangés). */
function questionnaireModifie(v, p) {
  return Object.fromEntries(Object.entries(questionnaireDepuis(v)).filter(([k, val]) => val !== (p[k] ?? (k === 'nombre' ? 1 : ''))));
}



/**
 * Passage = ce qui s'est passé lors d'une rencontre (type, actions, note),
 * sur place ou saisi après coup (date et heure). On peut y cocher les besoins
 * réglés et, si besoin, en signaler un nouveau.
 */
/** Nombre de personnes connu (fiche, ou signalement pas encore validé). */
const nombreDe = (p) => p.nombre || p.signalement?.donnees?.nombre || 1;

/** Réponses déjà connues d'une personne (fiche, ou signalement pas encore validé). */
const valeursColonnes = (p) => p.colonnes || p.signalement?.donnees?.colonnes_personne || {};

/** Réponses aux questions ajoutées (Paramètres), sans les clés vides. */
function reponsesColonnes(form, options) {
  const { colonnes, colonnes_personne: personne } = lireColonnes(form, options);
  return { ...(Object.keys(colonnes).length && { colonnes }), ...(Object.keys(personne).length && { colonnes_personne: personne }) };
}

/** Questions ajoutées du formulaire Passage : seulement quand un nouveau besoin est coché (une ligne de la main courante). */
function questionsAvecBesoin(valeurs) {
  const champ = champsColonnes(valeurs);
  if (!champ) return null;
  const montrer = () => {
    const form = champ.closest('form');
    const avec = !!form?.querySelector('input[name=besoin_categorie]:checked');
    champ.hidden = !avec;
    champ.disabled = !avec; // cachées : pas de réponse obligatoire
  };
  queueMicrotask(() => { champ.closest('form')?.addEventListener('change', montrer); montrer(); });
  return champ;
}

function formulairePassage(p, { reactivation = false, regles = [], auNomDe = '' } = {}) {
  const ouverts = p.besoinsOuverts || [];
  const form = el('form', { 'data-saisie': 'passage' },
    el('h2', { text: `Passage : ${p.surnom || 'sans surnom'}` }),
    reactivation && el('p', { class: 'message info reactivation', text: `« ${p.surnom || 'Sans surnom'} » était partie (fiche archivée`
      + ` le ${jourLisible(p.modifie_le)}). Si vous l'avez vue (contact ou aperçue), sa fiche revient sur la carte, avec son`
      + ' historique, dès que ce passage est validé.' }),
    aideFormulaire('Ce qui s\'est passé lors de la rencontre : type de rencontre, ce qui a été donné, une note. Cochez les '
      + 'besoins réglés pendant ce passage ; un nouveau besoin peut être ajouté en bas. Saisie après coup : choisissez '
      + '« J\'étais en maraude, j\'enregistre a posteriori » et indiquez la date et l\'heure.'),
    champPersonnes(nombreDe(p)),
    champRencontre({ cadre: 'maintenant', type: 'visite', legendeNote: 'Note sur ce passage', verbe: 'j\'enregistre',
      seulementMaintenant: etat.equipier }),
    ouverts.length > 0 && el('fieldset', {},
      el('legend', { text: 'Besoins réglés lors de ce passage' }),
      ouverts.map((b) => el('label', { class: 'inline' },
        el('input', { type: 'checkbox', name: 'besoins_regles', value: b.id, checked: regles.includes(b.id) }),
        `${CATEGORIES_BESOIN[b.categorie] || b.categorie}${b.precisions ? ` — ${b.precisions}` : ''}`))),
    // posée d'emblée (pas de clic pour l'ouvrir)
    champBesoins('📋 Un nouveau besoin constaté ? (facultatif)', { precisions: PRECISIONS_OBLIGATOIRES }),
    questionsAvecBesoin(valeursColonnes(p)),
    champAuteur(),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: 'Enregistrer le passage' }),
      boutonRetour(p)),
  );
  // « Marquer comme réglé » : le bénévole désigné par l'administrateur est déjà choisi
  if (auNomDe && form.elements.au_nom_de) {
    form.elements.au_nom_de.value = auNomDe;
    form.elements.au_nom_de.dispatchEvent(new Event('change'));
  }
  brancherBrouillon(form, { type: 'passage', point: p.id, signalement: p.signalement?.id });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = lireFormulaire(form);
    const donnees = {
      ...lireRencontre(v),
      ...(v.passage_type !== 'absent' && { nombre: lireNombre(v) }),
      besoins_regles: [...form.querySelectorAll('input[name=besoins_regles]:checked')].map((c) => c.value),
      besoins_nouveaux: lireBesoins(form),
    };
    // un nouveau besoin fait une ligne de la main courante : ses questions vont avec
    if (donnees.besoins_nouveaux.length) Object.assign(donnees, reponsesColonnes(form, { effacer: true }));
    soumettre({ type: 'passage', ...cibleDe(p), donnees }, e.submitter || form.querySelector('[type=submit]'));
  });
  ouvrirPanneau(form);
}

/**
 * Signaler un besoin pour une personne déjà sur la carte (lieu habituel
 * compris) : les questions d'un signalement, sans le lieu ni la personne, déjà
 * connus. Avec une rencontre, la saisie est un passage accompagné de ses
 * besoins ; « hors maraude » (information d'un partenaire, d'un riverain) :
 * les besoins seuls, datés.
 */
function formulaireBesoin(p) {
  const form = el('form', { 'data-saisie': 'besoin' },
    el('h2', { text: `Signaler un besoin : ${p.surnom || 'sans surnom'}` }),
    aideFormulaire('Ce qu\'il faut faire pour cette personne (vêtements, soins, renseignements…), puis dans quel cadre : '
      + 'vous êtes en maraude ; vous étiez en maraude et vous signalez après ; ou vous signalez en dehors d\'une maraude '
      + '(vue en passant, ou situation qu\'on vous a rapportée). Danger immédiat : appelez le 15.'),
    el('p', { class: 'aide', text: p.signalement ? '* obligatoire. Le lieu et la personne sont déjà connus.'
      : '* obligatoire. Le lieu et la personne sont déjà connus : pour les changer, « Modifier » sur sa fiche.' }),
    el('fieldset', { class: 'groupe-formulaire' },
      el('legend', { text: 'Requête, suite à donner' }),
      champBesoins('Besoins constatés', { obligatoire: true, aucun: false }),
      el('p', { class: 'aide', text: 'Aucun besoin ? Enregistrez plutôt un passage.' })),
    champsColonnes(valeursColonnes(p)),
    champPersonnes(nombreDe(p)),
    champRencontre({ horsMaraude: true, seulementMaintenant: etat.equipier }),
    champAuteur(),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: 'Signaler' }),
      boutonRetour(p)),
  );
  brancherBrouillon(form, { type: 'besoin', point: p.id, signalement: p.signalement?.id });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const besoins = lireBesoins(form);
    if (!besoins.length) { toast('Cochez au moins un besoin.', 'erreur'); return; }
    const v = lireFormulaire(form);
    const rencontre = { ...lireRencontre(v), ...(v.passage_type !== 'absent' && { nombre: lireNombre(v) }), ...reponsesColonnes(form, { effacer: true }) };
    soumettre(rencontre.passage_type
      ? { type: 'passage', ...cibleDe(p), donnees: { ...rencontre, besoins_regles: [], besoins_nouveaux: besoins } }
      : { type: 'besoin', ...cibleDe(p), donnees: { ...rencontre, besoins_nouveaux: besoins } },
    e.submitter || form.querySelector('[type=submit]'));
  });
  ouvrirPanneau(form);
}

/**
 * « Marquer comme réglé » sur la fiche : réglé lors d'une rencontre, le passage est enregistré
 * avec lui (formulaire Passage, le besoin déjà coché). Seul l'administrateur peut aussi le
 * régler sans passage (partenaire, appel, information reçue…).
 */
function reglerBesoin(p, b) {
  if (etat.profil.role !== 'admin') { formulairePassage(p, { regles: [b.id] }); return; }
  // qui l'a réglé : l'administrateur, ou un chef de maraude qu'il désigne (« Réglé » de la main courante)
  const autres = autresComptes();
  const qui = autres.length > 0 && el('select', { id: 'f-regle-par', name: 'au_nom_de' },
    el('option', { value: '', text: `Moi (${etat.profil.nom_affiche || 'mon compte'})` }),
    autres.map((c) => el('option', { value: c.id, text: c.texte })));
  ouvrirPanneau(el('form', { class: 'panneau-reglement', onsubmit: (e) => e.preventDefault() },
    el('h2', { text: 'Marquer comme réglé' }),
    el('p', { class: 'besoin-a-regler', text: `${CATEGORIES_BESOIN[b.categorie] || b.categorie}${b.precisions ? ` — ${b.precisions}` : ''}` }),
    qui && el('div', { class: 'qui-a-regle' },
      el('label', { for: 'f-regle-par', text: 'Qui l\'a réglé ?' }), qui,
      el('p', { class: 'aide', text: 'Vous, ou le bénévole qui vous l\'a fait savoir : son nom figure dans la colonne « Réglé » '
        + 'de la main courante.' })),
    el('p', { class: 'question-reglement', text: 'Réglé lors d\'une rencontre ?' }),
    el('div', { class: 'boutons-reglement' },
      el('button', { type: 'button', text: '✅ Oui : enregistrer le passage',
        onclick: () => formulairePassage(p, { regles: [b.id], auNomDe: qui?.value || '' }) }),
      el('button', { type: 'button', class: 'secondaire', text: 'Non : réglé sans passage',
        onclick: (e) => soumettre({ type: 'besoin', point_id: p.id, donnees: { besoins_regles: [b.id] } }, e.currentTarget) }),
      el('button', { type: 'button', class: 'secondaire', text: '🕘 Oui, lors d\'un passage déjà noté…',
        onclick: async () => { (await chargerEdition())?.reglement({ ...b, point_id: p.id, statut: 'a_faire' }); } }),
      boutonRetour(p))));
}

/** Administrateur : les autres comptes actifs, par nom (saisie au nom d'un bénévole). */
const autresComptes = () => auteursPossibles(etat.comptes, { sauf: etat.profil.id });

/**
 * « Personne absente » (bouton rouge en bas de la fiche, et à côté de « Marquer comme réglé »
 * sur chaque besoin) : on est passé et la personne n'était pas là. Enregistre un passage
 * « absent » ; les besoins cochés (celui de la ligne d'où l'on vient, déjà coché) sont clos
 * (main courante : « Clos le … car personne absente », ligne rangée dans « Anciens
 * signalements », et dans le 2e onglet de la feuille Google, s'il ne reste rien à faire).
 * D'abord : êtes-vous en maraude ? Oui, ou non (a posteriori : date et heure) ; l'administrateur
 * peut aussi noter ce qu'un bénévole lui a fait remonter (ce bénévole devient l'auteur).
 */
function formulaireAbsence(p, { coches = [] } = {}) {
  const admin = etat.profil.role === 'admin';
  // besoins à faire, sans ceux dont le règlement (ou l'absence) attend déjà une validation
  const enAttente = new Set((p.signalement ? [] : attentePour(p.id))
    .flatMap((a) => [...(a.donnees?.besoins_regles || []), ...(a.donnees?.besoins_absents || [])]));
  const ouverts = (p.besoinsOuverts || []).filter((b) => !enAttente.has(b.id) || coches.includes(b.id));
  const autres = admin ? autresComptes() : [];
  const qui = autres.length > 0 && el('div', { class: 'au-nom-de' },
    el('label', { for: 'f-absence-qui', text: 'Quel bénévole vous l\'a fait remonter ? *' }),
    el('select', { id: 'f-absence-qui', name: 'au_nom_de' },
      el('option', { value: '', text: 'Choisir…' }),
      autres.map((c) => el('option', { value: c.id, text: c.texte }))),
    el('p', { class: 'aide', text: 'Il apparaîtra comme l\'auteur du passage.' }));
  const form = el('form', { 'data-saisie': 'absence' },
    el('h2', { text: `Personne absente : ${p.surnom || 'sans surnom'}` }),
    aideFormulaire('Vous êtes passé et la personne n\'était pas là. Un passage « Personne absente » est enregistré. '
      + 'Les besoins cochés sont clos (« Clos car personne absente » dans la main courante) ; les autres restent à faire. '
      + 'Si vous la revoyez et qu\'un besoin clos existe toujours, signalez-le de nouveau (« 📋 Besoin »).'),
    champAbsence({ remontee: admin, qui, seulementMaintenant: etat.equipier }),
    ouverts.length > 0 && el('fieldset', { class: 'besoins-absents' },
      el('legend', { text: 'Besoins pour lesquels vous étiez passé (ils seront clos)' }),
      ouverts.map((b) => el('label', { class: 'inline' },
        el('input', { type: 'checkbox', name: 'besoins_absents', value: b.id, checked: coches.includes(b.id) }),
        `${CATEGORIES_BESOIN[b.categorie] || b.categorie}${b.precisions ? ` — ${b.precisions}` : ''}`))),
    etat.equipier && champChef(),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: 'Enregistrer l\'absence' }),
      boutonRetour(p)),
  );
  brancherBrouillon(form, { type: 'absence', point: p.id, signalement: p.signalement?.id });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = lireFormulaire(form);
    // le bénévole choisi ne compte que pour « remonter son absence »
    if (v.cadre !== 'remontee' && form.elements.au_nom_de) form.elements.au_nom_de.value = '';
    const donnees = {
      ...lireAbsence(v), besoins_regles: [], besoins_nouveaux: [],
      besoins_absents: [...form.querySelectorAll('input[name=besoins_absents]:checked')].map((c) => c.value),
    };
    soumettre({ type: 'passage', ...cibleDe(p), donnees }, e.submitter || form.querySelector('[type=submit]'));
  });
  ouvrirPanneau(form);
}

function formulaireModification(p, valeurs = null, nouvellePos = null) {
  // après « Déplacer le point », on retrouve ce qui avait déjà été saisi
  const v0 = valeurs ? { ...valeurs, age: lireAge(valeurs) } : p;
  const nom = p.surnom || 'Sans surnom';
  const deplace = nouvellePos && { de: deplacementEnMots(p, nouvellePos), loin: distanceEntre(p, nouvellePos) > DEPLACEMENT_LOIN };
  const complet = !etat.equipier;
  const form = el('form', { 'data-saisie': 'modification' },
    el('h2', { text: `Proposer une modification : «\u00a0${nom}\u00a0»` }),
    rappelRgpd(),
    champsLieu(v0),
    complet && el('label', { for: 'm-desc', text: 'Description du lieu, observations' }),
    complet && el('textarea', { id: 'm-desc', name: 'description', maxlength: 500 }),
    champPersonnes(v0.nombre),
    champSexe(v0.sexe),
    champAge(v0.age),
    complet && el('label', { for: 'm-surnom', text: 'Prénom, surnom ou signe particulier' }),
    complet && el('input', { id: 'm-surnom', name: 'surnom', type: 'text', maxlength: 60, value: v0.surnom || '' }),
    complet && champTelephone(v0.telephone),
    complet && champsColonnes(p.colonnes || {}, { personne: true }),
    el('p', { class: 'aide', text: 'Les besoins se signalent et se règlent depuis la fiche (« 📋 Besoin », « Marquer comme réglé »).' }),
    el('p', { class: deplace?.loin ? 'message erreur' : 'aide', text: !deplace ? 'Emplacement inchangé.'
      : `Nouvel emplacement : déplacé de ${deplace.de}.${deplace.loin ? ' C\'est loin : vérifiez qu\'il s\'agit bien de la bonne personne.' : ''}` }),
    el('button', { type: 'button', class: 'secondaire', text: '📍 Déplacer le point', onclick: () => {
      const vals = lireFormulaire(form);
      demarrerPlacement(`Touchez le nouvel emplacement de « ${nom} ».`, (pos) => {
        // loin de l'emplacement actuel : on vérifie que c'est bien la bonne personne
        if (distanceEntre(p, pos) > DEPLACEMENT_LOIN && !confirm(`⚠ Déplacer « ${nom} » de ${deplacementEnMots(p, pos)} ?\n\n`
          + 'C\'est loin : vérifiez qu\'il s\'agit bien de la bonne personne.')) { formulaireModification(p, vals, nouvellePos); return; }
        formulaireModification(p, vals, pos);
      });
    } }),
    etat.equipier && champChef(),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', text: 'Envoyer' }),
      boutonRetour(p)),
  );
  if (complet) form.querySelector('#m-desc').value = v0.description || '';
  // après « Déplacer le point » : les réponses déjà changées
  if (valeurs) {
    form.querySelectorAll('.champ-colonne input, .champ-colonne select, .champ-colonne textarea').forEach((c) => {
      const v = valeurs[c.name];
      if (v === undefined) { if (c.type === 'checkbox' || c.type === 'radio') c.checked = false; return; }
      if (c.type === 'checkbox') c.checked = Array.isArray(v) ? v.includes(c.value) : v === true;
      else if (c.type === 'radio') c.checked = c.value === v;
      else c.value = v;
    });
  }
  brancherBrouillon(form, { type: 'modification', point: p.id, nouvellePos });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = lireFormulaire(form);
    const donnees = {};
    if (complet) for (const champ of ['surnom', 'description']) if ((v[champ] || '') !== (p[champ] || '')) donnees[champ] = v[champ];
    Object.assign(donnees, questionnaireModifie(v, p));
    if (!complet) delete donnees.telephone;
    // réponses aux questions sur la personne : seulement celles qui changent (vide = effacée)
    const { colonnes_personne: reponses } = lireColonnes(form, { effacer: true });
    const changees = Object.fromEntries(Object.entries(reponses)
      .filter(([id, val]) => JSON.stringify(val ?? null) !== JSON.stringify(p.colonnes?.[id] ?? null)));
    if (Object.keys(changees).length) donnees.colonnes_personne = changees;
    if (nouvellePos) Object.assign(donnees, nouvellePos);
    if (!Object.keys(donnees).length) { toast('Aucun changement.'); return; }
    soumettre({ type: 'modification', point_id: p.id, donnees }, e.submitter || form.querySelector('[type=submit]'));
  });
  ouvrirPanneau(form, { onFermer: retirerMarqueurTemp });
}

function formulaireArchivage(p) {
  const form = el('form', { 'data-saisie': 'depart' },
    el('h2', { text: 'Signaler un départ' }),
    el('p', { text: 'La personne n\'est plus à cet endroit (relogée, partie…). Le point sera retiré de la carte après validation.' }),
    (p.besoinsOuverts || []).length > 0 && el('p', { class: 'message info', text: p.besoinsOuverts.length > 1
      ? `À la validation, ses ${p.besoinsOuverts.length} besoins à faire seront fermés.` : 'À la validation, son besoin à faire sera fermé.' }),
    el('label', { for: 'a-motif', text: 'Précisions (facultatif)' }),
    el('textarea', { id: 'a-motif', name: 'motif', maxlength: 300 }),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', class: 'danger', text: 'Signaler le départ' }),
      boutonRetour(p)),
  );
  brancherBrouillon(form, { type: 'archivage', point: p.id });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    soumettre({ type: 'archivage', point_id: p.id, donnees: { motif: lireFormulaire(form).motif } },
      e.submitter || form.querySelector('[type=submit]'));
  });
  ouvrirPanneau(form);
}

// ---------------------------------------------------------------------
// Chercher une personne (surnom, adresse, description, arrondissement)
// ---------------------------------------------------------------------

function ajouterBoutonRecherche() {
  const Controle = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const div = el('div', { class: 'controle-filtres' },
        el('button', { type: 'button', class: 'bouton-filtres', id: 'btn-recherche', text: '🔍 Chercher', onclick: ouvrirRecherche }));
      L.DomEvent.disableClickPropagation(div);
      return div;
    },
  });
  new Controle().addTo(carte);
}

function ouvrirRecherche() {
  const champ = el('input', { id: 'f-recherche', type: 'search', autocomplete: 'off', enterkeyhint: 'search',
    placeholder: 'Surnom, adresse, signe particulier…', 'aria-label': 'Rechercher une personne' });
  const resultats = el('ul', { class: 'liste', id: 'resultats-recherche' });
  const locales = fileVisible().map((a) => ({ ...a, locale: true, propose_par: a.propose_par || etat.profil.id }));
  const tous = [
    ...etat.points.map((p) => ({ nom: p.surnom || 'Sans surnom', lat: p.lat, lng: p.lng, ouvrir: () => fichePoint(p), fiche: p,
      detail: [p.adresse || ARRONDISSEMENTS[p.arrondissement], etatPoint(p).libelle].filter(Boolean).join(' · ') })),
    ...[...etat.attente, ...locales].filter((a) => a.type === 'nouveau_point').map((a) => ({
      nom: a.donnees.surnom || 'Nouvelle personne', lat: a.donnees.lat, lng: a.donnees.lng, ouvrir: () => ficheAttente(a),
      fiche: a.donnees, detail: [a.donnees.adresse, 'En attente de validation'].filter(Boolean).join(' · ') })),
  ];
  const MAX = 20;
  const chercher = () => {
    const mots = motsRecherche(champ.value);
    vider(resultats);
    if (!mots.length || mots.join('').length < 2) { resultats.append(el('li', { class: 'vide', text: 'Tapez au moins 2 lettres.' })); return; }
    // surnom d'abord, puis adresse ou code postal (« 75011 »), puis description
    const tousTrouves = trierRecherche(tous, mots, (x) => x.fiche);
    const trouves = tousTrouves.slice(0, MAX);
    if (!trouves.length) resultats.append(el('li', { class: 'vide', text: 'Aucune personne trouvée.' }));
    if (tousTrouves.length > MAX) {
      resultats.append(el('li', { class: 'vide nombre-resultats', text: `${MAX} premiers sur ${tousTrouves.length} : précisez la recherche.` }));
    }
    for (const x of trouves) {
      resultats.append(el('li', {}, el('button', { type: 'button', class: 'lien-resultat resultat-recherche',
        onclick: () => { fermerPanneau(true); carte.setView([x.lat, x.lng], Math.max(carte.getZoom(), 17)); x.ouvrir(); } },
      el('strong', { text: x.nom }), x.detail && el('small', { text: x.detail }))));
    }
  };
  champ.addEventListener('input', chercher);
  ouvrirPanneau(el('div', {}, el('h2', { text: 'Chercher sur la carte' }),
    el('label', { for: 'f-recherche', text: 'Surnom, adresse, code postal ou description' }), champ, resultats));
  chercher();
  champ.focus();
}

// ---------------------------------------------------------------------
// « Autour de moi » : les personnes de la carte, des plus proches aux plus
// lointaines, avec la distance et une flèche de direction. On y coche les
// étapes de l'itinéraire du soir (ordre automatique, puis Google Maps).
// Tout est calculé sur le téléphone.
// ---------------------------------------------------------------------
const CLE_ITINERAIRE = 'maraudes_itineraire';
const PAR_PAGE_AUTOUR = 25;

/** Étapes choisies (identifiants), gardées pour la soirée en cours sur ce téléphone. */
function lireItineraire() {
  try {
    const x = JSON.parse(localStorage.getItem(CLE_ITINERAIRE) || 'null');
    if (x?.soiree === debutSoiree().toISOString()) return new Set(x.ids || []);
  } catch { /* illisible : on repart de zéro */ }
  return new Set();
}

function enregistrerItineraire(ids) {
  try {
    if (ids.size) localStorage.setItem(CLE_ITINERAIRE, JSON.stringify({ soiree: debutSoiree().toISOString(), ids: [...ids] }));
    else localStorage.removeItem(CLE_ITINERAIRE);
  } catch { /* navigation privée : non retenu */ }
}

/** Position du téléphone : celle du point bleu si elle est récente, sinon le GPS (sans déplacer la carte). */
async function positionPourListe() {
  return positionRecente(carte, 60000) || suivrePosition(carte, { centrer: false });
}

/** Flèche orientée comme sur la carte (nord en haut, ou carte tournée). */
function fleche(cap) {
  const angle = (cap + (carte.getBearing?.() || 0) + 360) % 360;
  const f = el('span', { class: 'fleche', 'aria-hidden': 'true', text: '↑' });
  f.style.transform = `rotate(${Math.round(angle)}deg)`;
  return f;
}

async function autourDeMoi(nombre = PAR_PAGE_AUTOUR) {
  const contenu = el('div', { class: 'autour' }, el('h2', { text: '👥 Autour de moi' }),
    el('p', { class: 'vide', text: 'Recherche de votre position…' }));
  ouvrirPanneau(contenu);
  let pos;
  try { pos = await positionPourListe(); } catch (err) {
    if (!contenu.isConnected) return;
    vider(contenu).append(el('h2', { text: '👥 Autour de moi' }),
      el('p', { class: 'message erreur', role: 'alert', text: err.message }),
      el('div', { class: 'rangee-boutons' }, el('button', { type: 'button', text: 'Réessayer', onclick: () => autourDeMoi(nombre) }),
        lireItineraire().size > 0 && el('button', { type: 'button', class: 'secondaire', text: '🚐 Itinéraire', onclick: () => ouvrirItineraire() })));
    return;
  }
  if (contenu.isConnected) dessinerAutour(contenu, pos, nombre);
}

function dessinerAutour(contenu, pos, nombre) {
  const choisis = lireItineraire();
  const liste = affichesSurLaCarte()
    .map((x) => ({ ...x, distance: distanceEntre(pos, x), cap: capVers(pos, x) }))
    .sort((a, b) => a.distance - b.distance);
  const compteur = el('span', { id: 'nb-etapes' });
  const voir = el('button', { type: 'button', id: 'btn-voir-itineraire', text: '🚐 Itinéraire', onclick: () => ouvrirItineraire() });
  const majCompteur = () => {
    compteur.textContent = choisis.size ? `${nb(choisis.size, 'étape')} cochée${choisis.size > 1 ? 's' : ''}` : 'Cochez des étapes';
    voir.disabled = !choisis.size;
  };
  const ligne = (x) => {
    const id = x.cible.id;
    const vu = x.cible.visiteCeSoir;
    const cardinal = pointCardinal(x.cap);
    return el('li', { class: 'ligne-autour' },
      el('label', { class: 'choix-etape', title: 'Ajouter à l\'itinéraire' },
        el('input', { type: 'checkbox', checked: choisis.has(id), 'aria-label': `Itinéraire : ${x.nom}`, onchange: (e) => {
          if (e.target.checked) choisis.add(id); else choisis.delete(id);
          enregistrerItineraire(choisis);
          majCompteur();
        } })),
      el('button', { type: 'button', class: 'lien-autour', 'aria-label': `${x.nom}, à ${texteDistance(x.distance)} vers le ${cardinal}`,
        onclick: () => { fermerPanneau(true); carte.setView([x.lat, x.lng], Math.max(carte.getZoom(), 17)); x.ouvrir(); } },
      el('span', { class: `point-carte point-${x.cle}${x.spot ? ' spot' : ''}`, 'aria-hidden': 'true' }),
      el('span', { class: 'nom-autour' }, el('strong', { text: x.nom }),
        el('small', { text: [x.libelle, vu ? '✓ passage ce soir' : x.cible.absenteCeSoir && '🚶 absente ce soir, à repasser']
          .filter(Boolean).join(' · ') })),
      el('span', { class: 'distance-autour' }, fleche(x.cap), el('span', { text: texteDistance(x.distance) }))));
  };
  const masques = etat.filtres && nombreFiltres(etat.filtres) ? resumeFiltres(etat.filtres) : '';
  const precision = pos.precision > 0 ? ` (position à ± ${Math.round(pos.precision)} m)` : '';
  vider(contenu).append(...[
    el('h2', { text: '👥 Autour de moi' }),
    el('p', { class: 'aide', text: `Des plus proches aux plus lointaines${precision}. `
      + 'La flèche montre la direction comme sur la carte. Cochez les étapes de votre itinéraire.' }),
    masques && el('p', { class: 'aide', text: `Filtres de la carte appliqués : ${masques}.` }),
    liste.length ? el('ul', { class: 'liste liste-autour' }, liste.slice(0, nombre).map(ligne))
      : el('p', { class: 'vide', text: 'Aucune personne sur la carte (ou les filtres les masquent toutes).' }),
    liste.length > nombre && el('button', { type: 'button', class: 'secondaire', id: 'btn-autour-plus',
      text: `Afficher les ${Math.min(PAR_PAGE_AUTOUR, liste.length - nombre)} suivantes`,
      onclick: () => dessinerAutour(contenu, pos, nombre + PAR_PAGE_AUTOUR) }),
    el('div', { class: 'barre-itineraire' }, compteur, voir,
      el('button', { type: 'button', class: 'secondaire', text: '↻', title: 'Actualiser (nouvelle position)',
        'aria-label': 'Actualiser avec ma nouvelle position', onclick: () => autourDeMoi(nombre) })),
  ].filter(Boolean));
  majCompteur();
}

/**
 * Itinéraire du soir : les étapes cochées, de la plus proche à la plus
 * lointaine (puis la plus proche de chaque étape), et les liens Google Maps.
 */
function ouvrirItineraire() {
  const ids = lireItineraire();
  const tous = affichesSurLaCarte({ filtres: false }).filter((x) => ids.has(x.cible.id));
  // une étape disparue (départ validé, signalement traité…) est oubliée
  if (tous.length !== ids.size) enregistrerItineraire(new Set(tous.map((x) => x.cible.id)));
  const pos = positionRecente(carte, 10 * 60000);
  const depart = pos || carte.getCenter();
  const etapes = ordonnerEtapes(depart, tous);
  const retirer = (retires) => {
    const reste = new Set([...lireItineraire()].filter((id) => !retires.includes(id)));
    enregistrerItineraire(reste);
    if (reste.size) ouvrirItineraire(); else autourDeMoi();
  };
  const vues = etapes.filter((x) => x.cible.visiteCeSoir).map((x) => x.cible.id);
  const liens = fonctionActive('google_maps') ? liensItineraire(etapes) : [];
  ouvrirPanneau(el('div', { class: 'itineraire' },
    el('h2', { text: `🚐 Itinéraire du soir (${nb(etapes.length, 'étape')})` }),
    !etapes.length ? el('p', { class: 'vide', text: 'Aucune étape : cochez des personnes dans « Autour de moi ».' }) : [
      el('p', { class: 'aide', text: `Ordre automatique : ${pos ? 'la plus proche de votre position' : 'la plus proche du centre de la carte'}, `
        + 'puis la plus proche de chaque étape.' }),
      el('ol', { class: 'liste etapes-itineraire' }, etapes.map((x) => el('li', { class: 'etape-itineraire' },
        el('button', { type: 'button', class: 'lien-autour', onclick: () => { fermerPanneau(true); carte.setView([x.lat, x.lng], Math.max(carte.getZoom(), 17)); x.ouvrir(); } },
          el('span', { class: `point-carte point-${x.cle}${x.spot ? ' spot' : ''}`, 'aria-hidden': 'true' }),
          el('span', { class: 'nom-autour' }, el('strong', { text: x.nom }),
            el('small', { text: [`à ${texteDistance(x.depuisPrecedente)}`, x.cible.visiteCeSoir && '✓ passage ce soir'].filter(Boolean).join(' · ') }))),
        el('button', { type: 'button', class: 'secondaire petit', text: '✕', title: 'Retirer de l\'itinéraire',
          'aria-label': `Retirer ${x.nom} de l'itinéraire`, onclick: () => retirer([x.cible.id]) })))),
      el('div', { class: 'pile-boutons liens-itineraire' }, liens.map((l) => el('a', {
        class: 'bouton', href: l.url, target: '_blank', rel: 'noopener noreferrer',
        text: liens.length > 1 ? `📍 Google Maps : étapes ${l.de} à ${l.a}` : '📍 Ouvrir dans Google Maps' }))),
      liens.length > 1 && el('p', { class: 'aide', text: 'Google Maps n\'accepte qu\'un nombre limité d\'étapes : ouvrez le lien suivant '
        + 'une fois les premières étapes faites.' }),
      liens.length > 0 && el('p', { class: 'aide', text: 'Seules les coordonnées des étapes partent vers Google, jamais les surnoms.' }),
    ],
    el('div', { class: 'rangee-boutons' },
      vues.length > 0 && el('button', { type: 'button', class: 'secondaire', text: `Retirer celles déjà passées ce soir (${vues.length})`,
        onclick: () => retirer(vues) }),
      etapes.length > 0 && el('button', { type: 'button', class: 'secondaire', text: 'Vider l\'itinéraire',
        onclick: () => { if (confirm('Retirer toutes les étapes de l\'itinéraire ?')) retirer(etapes.map((x) => x.cible.id)); } }),
      el('button', { type: 'button', class: 'secondaire', text: '← Autour de moi', onclick: () => autourDeMoi() }))));
}

// ---------------------------------------------------------------------
// Lien vers une fiche, à partager dans le groupe de l'équipe : il ne contient
// aucune donnée (seulement un identifiant) et ne s'ouvre qu'une fois connecté.
// ---------------------------------------------------------------------
async function partagerFiche(p, bouton) {
  const url = new URL(`carte.html#point=${p.id}`, location.href).href;
  if (navigator.share) {
    try {
      await navigator.share({ title: CONFIG.nomAssociation, text: 'Fiche sur la carte des maraudes (connexion nécessaire)', url });
      return;
    } catch (err) { if (err.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Lien copié. Il ne s\'ouvre qu\'avec un compte de l\'association.', 'ok');
  } catch {
    // copie impossible : le lien s'affiche, prêt à être copié à la main
    const champ = el('input', { type: 'text', readonly: true, class: 'lien-fiche', value: url, 'aria-label': 'Lien vers cette fiche' });
    bouton.closest('.rangee-boutons').after(champ);
    champ.select();
  }
}

/** carte.html#point=… : ouvre la fiche. Renvoie vrai si l'adresse contenait un lien. */
function ouvrirDepuisLien() {
  const m = location.hash.match(/^#point=([0-9a-f-]{36})$/);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const p = etat.points.find((x) => x.id === m[1]);
  if (!p) { toast('Cette fiche n\'est plus sur la carte (personne partie, ou fiche supprimée).', 'erreur'); return true; }
  carte.setView([p.lat, p.lng], Math.max(carte.getZoom(), 17));
  fichePoint(p);
  return true;
}

// ---------------------------------------------------------------------
// Aide intégrée (menu ☰ → Aide) et visite guidée (première ouverture)
// ---------------------------------------------------------------------
const AIDE = [
  ['Les points de la carte', 'Chaque point est une personne. Rouge avec « ! » : un besoin est à faire (même pas encore '
    + 'validé) ; petites pastilles autour du point : croix bleue en haut à droite = soins, t-shirt violet en haut à gauche = '
    + 'vêtements, « i » vert en bas à droite = renseignements. Sinon, la couleur dit quand la personne a été vue : '
    + 'vert avec « ✓ » récemment, puis orange, puis gris (délais dans la légende, réglés par l\'association). '
    + 'Touchez un point : une bulle montre le dernier passage, le dernier signalement et les besoins ; « Ouvrir la fiche » '
    + 'pour tout voir. Deux touchers rapides : la carte se rapproche. '
    + 'Vue de loin, une bulle « 12 » regroupe 12 personnes proches (rouge si l\'une a un besoin) : touchez-la pour rapprocher. '
    + 'Pointillés : lieu habituel (pas encore rencontré) ou signalement en attente de validation. Point bleu : votre position.'],
  ['« ＋ Ajouter » : trois choix', '« 📋 Signaler un besoin ou une situation à suivre » : une personne a besoin de quelque '
    + 'chose ou sa situation est à suivre (besoins obligatoires). « ✅ Signaler un passage » : vous avez rencontré ou aperçu en '
    + 'maraude une personne pas encore sur la carte (la rencontre, ce qui a été donné ; un besoin si besoin). « 📌 Ajouter un '
    + 'lieu habituel » : une personne s\'y trouve souvent, sans rencontre. Personne déjà sur la carte : sa fiche, « ✅ Passage » '
    + 'ou « 📋 Besoin ».'],
  ['Signaler un besoin', '« ＋ Ajouter » → « Signaler un besoin ou une situation à suivre », puis indiquez l\'endroit : votre '
    + 'position, la carte, une adresse ou un lien Google Maps. Vérifiez l\'emplacement, remplissez la fiche (les champs * sont '
    + 'obligatoires ; « Non précisé » si vous ne savez pas), puis envoyez. « Dans quel cadre ? » : « Je suis en maraude » ; « J\'étais '
    + 'en maraude, je signale a posteriori » (vous indiquez quand) ; ou « Je signale en dehors d\'une maraude » : '
    + 'on vous demande alors si vous avez vu la personne vous-même (en passant dans la rue) ou si on vous a parlé de sa '
    + 'situation (riverain, partenaire…). En dehors d\'une maraude, aucun passage n\'est enregistré, mais les besoins sont '
    + 'bien transmis.'],
  ['Passage ou besoin ?', 'Un passage, c\'est ce qui s\'est passé (visite, aperçue, absente, ce qui a été donné). '
    + 'Un besoin, c\'est ce qu\'il faut faire (vêtements, soins, renseignements…). Sur la fiche : « ✅ Passage » '
    + '(rien à faire de plus) ou « 📋 Besoin » (les questions d\'un signalement, sans la personne, déjà connue) ; '
    + 'un besoin fait se marque « Marquer comme réglé » : le passage s\'ouvre, le besoin déjà coché, et s\'enregistre avec ; '
    + 'tant qu\'il ne l\'est pas, il porte l\'étiquette « À faire ».'],
  ['Personne pas encore validée', 'Point bleu en pointillés : une personne signalée, pas encore validée par l\'administrateur. '
    + 'Vous la rencontrez ? Touchez le point, puis « ✅ Passage » ou « 📋 Besoin » : votre saisie lui sera '
    + 'rattachée dès la validation.'],
  ['Passage express', 'Sur la fiche, sous « ⚡ Passage express » : un toucher envoie un passage préréglé par l\'administrateur '
    + '(ex. « Repas + boisson chaude »), daté de maintenant. Pour une note, un besoin réglé ou une rencontre plus tôt : '
    + '« ✅ Passage ». Une erreur se corrige dans « Mes propositions ».'],
  ['Autour de moi et itinéraire', 'Le bouton 👥 « Autour », en bas : les personnes de la carte, des plus proches aux plus lointaines, '
    + 'avec la distance et une flèche vers elles (les filtres de la carte s\'appliquent). Cochez celles à voir ce soir, puis '
    + '« 🚐 Itinéraire » : l\'ordre de passage est proposé et « Google Maps » ouvre le trajet en voiture. Seules les positions '
    + 'partent vers Google, jamais les surnoms. L\'itinéraire reste sur ce téléphone jusqu\'au lendemain midi.'],
  ['Consignes du soir', 'Les messages de l\'administrateur (« Plan grand froid », « Il reste 3 duvets »…) s\'affichent en '
    + 'haut de la carte jusqu\'à « J\'ai lu », puis restent dans ☰ → « Consignes du soir ».'],
  ['Lieu habituel', 'Un endroit où une personne se trouve souvent, sans rencontre ce soir : « ＋ Ajouter » → « Ajouter un lieu '
    + 'habituel ». Il devient une personne suivie dès qu\'une équipe y enregistre un passage où elle est vue.'],
  ['Sans réseau', 'Continuez normalement : un bandeau rouge « Hors ligne » s\'affiche, vos saisies restent sur le téléphone '
    + '(pastille jaune) et partent toutes seules au retour du réseau. Ne vous déconnectez pas tant que la pastille est affichée. '
    + 'Une saisie refusée reste dans « Mes propositions » (pastille rouge).'],
  ['Corriger ou annuler', '☰ → « Mes propositions » : tant qu\'une saisie n\'est pas validée, « Corriger » ou « Annuler ». '
    + 'Pour une personne déjà sur la carte : sa fiche → « Modifier » ou « Signaler un départ ».'],
  ['Confidentialité', 'Pas de nom de famille, pas de photo : un surnom et des repères suffisent. Le téléphone seulement si la '
    + 'personne le donne. Danger immédiat : appelez le 15.'],
];

// ---------------------------------------------------------------------
// Mon prénom et nom (savoir qui signale ; seuls coordinateurs et admins les voient)
// ---------------------------------------------------------------------
function demanderMonNom() {
  const p = etat.profil;
  if (!('prenom' in p) || (p.prenom && p.nom) || !navigator.onLine) return false;
  ouvrirMonNom(true);
  return true;
}

function ouvrirMonNom(manquant = false) {
  const p = etat.profil;
  const champ = (id, nom, auto) => el('input', { id, name: nom, type: 'text', maxlength: 30, autocomplete: auto,
    required: true, value: p[nom] || '' });
  const prenom = champ('f-prenom', 'prenom', 'given-name');
  const nom = champ('f-nom', 'nom', 'family-name');
  const bouton = el('button', { type: 'submit', text: 'Enregistrer' });
  const form = el('form', { id: 'form-mon-nom' },
    el('h2', { text: '✎ Mon prénom et nom' }),
    manquant && el('p', { text: 'Merci d\'indiquer votre prénom et votre nom.' }),
    el('p', { class: 'aide', text: 'Pour savoir qui fait chaque signalement. Seuls les coordinateurs et administrateurs les voient.' }),
    el('label', { for: 'f-prenom', text: 'Prénom' }), prenom,
    el('label', { for: 'f-nom', text: 'Nom' }), nom,
    el('div', { class: 'rangee-boutons' }, bouton,
      el('button', { type: 'button', class: 'secondaire', text: manquant ? 'Plus tard' : 'Annuler', onclick: () => fermerPanneau() })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = { prenom: prenom.value.trim(), nom: nom.value.trim() };
    if (!v.prenom || !v.nom) { toast('Indiquez votre prénom et votre nom.', 'erreur'); return; }
    bouton.disabled = true;
    const { error } = await sb.rpc('modifier_mon_nom', { p_prenom: v.prenom, p_nom: v.nom });
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    Object.assign(p, v, { nom_affiche: `${v.prenom} ${v.nom}` });
    $('menu-nom').textContent = p.nom_affiche;
    fermerPanneau(true);
    toast('Prénom et nom enregistrés.', 'ok');
  });
  ouvrirPanneau(form);
}

function ouvrirAide() {
  if (etat.equipier) { ouvrirAccueilEquipier(); return; }
  ouvrirPanneau(el('div', {}, el('h2', { text: '❓ Aide' }),
    AIDE.map(([titre, texte]) => el('details', { class: 'section-aide' }, el('summary', { text: titre }), el('p', { text: texte }))),
    el('h3', { text: 'Guides à télécharger' }),
    el('div', { class: 'liens-guides' }, guidesPour(etat.profil.role).map((g) => lienGuide(g, 'bouton secondaire'))),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', class: 'secondaire', id: 'btn-revoir-visite', text: 'Revoir la visite guidée',
        onclick: () => proposerVisite(true) }))));
}

/** Petite aide repliée en haut d'un formulaire. */
const aideFormulaire = (texte) => el('details', { class: 'section-aide aide-formulaire' },
  el('summary', { text: '❓ Aide' }), el('p', { text: texte }));

const CLE_VISITE = 'maraudes_visite_vue';
const VISITE = [
  ['Bienvenue', 'Cette carte montre les personnes rencontrées par les maraudes. Rouge « ! » : un besoin est à faire. '
    + 'Sinon, la couleur dit quand la personne a été vue : vert « ✓ » récemment, puis orange, puis gris.'],
  ['Ajouter', 'Le bouton « ＋ Ajouter », en bas : « Signaler un besoin ou une situation à suivre », « Signaler un passage » '
    + '(une personne rencontrée, pas encore sur la carte) ou « Ajouter un lieu habituel ». L\'endroit s\'indique par votre '
    + 'position, la carte, une adresse ou un lien Google Maps.'],
  ['La fiche d\'une personne', 'Touchez un point : « ✅ Passage » (ce qui a été fait ce soir) ou « 📋 Besoin » '
    + '(ce qu\'il faut faire). Un administrateur vérifie chaque saisie avant qu\'elle n\'apparaisse sur la carte.'],
  ['Autour de moi', 'Le bouton 👥 « Autour », en bas : les personnes les plus proches, avec la distance et la direction. Cochez-les '
    + 'pour préparer l\'itinéraire du soir et l\'ouvrir dans Google Maps.'],
  ['Sans réseau', 'Continuez normalement : vos saisies restent sur le téléphone et partent toutes seules au retour du '
    + 'réseau. Ne vous déconnectez pas tant que la pastille jaune « à envoyer » est affichée.'],
  ['Confidentialité', 'Pas de nom de famille, pas de photo : un surnom et des repères suffisent. Le menu ☰ contient l\'aide, '
    + 'le mode nuit, la taille du texte et vos propositions.'],
];

function proposerVisite(revoir = false) {
  try {
    if (!revoir && localStorage.getItem(CLE_VISITE)) return;
    localStorage.setItem(CLE_VISITE, '1');
  } catch { if (!revoir) return; }
  // « Autour de moi » désactivé par l'association (« Paramètres ») : étape sautée
  const etapes = VISITE.filter(([titre]) => titre !== 'Autour de moi' || fonctionActive('autour'));
  const etape = (i) => {
    const [titre, texte] = etapes[i];
    const derniere = i === etapes.length - 1;
    ouvrirPanneau(el('div', { class: 'visite' },
      el('p', { class: 'doux', text: `Visite guidée · ${i + 1} / ${etapes.length}` }),
      el('h2', { text: titre }),
      el('p', { class: 'texte-visite', text: texte }),
      el('div', { class: 'rangee-boutons' },
        el('button', { type: 'button', id: 'btn-visite-suivant', text: derniere ? 'C\'est parti' : 'Suivant →',
          onclick: () => (derniere ? fermerPanneau() : etape(i + 1)) }),
        !derniere && el('button', { type: 'button', class: 'secondaire', text: 'Passer', onclick: () => fermerPanneau() }))));
  };
  etape(0);
}

// ---------------------------------------------------------------------
// Brouillon retrouvé au démarrage (application fermée en pleine saisie)
// ---------------------------------------------------------------------
const SAISIES_BROUILLON = {
  passage: 'un passage', besoin: 'un besoin', modification: 'une modification', archivage: 'un départ',
  absence: 'une absence',
};

function proposerBrouillon() {
  const b = lireBrouillon();
  if (!b) return false;
  const c = b.contexte || {};
  const signalement = c.signalement && signalementEnAttente(c.signalement);
  const p = (c.point && etat.points.find((x) => x.id === c.point)) || (signalement && pointDepuisSignalement(signalement));
  const quoi = c.type === 'nouveau' ? (c.nature === 'spot' ? 'un lieu habituel' : 'un signalement')
    : SAISIES_BROUILLON[c.type] || 'une saisie';
  const possible = c.type === 'nouveau' ? !!c.pos : !!p;
  ouvrirPanneau(el('div', {},
    el('h2', { text: 'Saisie non terminée' }),
    el('p', { text: `Vous aviez commencé ${quoi}${p ? ` pour « ${p.surnom || 'sans surnom'} »` : ''}, `
      + `${dateRelative(b.quand)}, sans l'envoyer.` }),
    !possible && el('p', { class: 'aide', text: 'La personne n\'est plus sur la carte : ce brouillon ne peut pas être repris.' }),
    el('div', { class: 'rangee-boutons' },
      possible && el('button', { type: 'button', text: 'Reprendre la saisie', onclick: () => reprendreBrouillon(b, p) }),
      el('button', { type: 'button', class: 'danger', text: 'Supprimer le brouillon', onclick: () => {
        if (!confirm('Supprimer définitivement ce brouillon ?')) return;
        effacerBrouillon();
        fermerPanneau();
      } }))));
  return true;
}

function reprendreBrouillon(b, p) {
  const c = b.contexte;
  if (c.type === 'nouveau') {
    choisirIntention(c.nature === 'spot' ? 'spot' : c.intention || 'besoin');
    const pos = poserMarqueurTemp(c.pos);
    ouvrirFormulaireNouveau(pos, c.adresse, c.surPlace);
  } else if (c.type === 'passage') formulairePassage(p);
  else if (c.type === 'besoin') formulaireBesoin(p);
  else if (c.type === 'absence') formulaireAbsence(p);
  else if (c.type === 'modification') formulaireModification(p, null, c.nouvellePos || null);
  else if (c.type === 'archivage') formulaireArchivage(p);
  const form = document.querySelector('#panneau form');
  if (form) remplirFormulaire(form, b.valeurs);
}

// ---------------------------------------------------------------------
// Consignes du soir (écrites par l'administrateur) : bandeau tant qu'elles
// ne sont pas lues sur ce téléphone, puis menu « Consignes du soir ».
// ---------------------------------------------------------------------
const CLE_CONSIGNES_LUES = 'maraudes_consignes_lues';

const consignesActives = () => {
  const maintenant = new Date().toISOString();
  return etat.consignes.filter((c) => !c.fin_le || c.fin_le > maintenant);
};

function consignesLues() {
  try { return new Set(JSON.parse(localStorage.getItem(CLE_CONSIGNES_LUES) || '[]')); } catch { return new Set(); }
}

function marquerConsignesLues() {
  // seules les consignes encore en cours sont retenues : la liste reste courte
  try { localStorage.setItem(CLE_CONSIGNES_LUES, JSON.stringify(consignesActives().map((c) => c.id))); } catch { /* non retenu */ }
  majConsignes();
}

function majConsignes() {
  const actives = consignesActives();
  const lues = consignesLues();
  const nouvelles = actives.filter((c) => !lues.has(c.id));
  $('menu-consignes').hidden = !actives.length;
  $('menu-consignes').textContent = `📣 Consignes du soir (${actives.length})`;
  const bandeau = $('bandeau-consignes');
  bandeau.hidden = !nouvelles.length || !!etat.placement || !$('bandeau-placement').hidden;
  majBandeauZones(); // un seul bandeau à la fois : les consignes d'abord
  if (bandeau.hidden) return;
  vider(bandeau).append(
    el('strong', { text: nouvelles.length > 1 ? `📣 ${nouvelles.length} consignes du soir` : '📣 Consigne du soir' }),
    ...nouvelles.slice(0, 3).map((c) => el('p', { class: 'texte-libre', text: c.texte })),
    nouvelles.length > 3 ? el('p', { text: `… et ${nouvelles.length - 3} autres.` }) : '',
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', class: 'secondaire', id: 'btn-consignes-lues', text: '✓ J\'ai lu', onclick: marquerConsignesLues }),
      nouvelles.length > 3 ? el('button', { type: 'button', class: 'secondaire', text: 'Tout voir', onclick: ouvrirConsignes }) : ''),
  );
}

// ---------------------------------------------------------------------
// Maraudes de ce soir (« Arrondissements mis en évidence », réglés dans
// Paramètres) : zone de chaque maraude entourée sur la carte ; à l'ouverture de
// l'application, un bandeau donne pour chacune les besoins à faire dans sa zone
// et les personnes à voir (les urgents d'abord). Tout est calculé sur le téléphone.
// ---------------------------------------------------------------------
const DUREE_BANDEAU_ZONES = 30e3; // le bandeau se retire seul s'il n'est pas touché
const bandeauZones = { vu: null, minuterie: null }; // vu : soirée dont le bandeau a été fermé (jusqu'à la prochaine ouverture)
let signatureZones = '';

/** Personnes (et signalements pas encore validés) de la zone qui ont un besoin à faire : urgents d'abord. */
function aVoirDans(m, contours) {
  const locales = fileVisible().map((a) => ({ ...a, locale: true, propose_par: a.propose_par || etat.profil.id }));
  return [
    ...etat.points.map((p) => ({ lieu: p, lat: p.lat, lng: p.lng, besoins: besoinsAFaire(p),
      nom: p.surnom || (p.nature === 'spot' ? 'Lieu habituel' : 'Sans surnom'), ouvrir: () => fichePoint(pointActuel(p.id, p)) })),
    ...[...etat.attente, ...locales].filter((a) => a.type === 'nouveau_point').map((a) => ({
      lieu: { ...a.donnees, arrondissement: a.donnees?.arrondissement === 'np' ? '' : a.donnees?.arrondissement },
      lat: a.donnees?.lat, lng: a.donnees?.lng, besoins: a.donnees?.besoins_nouveaux || [], attente: true,
      nom: a.donnees?.surnom || (a.donnees?.nature === 'spot' ? 'Nouveau lieu habituel' : 'Nouvelle personne'),
      ouvrir: () => ficheAttente(a) })),
  ].filter((x) => x.besoins.length && dansLaZone(x.lieu, m.codes, contours))
    .map((x) => ({ ...x, urgent: x.besoins.some((b) => b.urgent) }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.nom.localeCompare(b.nom, 'fr'));
}

/** Zones de ce soir : dessinées si elles ont changé (heure, paramètres) ; personnes à voir recalculées. */
async function majZones() {
  if (!carte) return;
  const soiree = soireeEnEvidence();
  const maraudes = soiree ? maraudesDu(soiree) : [];
  const signature = JSON.stringify(maraudes.map((m) => [m.id, m.codes, m.couleur]));
  if (signature !== signatureZones) { signatureZones = signature; dessinerZones(carte, maraudes); }
  let contours = null;
  if (maraudes.length) { try { contours = await chargerContours(); } catch { /* sans contours : l'arrondissement des fiches suffit */ } }
  etat.maraudes = maraudes.map((m) => ({ ...m, aVoir: aVoirDans(m, contours) }));
  etat.soireeZones = soiree ? dateLocale(soiree) : null;
  $('menu-maraudes').hidden = !etat.maraudes.length;
  majBandeauZones();
}

const titreMaraudes = () => (etat.maraudes.length > 1 ? '🚐 Maraudes de ce soir' : '🚐 Maraude de ce soir');
const zonesEnMots = (m) => m.codes.map(libelleZone).join(', ');

/** « 3 besoins à faire : Mme Rose (urgent), Homme au duvet… » */
function resumeAVoir(m, max = 5) {
  if (!m.aVoir.length) return [el('span', { text: 'Aucun signalement à traiter dans la zone.' })];
  const n = m.aVoir.reduce((s, x) => s + x.besoins.length, 0);
  const noms = m.aVoir.slice(0, max).flatMap((x, i) => [i ? ', ' : '',
    x.urgent ? el('strong', { text: x.nom }) : x.nom, x.urgent ? ' (urgent)' : '']);
  const reste = m.aVoir.length - max;
  return [`${nb(n, 'besoin')} à faire : `, ...noms, reste > 0 ? ` et ${nb(reste, 'autre')}` : ''];
}

function fermerBandeauZones() {
  clearTimeout(bandeauZones.minuterie);
  bandeauZones.vu = etat.soireeZones;
  $('bandeau-zones').hidden = true;
}

function majBandeauZones() {
  if (etat.equipier) { majBandeauEquipier(); return; }
  const bandeau = $('bandeau-zones');
  const aMontrer = etat.maraudes.length && etat.soireeZones && bandeauZones.vu !== etat.soireeZones;
  const libre = $('bandeau-consignes').hidden && !etat.placement && $('bandeau-placement').hidden;
  if (!aMontrer || !libre) { bandeau.hidden = true; return; }
  vider(bandeau).append(
    el('strong', { text: titreMaraudes() }),
    ...etat.maraudes.map((m) => el('div', { class: 'zone-ligne' }, puceMaraude(m),
      el('div', {}, el('strong', { text: m.nom }), ` · ${zonesEnMots(m)} · ${creneauEnMots(m)}`,
        el('small', { class: 'a-voir' }, ...resumeAVoir(m))))),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', class: 'secondaire', text: 'Voir la liste', onclick: () => { fermerBandeauZones(); ouvrirMaraudes(); } }),
      el('button', { type: 'button', id: 'btn-zones-ok', text: 'OK', onclick: fermerBandeauZones })),
  );
  if (bandeau.hidden) {
    bandeau.hidden = false;
    clearTimeout(bandeauZones.minuterie);
    bandeauZones.minuterie = setTimeout(fermerBandeauZones, DUREE_BANDEAU_ZONES);
  }
}

/** Liste complète : pour chaque maraude, les personnes à voir et leurs besoins. */
function ouvrirMaraudes() {
  if (!etat.maraudes.length) { toast('Pas de maraude entourée sur la carte en ce moment.'); return; }
  ouvrirPanneau(el('div', {},
    el('h2', { text: titreMaraudes() }),
    el('p', { class: 'aide', text: 'Zones entourées sur la carte. Personnes qui ont un besoin à faire, les urgents d\'abord.' }),
    ...etat.maraudes.map((m) => el('section', { class: 'maraude-du-soir' },
      el('h3', {}, puceMaraude(m), m.nom),
      el('p', { class: 'doux', text: `${zonesEnMots(m)} · ${creneauEnMots(m)} · ${nb(m.aVoir.reduce((s, x) => s + x.besoins.length, 0), 'besoin')} à faire` }),
      m.aVoir.length ? el('ul', { class: 'liste' }, m.aVoir.map((x) => el('li', {},
        el('button', { type: 'button', class: 'lien-resultat',
          onclick: () => { fermerPanneau(true); carte.setView([x.lat, x.lng], Math.max(carte.getZoom(), 17)); x.ouvrir(); } },
        el('strong', { text: x.nom }), x.attente && el('small', { text: 'En attente de validation' }),
        el('small', { text: x.besoins.map(libelleBesoin).join(' · ') })))))
        : el('p', { class: 'vide', text: 'Aucun signalement à traiter dans cette zone.' }),
    ))));
}

// ---------------------------------------------------------------------
// « À apporter ce soir » : besoins dont l'administrateur a confié le suivi au
// bénévole connecté (responsable). Lecture seule ; « Ouvrir la fiche ».
// ---------------------------------------------------------------------
const aApporter = () => etat.points.flatMap((p) => (p.besoinsOuverts || [])
  .filter((b) => b.responsable && b.responsable === etat.profil?.id).map((b) => ({ b, p })));

function majAApporter() {
  const n = aApporter().length;
  $('menu-a-apporter').hidden = !n;
  $('menu-a-apporter').textContent = `🎒 À apporter ce soir (${n})`;
}

function ouvrirAApporter() {
  const liste = aApporter().sort((x, y) => String(x.b.echeance || '9999').localeCompare(String(y.b.echeance || '9999'))
    || Number(y.b.urgent) - Number(x.b.urgent));
  ouvrirPanneau(el('div', {},
    el('h2', { text: '🎒 À apporter ce soir' }),
    el('p', { class: 'aide', text: 'Besoins que l\'administrateur vous a confiés. Une fois apporté : « Marquer comme réglé » sur la fiche.' }),
    liste.length ? el('ul', { class: 'liste liste-a-apporter' }, liste.map(({ b, p }) => el('li', {},
      el('div', {}, el('strong', { text: p.surnom || 'Sans surnom' }),
        p.arrondissement && el('small', { class: 'doux', text: ` · ${ARRONDISSEMENTS[p.arrondissement] || p.arrondissement}` })),
      el('ul', { class: 'liste' }, ligneBesoin(b, { aFaire: true, enCours: '▶ Pris en charge' })),
      b.echeance && el('small', { text: `Échéance : ${jourLisible(b.echeance, { long: true })}` }),
      el('div', { class: 'rangee-boutons' }, el('button', { type: 'button', class: 'secondaire', text: 'Ouvrir la fiche',
        onclick: () => { carte.setView([p.lat, p.lng], Math.max(carte.getZoom(), 17)); fichePoint(p); } })))))
      : el('p', { class: 'vide', text: 'Rien à apporter pour le moment.' })));
}

function ouvrirConsignes() {
  const actives = consignesActives();
  ouvrirPanneau(el('div', {},
    el('h2', { text: '📣 Consignes du soir' }),
    el('p', { class: 'aide', text: 'Messages de l\'administrateur pour toutes les équipes.' }),
    actives.length ? el('ul', { class: 'liste' }, actives.map((c) => el('li', {},
      el('p', { class: 'texte-libre', text: c.texte }),
      el('small', { text: [`Écrite ${dateRelative(c.cree_le)}`, c.fin_le && `jusqu'au ${dateComplete(c.fin_le)}`]
        .filter(Boolean).join(' · ') }))))
      : el('p', { class: 'vide', text: 'Aucune consigne en cours.' })));
  marquerConsignesLues();
}

// ---------------------------------------------------------------------
// Passage express : un toucher = un passage préréglé par l'administrateur
// (ex. « Visite : repas + boisson »), envoyé comme un passage normal.
// ---------------------------------------------------------------------
const ICONES_PASSAGE = { visite: '🤝', apercu: '👀', absent: '🚶' };

function blocExpress(p) {
  if (!etat.kits.length || !fonctionActive('passage_express')) return null;
  return el('div', { class: 'bloc express' },
    el('h3', { text: '⚡ Passage express (un toucher)' }),
    el('div', { class: 'boutons-express' }, etat.kits.map((k) => el('button', {
      type: 'button', class: 'secondaire',
      title: [TYPES_PASSAGE[k.type], ...k.dons.map((d) => DONS[d] || d)].filter(Boolean).join(' · '),
      text: `${ICONES_PASSAGE[k.type] || ''} ${k.libelle}`.trim(),
      onclick: (e) => soumettre({ type: 'passage', point_id: p.id, donnees: {
        passage_type: k.type, dons: k.type === 'visite' ? [...k.dons] : [], note: '', besoins_regles: [], besoins_nouveaux: [],
      } }, e.currentTarget),
    }))),
    el('p', { class: 'aide', text: 'Envoyé tout de suite. Pour une note, un besoin réglé ou une rencontre plus tôt : '
      + '« ✅ Passage ». Une erreur se corrige dans « Mes propositions ».' }));
}

// ---------------------------------------------------------------------
// Fiches
// ---------------------------------------------------------------------
/**
 * « · à 120 m de vous » si le téléphone connaît déjà sa position (moins de
 * 2 minutes) : on ne demande jamais le GPS pour cela. Calcul sur le téléphone.
 */
function distanceDeMoi(lieu) {
  const ici = positionRecente(carte, 120000);
  if (!ici || !Number.isFinite(lieu?.lat) || !Number.isFinite(lieu?.lng)) return null;
  return el('small', { class: 'distance-fiche', text: ` · à ${texteDistance(distanceEntre(ici, lieu))} de vous` });
}

function fichePoint(p) {
  if (etat.equipier) { ficheEquipier(p); return; }
  const { cle, libelle } = etatPoint(p);
  const listePassages = el('ul', { class: 'liste' }, el('li', { class: 'vide', text: 'Chargement…' }));
  // « Absente lors des 3 derniers passages » : rempli quand les passages arrivent
  const ligneAbsences = el('p', { class: 'message info absences', hidden: true });
  const enAttente = attentePour(p.id);
  // Les passages et besoins en attente s'affichent dans la fiche ; le reste est seulement compté
  const passagesEnAttente = enAttente.filter((a) => a.type === 'passage' && a.donnees?.passage_type);
  const autresEnAttente = enAttente.filter((a) => !['passage', 'besoin'].includes(a.type));
  // dernière rencontre (vue ou contact), saisies pas encore validées comprises
  const derniereRencontre = passagesEnAttente.filter((a) => a.donnees.passage_type !== 'absent')
    .map((a) => a.donnees.fait_le || a.propose_le).reduce((x, y) => (String(y) > String(x) ? y : x), p.vu_le || null);

  const contenu = el('div', {},
    el('h2', { text: p.surnom || 'Sans surnom' }),
    el('div', {}, el('span', { class: `etiquette ${cle}`, text: libelle }), ' ',
      el('small', { class: 'derniere-rencontre', text: derniereRencontre ? `Dernière rencontre : ${dateRelative(derniereRencontre)}`
        : p.nature === 'spot' ? 'Jamais rencontrée ici' : 'Jamais rencontrée' }), distanceDeMoi(p)),
    ligneAbsences,
    blocIdentite(p),
    blocColonnes(p.colonnes),
    blocBesoins(p, enAttente),
    p.description && el('div', { class: 'bloc' }, el('h3', { text: 'Description' }), el('p', { class: 'texte-libre', text: p.description })),
    autresEnAttente.length > 0 && el('p', { class: 'message info',
      text: `${nb(autresEnAttente.length, 'autre proposition', 'autres propositions')} en attente de validation pour cette personne.` }),
    blocExpress(p),
    el('div', { class: 'rangee-boutons' }, lienGoogleMaps(p.lat, p.lng),
      el('button', { type: 'button', class: 'secondaire', text: '🔗 Lien vers cette fiche', onclick: (e) => partagerFiche(p, e.currentTarget) })),
    el('div', { class: 'rangee-boutons' },
      el('button', { class: 'secondaire', text: 'Modifier', onclick: () => formulaireModification(p) }),
      el('button', { class: 'secondaire', text: 'Signaler un départ', onclick: () => formulaireArchivage(p) })),
    el('div', { class: 'bloc' }, el('h3', { text: 'Derniers passages (ce qui a été fait)' }), listePassages),
    placeEdition((e) => e.blocFiche(p, autresEnAttente.filter((a) => !a.locale))),
    // actions principales : en dernier, collées en bas de l'écran (style.css, .barre-bas) ; même présentation pour les deux
    el('div', { class: 'rangee-boutons barre-bas' },
      el('button', { text: '✅ Passage', 'aria-label': 'Enregistrer un passage', onclick: () => formulairePassage(p) }),
      el('button', { text: '📋 Besoin', 'aria-label': 'Signaler un besoin', onclick: () => formulaireBesoin(p) }),
      el('button', { class: 'absente', text: '🚫 Personne absente', onclick: () => formulaireAbsence(p) })),
  );
  ouvrirPanneau(contenu);

  // Passages validés + passages en attente (pour savoir ce que l'équipe d'avant a fait)
  const enAttenteAffiches = passagesEnAttente.map((a) => ({
    type: a.donnees.passage_type, dons: a.donnees.dons || [], note: a.donnees.note || '', nombre: a.donnees.nombre, fait_par: a.propose_par,
    prop: a.locale ? null : a,
    regles: (p.besoinsOuverts || []).filter((b) => (a.donnees.besoins_regles || []).includes(b.id)),
    clos: (p.besoinsOuverts || []).filter((b) => (a.donnees.besoins_absents || []).includes(b.id)),
    fait_le: a.donnees.fait_le || a.propose_le || new Date().toISOString(),
    attente: a.locale ? 'pas encore envoyé' : 'en attente de validation',
  }));
  const seuil = PARAMETRES.absences.seuil;
  const LIMITE = Math.max(20, seuil); // de quoi compter les absences de suite
  const champs = `type, dons, note, fait_le, id, point_id, nombre, proposition_id${voitAuteurs() ? ', fait_par' : ''}`;
  Promise.all([
    sb.from('passages').select(champs).eq('point_id', p.id).order('fait_le', { ascending: false }).limit(LIMITE),
    // ce que chaque passage a réglé (et les passages plus anciens qui ont réglé un besoin)
    sb.from('besoins').select(`id, categorie, precisions, statut, regle_passage_id, passage:passages!regle_passage_id(${champs})`)
      .eq('point_id', p.id).in('statut', ['regle', 'clos']).order('regle_le', { ascending: false }).limit(50)])
    .then(([{ data, error }, { data: finis }]) => {
      vider(listePassages);
      const parPassage = grouperPar((finis || []).filter((b) => b.regle_passage_id && b.passage), 'regle_passage_id');
      const avecBesoins = (ps) => {
        const siens = parPassage.get(ps.id) || [];
        return { ...ps, regles: siens.filter((b) => b.statut === 'regle'), clos: siens.filter((b) => b.statut === 'clos') };
      };
      if (error) listePassages.append(el('li', { class: 'vide', text: messageErreur(error) }));
      const tous = [...enAttenteAffiches, ...(data || []).map(avecBesoins)]
        .sort((a, b) => String(b.fait_le).localeCompare(String(a.fait_le)));
      // absences d'affilée depuis la dernière rencontre (saisies en attente comprises)
      const absences = tous.findIndex((ps) => ps.type !== 'absent');
      const n = absences < 0 ? tous.length : absences;
      if (n >= seuil) {
        ligneAbsences.textContent = `🚶 Absente lors des ${n} derniers passages.`;
        ligneAbsences.hidden = false;
      }
      if (!tous.length && !error) { listePassages.append(el('li', { class: 'vide', text: 'Aucun passage enregistré.' })); return; }
      // absences de suite en tête : le décompte, puis chacune (date, heure, qui l'a déclarée),
      // puis les 4 passages d'avant
      const groupe = n >= 2 ? n : 0;
      if (groupe) {
        const enAttenteGroupe = tous.slice(0, n).filter((ps) => ps.attente).length;
        listePassages.append(el('li', { class: 'absences-groupees' },
          el('strong', { text: `🚶 ${(data || []).length === LIMITE && n === tous.length ? 'Au moins ' : ''}${n} absences de suite` }),
          ' — ', el('small', { text: `depuis le ${jourLisible(tous[n - 1].fait_le)}` }),
          enAttenteGroupe > 0 && el('span', { class: 'etiquette bleu', text: `dont ${enAttenteGroupe} en attente` })));
      }
      // la même absence déclarée deux fois : l'administrateur peut fusionner les déclarations
      const absencesValidees = tous.filter((ps) => ps.type === 'absent' && ps.id);
      const fusion = (ps) => absencesValidees.filter((a) => a.id !== ps.id);
      for (const ps of tous.slice(0, groupe)) listePassages.append(lignePassage(ps, { absenceDeSuite: true, fusion: fusion(ps) }));
      const fin = groupe + (groupe ? 4 : 5);
      for (const ps of tous.slice(groupe, fin)) listePassages.append(lignePassage(ps, { fusion: fusion(ps) }));
      // plus anciens, mais ils ont réglé un besoin : repliés sous la liste
      const montres = new Set(tous.slice(0, fin).map((ps) => ps.id));
      const anciens = [...parPassage].filter(([id]) => !montres.has(id)).map(([, siens]) => avecBesoins(siens[0].passage))
        .filter((ps) => ps.regles.length).sort((a, b) => String(b.fait_le).localeCompare(String(a.fait_le)));
      if (anciens.length) {
        listePassages.append(el('li', { class: 'anciens-reglements' }, el('details', { class: 'facultatif' },
          el('summary', { text: anciens.length > 1 ? `✓ ${anciens.length} passages plus anciens ont réglé un besoin`
            : '✓ 1 passage plus ancien a réglé un besoin' }),
          el('ul', { class: 'liste' }, anciens.map((ps) => lignePassage(ps))))));
      }
    });
}

/**
 * Un passage de la fiche ; administrateur et coordinateur : qui l'a fait. Une absence :
 * toujours la date et l'heure exactes (`absenceDeSuite` : rangée sous le décompte).
 */
function lignePassage(ps, { absenceDeSuite = false, fusion = [] } = {}) {
  const par = voitAuteurs() ? nomCompte(ps.fait_par) : null;
  const quand = ps.type === 'absent'
    ? `le ${jourLisible(ps.fait_le)} à ${heureLocale(new Date(ps.fait_le))}` : dateRelative(ps.fait_le);
  return el('li', { class: [ps.attente && 'passage-en-attente', absenceDeSuite && 'absence-de-suite'].filter(Boolean).join(' ') },
    boutonModifier(ps.id ? { genre: 'passage', passage: ps } : ps.prop ? { genre: 'passage', attente: ps.prop } : null),
    ps.type === 'absent' && ps.id && fusion.length > 0 && etat.profil.role === 'admin' && etat.comptes
      && el('button', { type: 'button', class: 'secondaire petit bouton-modifier bouton-fusion-absences', text: '⇄',
        title: 'Fusionner avec une autre déclaration de la même absence',
        'aria-label': 'Fusionner avec une autre déclaration de la même absence',
        onclick: (e) => { e.stopPropagation(); formulaireFusionAbsences(ps, fusion); } }),
    el('strong', { text: TYPES_PASSAGE[ps.type] || ps.type }), ' — ',
    el('small', { text: `${quand}${par ? `, ${ps.type === 'absent' ? 'déclarée par' : 'par'} ${par}` : ''}` }),
    ps.attente && el('span', { class: 'etiquette bleu', text: ps.attente }),
    ps.nombre > 1 && ps.type !== 'absent' && el('div', { class: 'groupe-du-passage', text: `👥 ${ps.nombre} personnes` }),
    ps.dons.length > 0 && el('div', { text: ps.dons.map((d) => DONS[d] || d).join(', ') }),
    ps.regles?.length > 0 && el('div', { class: 'besoins-du-passage', text: `✓ A réglé : ${besoinsFinis(ps.regles)}` }),
    ps.clos?.length > 0 && el('div', { class: 'besoins-du-passage clos',
      text: `✕ Clos car personne absente : ${besoinsFinis(ps.clos)}` }),
    ps.note && el('div', { class: 'doux texte-libre', text: ps.note }));
}

/**
 * Besoins terminés, sous le passage qui les a réglés (toujours dans l'ordre des catégories).
 * Soins : le détail n'est montré qu'aux administrateurs et coordinateurs (il ne sert plus au
 * bénévole une fois le besoin réglé).
 */
function besoinsFinis(liste) {
  const rang = (b) => Object.keys(CATEGORIES_BESOIN).indexOf(b.categorie);
  return [...liste].sort((a, b) => rang(a) - rang(b)).map((b) => `${CATEGORIES_BESOIN[b.categorie] || b.categorie}${
    b.precisions && (b.categorie !== 'soin' || voitAuteurs()) ? ` — ${b.precisions}` : ''}`).join(' ; ');
}

/** « 13/12 à 20:30, déclarée par Bruno » : une absence dans le choix de la fusion. */
const libelleAbsence = (a) => `Le ${jourLisible(a.fait_le)} à ${heureLocale(new Date(a.fait_le))}`
  + `, déclarée par ${nomCompte(a.fait_par) || 'compte inconnu'}${a.note ? ` — ${a.note}` : ''}`;

/**
 * « ⇄ » (administrateur) : la même absence déclarée deux fois (un chef en maraude, puis
 * l'administrateur sur la foi d'un autre) devient une seule. Celle gardée reprend les
 * besoins clos par l'autre et sa note (`fusionner_absences`).
 */
function formulaireFusionAbsences(ps, autres) {
  const form = el('form', { class: 'formulaire-fusion-absences', 'data-saisie': '' },
    el('h2', { text: 'Fusionner deux déclarations d\'absence' }),
    el('p', { class: 'aide', text: 'Si deux personnes ont déclaré la même absence, il n\'en reste qu\'une : elle reprend '
      + 'les besoins clos par l\'autre et sa note. L\'autre déclaration est retirée.' }),
    el('p', {}, el('strong', { text: 'Cette absence : ' }), libelleAbsence(ps)),
    el('fieldset', {}, el('legend', { text: 'C\'est la même absence que… *' }),
      autres.map((a) => el('label', { class: 'inline' },
        el('input', { type: 'radio', name: 'autre', value: a.id, required: true, checked: autres.length === 1 }),
        libelleAbsence(a)))),
    el('fieldset', {}, el('legend', { text: 'Quelle date et quel déclarant garder ? *' }),
      el('label', { class: 'inline' }, el('input', { type: 'radio', name: 'garder', value: 'celle-ci', required: true }),
        'Ceux de cette absence'),
      el('label', { class: 'inline' }, el('input', { type: 'radio', name: 'garder', value: 'autre', required: true }),
        'Ceux de l\'autre déclaration')),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', class: 'succes', text: 'Fusionner' }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler',
        onclick: () => { if (abandonnerSaisie()) fermerPanneau(true); } })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = lireFormulaire(form);
    const [garde, doublon] = f.garder === 'autre' ? [f.autre, ps.id] : [ps.id, f.autre];
    const envoi = form.querySelector('button[type=submit]');
    envoi.disabled = true;
    const { error } = await sb.rpc('fusionner_absences', { p_garde: garde, p_doublon: doublon });
    envoi.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    fermerPanneau(true);
    toast('Les deux déclarations ne font plus qu\'une absence.', 'ok');
    await charger(false, true);
  });
  ouvrirPanneau(form);
}

/** Cible de « ✎ Modifier » pour un besoin : validé (son id) ou dans une saisie en attente (sa place). */
const cibleBesoin = (b) => (b.id ? { genre: 'besoin', besoin: b }
  : b.prop ? { genre: 'besoin', attente: b.prop, index: b.index } : null);

/**
 * « ✎ Modifier » (administrateur, en maraude) : un passage ou un besoin, en entier.
 * Qui et quand valent pour toute la saisie (passage et besoins notés ensemble) :
 * `corriger_auteur`. Le reste : `corriger_passage` / `corriger_besoin` (déjà validé ;
 * la main courante et la feuille Google suivent) ou la saisie elle-même (en attente).
 * Chef ou coordinateur (sa saisie, pendant le délai des Paramètres) : le même formulaire,
 * sans qui ni quand ; les précisions d'un besoin sont obligatoires.
 */
async function ouvrirModification(cible, bouton) {
  const passage = cible.genre === 'passage';
  const enAdmin = modifieEnAdmin();
  const valide = cible.passage || cible.besoin;
  let prop = cible.attente || null;
  const idSaisie = cible.passage?.proposition_id || cible.besoin?.proposition_id;
  if (enAdmin && !prop && idSaisie) {
    bouton.disabled = true;
    const { data, error } = await sb.from('propositions')
      .select('id, type, statut, propose_par, saisi_par, propose_le, donnees').eq('id', idSaisie).maybeSingle();
    bouton.disabled = false;
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    prop = data;
  }
  // absence (administrateur) : les besoins qu'elle a clos « car personne absente », à cocher ou décocher
  const absence = passage && enAdmin ? await besoinsDeLAbsence(cible, prop, bouton) : null;
  if (absence === false) return;
  const auteur = enAdmin && prop && ['nouveau_point', 'passage', 'besoin'].includes(prop.type) && prop.statut !== 'refusee' ? prop : null;
  // régler, ajouter un besoin, changer de personne, fusionner, supprimer… (administrateur)
  const actions = enAdmin ? await chargerEdition() : null;
  // valeurs actuelles
  const besoinAttente = cible.attente && !passage ? cible.attente.donnees?.besoins_nouveaux?.[cible.index] || {} : null;
  const v = passage
    ? (cible.passage || { type: prop.donnees?.passage_type, dons: prop.donnees?.dons || [], note: prop.donnees?.note || '', nombre: prop.donnees?.nombre })
    : (cible.besoin || besoinAttente);
  const quand = new Date(auteur ? auteur.donnees?.fait_le || auteur.propose_le : valide?.fait_le || valide?.signale_le || Date.now());
  const choix = auteursPossibles(etat.comptes, { desactives: true });
  const connu = auteur && choix.some((c) => c.id === auteur.propose_par);

  const form = el('form', { class: 'formulaire-modifier', 'data-saisie': '' },
    el('h2', { text: passage ? 'Modifier le passage' : 'Modifier le besoin' }),
    actions && el('button', { type: 'button', class: 'secondaire vers-actions', text: '↓ Autres actions (autre personne, supprimer…)',
      onclick: () => form.querySelector('.actions-edition')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }),
    cible.attente && el('p', { class: 'aide', text: 'Saisie pas encore validée : vous corrigez ce qui sera validé.' }),
    passage ? [
      el('fieldset', {}, el('legend', { text: 'Type de rencontre' }),
        Object.entries(TYPES_PASSAGE).map(([t, lib]) => el('label', { class: 'inline' },
          el('input', { type: 'radio', name: 'passage_type', value: t, checked: t === v.type, required: true }), lib))),
      v.type === 'absent' && el('p', { class: 'aide', text: 'Si la personne a en fait été vue, changez le type : les besoins '
        + 'clos « car personne absente » par ce passage redeviennent à faire.' }),
      absence?.liste.length > 0 && el('fieldset', { class: 'besoins-absents', hidden: v.type !== 'absent' },
        el('legend', { text: 'Besoins clos car la personne était absente' }),
        el('p', { class: 'aide', text: 'Cochez les besoins pour lesquels l\'équipe était passée : ils sont clos '
          + '(« Clos car personne absente » dans la main courante). Décochez : le besoin redevient à faire.' }),
        absence.liste.map((b) => el('label', { class: 'inline' },
          el('input', { type: 'checkbox', name: 'besoins_absents', value: b.id, checked: absence.coches.includes(b.id) }),
          `${CATEGORIES_BESOIN[b.categorie] || b.categorie}${b.precisions ? ` — ${b.precisions}` : ''}`))),
      v.type !== 'absent' && champPersonnes(v.nombre || 1),
      champDons('dons', v.dons || []),
      el('label', { for: 'mo-note', text: 'Note' }),
      el('textarea', { id: 'mo-note', name: 'note', maxlength: 500, text: v.note || '' }),
    ] : [
      el('label', { for: 'mo-categorie', text: 'Catégorie' }),
      el('select', { id: 'mo-categorie', name: 'categorie' },
        Object.entries(CATEGORIES_BESOIN).map(([c, lib]) => el('option', { value: c, text: lib, selected: c === v.categorie }))),
      el('label', { for: 'mo-precisions', text: 'Précisions' }),
      el('textarea', { id: 'mo-precisions', name: 'precisions', maxlength: 500,
        required: !enAdmin, text: v.precisions || '' }),
      el('label', { class: 'inline' }, el('input', { type: 'checkbox', name: 'urgent', checked: !!v.urgent }), 'Urgent'),
    ],
    !enAdmin ? el('p', { class: 'aide', text: `Vous pouvez modifier votre saisie pendant ${PARAMETRES.modification_chef.heures} h `
      + 'après l\'avoir envoyée. Pour changer la date ou l\'auteur, prévenez un administrateur.' })
    : auteur ? el('fieldset', {}, el('legend', { text: 'Qui et quand' }),
      el('p', { class: 'aide', text: 'Valent pour toute la saisie (le passage et les besoins notés ensemble).' }),
      auteur.saisi_par && el('p', { class: 'doux', text: `Saisi par ${nomCompte(auteur.saisi_par)}.` }),
      el('label', { for: 'mo-par', text: passage ? 'Fait par' : 'Signalé par' }),
      el('select', { id: 'mo-par', name: 'par' },
        !connu && el('option', { value: '', text: nomCompte(auteur.propose_par) || 'compte supprimé', selected: true }),
        choix.map((c) => el('option', { value: c.id, selected: c.id === auteur.propose_par, text: c.texte }))),
      el('label', { for: 'mo-jour', text: 'Date et heure de la rencontre' }),
      el('div', { class: 'ligne-date-heure' },
        el('input', { type: 'date', id: 'mo-jour', name: 'jour', value: jourLocal(quand), max: jourLocal(new Date()), required: true }),
        el('input', { type: 'time', name: 'heure', value: heureLocale(quand), required: true, 'aria-label': 'Heure' })))
      : el('p', { class: 'doux', text: 'Qui et quand : saisie d\'origine introuvable, ils ne se changent pas ici.' }),
    actions?.actionsModifier(cible, prop),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'submit', class: 'succes', text: 'Enregistrer' }),
      el('button', { type: 'button', class: 'secondaire', text: 'Annuler',
        onclick: () => { if (abandonnerSaisie()) fermerPanneau(true); } })));

  // la liste des besoins ne vaut que pour une absence
  const blocAbsents = form.querySelector('fieldset.besoins-absents');
  if (blocAbsents) {
    form.querySelectorAll('input[name=passage_type]').forEach((r) => r.addEventListener('change', () => {
      blocAbsents.hidden = form.elements.passage_type.value !== 'absent';
    }));
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = lireFormulaire(form);
    const memes = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const absents = absence && f.passage_type === 'absent'
      ? [...form.querySelectorAll('input[name=besoins_absents]:checked')].map((c) => c.value).sort() : null;
    const absentsChanges = !!absents && !memes(absents, [...absence.coches].sort());
    const neuf = passage
      ? { type: f.passage_type, dons: [...form.querySelectorAll('input[name=dons]:checked')].map((c) => c.value), note: (f.note || '').trim(),
        nombre: f.nombre ? lireNombre(f) : v.nombre || 1 }
      : { categorie: f.categorie, precisions: (f.precisions || '').trim(), urgent: !!f.urgent };
    const avant = passage ? { type: v.type, dons: v.dons || [], note: v.note || '', nombre: v.nombre || 1 }
      : { categorie: v.categorie, precisions: v.precisions || '', urgent: !!v.urgent };
    const contenu = !memes(neuf, avant);
    if (!passage && !enAdmin && !neuf.precisions) {
      toast('Précisez le besoin : que faut-il faire ?', 'erreur'); return;
    }
    let par = null;
    let nouvelle = null;
    if (auteur) {
      par = f.par && f.par !== auteur.propose_par ? f.par : null;
      if (f.jour !== jourLocal(quand) || f.heure !== heureLocale(quand)) {
        nouvelle = new Date(`${f.jour}T${f.heure}`);
        if (Number.isNaN(nouvelle.getTime())) { toast('Date ou heure illisible.', 'erreur'); return; }
        if (nouvelle > new Date()) { toast('La rencontre ne peut pas être dans le futur.', 'erreur'); return; }
      }
    }
    if (!contenu && !absentsChanges && !par && !nouvelle) { toast('Rien n\'a été changé.'); return; }
    const envoi = form.querySelector('button[type=submit]');
    envoi.disabled = true;
    let erreur = null;
    if (contenu) {
      if (cible.passage) {
        ({ error: erreur } = await sb.rpc('corriger_passage', { p_passage: cible.passage.id, p_type: neuf.type, p_dons: neuf.dons, p_note: neuf.note,
          p_nombre: neuf.nombre }));
      } else if (cible.besoin) {
        ({ error: erreur } = await sb.rpc('corriger_besoin', { p_besoin: cible.besoin.id, p_categorie: neuf.categorie,
          p_precisions: neuf.precisions, p_urgent: neuf.urgent }));
      } else {
        const donnees = { ...cible.attente.donnees };
        if (passage) Object.assign(donnees, { passage_type: neuf.type, dons: neuf.dons, note: neuf.note, ...(neuf.nombre !== avant.nombre && { nombre: neuf.nombre }) });
        else donnees.besoins_nouveaux = (donnees.besoins_nouveaux || []).map((b, i) => (i === cible.index ? { ...b, ...neuf } : b));
        if (absents) donnees.besoins_absents = absents;
        ({ error: erreur } = await sb.from('propositions').update({ donnees }).eq('id', cible.attente.id));
      }
    } else if (absentsChanges && cible.attente) {
      ({ error: erreur } = await sb.from('propositions')
        .update({ donnees: { ...cible.attente.donnees, besoins_absents: absents } }).eq('id', cible.attente.id));
    }
    // besoins clos par l'absence déjà validée (après le type : une rencontre devenue absence)
    if (!erreur && absentsChanges && cible.passage) {
      ({ error: erreur } = await sb.rpc('corriger_besoins_absents', { p_passage: cible.passage.id, p_besoins: absents }));
    }
    if (!erreur && (par || nouvelle)) {
      ({ error: erreur } = await sb.rpc('corriger_auteur', { p_id: auteur.id, p_par: par, p_quand: nouvelle?.toISOString() ?? null }));
    }
    envoi.disabled = false;
    if (erreur) { toast(messageErreur(erreur), 'erreur'); return; }
    fermerPanneau(true);
    toast('Modifications enregistrées.', 'ok');
    await charger(false, true);
  });
  ouvrirPanneau(form);
}

/**
 * « ✎ Modifier » d'un passage (administrateur) : les besoins que l'absence a clos (cochés) et
 * ceux de la personne encore à faire, signalés avant elle, sans règlement en attente.
 * {liste, coches} ; null sans fiche connue ; false si la lecture a échoué (message déjà affiché).
 */
async function besoinsDeLAbsence(cible, prop, bouton) {
  const pointId = cible.passage?.point_id || prop?.point_id;
  const p = pointId && etat.points.find((x) => x.id === pointId);
  if (!p) return null;
  let clos = [];
  let coches = [];
  if (cible.passage) {
    if (cible.passage.type === 'absent') {
      bouton.disabled = true;
      const { data, error } = await sb.from('besoins').select('id, categorie, precisions, signale_le')
        .eq('regle_passage_id', cible.passage.id).eq('clos_absent', true);
      bouton.disabled = false;
      if (error) { toast(messageErreur(error), 'erreur'); return false; }
      clos = data || [];
      coches = clos.map((b) => b.id);
    }
  } else if (prop?.donnees?.passage_type === 'absent') {
    coches = prop.donnees.besoins_absents || [];
  }
  const quand = cible.passage?.fait_le || prop?.donnees?.fait_le || prop?.propose_le || new Date().toISOString();
  const ailleurs = new Set(attentePour(p.id).filter((a) => a.id !== prop?.id)
    .flatMap((a) => [...(a.donnees?.besoins_regles || []), ...(a.donnees?.besoins_absents || [])]));
  const ouverts = (p.besoinsOuverts || []).filter((b) => coches.includes(b.id)
    || (!ailleurs.has(b.id) && new Date(b.signale_le) <= new Date(quand)));
  const liste = [...clos, ...ouverts.filter((b) => !clos.some((c) => c.id === b.id))];
  return { liste, coches };
}

/** Administrateur et coordinateur : qui a signalé ce besoin. */
const parQui = (id) => (voitAuteurs() ? nomCompte(id) : null);

// ---------------------------------------------------------------------
// Besoins en cours (main courante)
// ---------------------------------------------------------------------

/** Besoins en cours d'une personne, y compris ceux en attente de validation. */
function blocBesoins(p, enAttente = []) {
  const ouverts = p.besoinsOuverts || [];
  const reglesEnAttente = new Set(enAttente.flatMap((a) => a.donnees?.besoins_regles || []));
  const absentsEnAttente = new Set(enAttente.flatMap((a) => a.donnees?.besoins_absents || []));
  const nouveauxEnAttente = enAttente.flatMap((a) => (a.donnees?.besoins_nouveaux || [])
    .map((b, index) => ({ ...b, signale_par: a.propose_par, prop: a.locale ? null : a, index,
      mention: a.locale ? 'pas encore envoyé' : 'en attente de validation' })));
  const tous = [...ouverts, ...nouveauxEnAttente];
  if (!tous.length) return null;
  tous.sort((a, b) => Number(b.urgent) - Number(a.urgent));
  return el('div', { class: 'bloc-a-prevoir' },
    el('h3', { text: '📋 Besoins en cours (à faire)' }),
    el('ul', { class: 'liste' }, tous.map((b) => {
      const attend = reglesEnAttente.has(b.id) || absentsEnAttente.has(b.id);
      return ligneBesoin(b, {
        mention: b.mention || (reglesEnAttente.has(b.id) ? 'réglé, en attente de validation'
          : absentsEnAttente.has(b.id) ? 'personne absente, en attente de validation'
            : b.responsable && b.responsable === etat.profil.id ? '🎒 confié à vous' : null),
        aFaire: !!b.id && !attend,
        enCours: '▶ Pris en charge',
        par: parQui(b.signale_par),
        modifier: boutonModifier(cibleBesoin(b)),
        action: b.id && !attend && el('div', { class: 'actions-besoin' },
          el('button', { type: 'button', class: 'secondaire petit', text: 'Marquer comme réglé', onclick: () => reglerBesoin(p, b) }),
          el('button', { type: 'button', class: 'secondaire petit', text: 'Personne absente', onclick: () => formulaireAbsence(p, { coches: [b.id] }) })),
      });
    })));
}


function ficheAttente(prop) {
  const d = prop.donnees;
  const moi = prop.propose_par === etat.profil.id;
  // M10 : passages et besoins notés depuis par une autre équipe (ou par soi)
  const liees = prop.locale ? [] : lieesAuSignalement(prop.id);
  const mention = (a) => (a.locale ? 'pas encore envoyé' : 'en attente de validation');
  const besoins = [
    ...(d.besoins_nouveaux || []).map((b, index) => ({ ...b, signale_par: prop.propose_par, prop: prop.locale ? null : prop, index })),
    ...liees.flatMap((a) => (a.donnees?.besoins_nouveaux || []).map((b, index) => ({ ...b, signale_par: a.propose_par, mention: mention(a),
      prop: a.locale ? null : a, index }))),
  ].sort((a, b) => Number(b.urgent) - Number(a.urgent));
  const passages = [
    d.passage_type && { type: d.passage_type, dons: d.dons || [], note: d.note || '', nombre: d.nombre, fait_le: d.fait_le || prop.propose_le,
      fait_par: prop.propose_par, prop: prop.locale ? null : prop },
    ...liees.filter((a) => a.donnees?.passage_type).map((a) => ({ type: a.donnees.passage_type, dons: a.donnees.dons || [],
      note: a.donnees.note || '', nombre: a.donnees.nombre, fait_le: a.donnees.fait_le || a.propose_le, fait_par: a.propose_par, attente: mention(a),
      prop: a.locale ? null : a })),
  ].filter(Boolean).sort((a, b) => String(b.fait_le).localeCompare(String(a.fait_le)));
  const cible = pointDepuisSignalement(prop);
  const contenu = el('div', {},
    el('h2', { text: d.surnom || (d.nature === 'spot' ? 'Nouveau lieu habituel' : 'Nouvelle personne') }),
    d.nature === 'spot' && el('span', { class: 'etiquette spot', text: '📌 Lieu habituel' }), ' ',
    el('span', { class: 'etiquette bleu', text: prop.locale ? 'Pas encore envoyé (hors ligne)' : 'En attente de validation' }),
    distanceDeMoi(d),
    d.description && el('div', { class: 'bloc' }, el('h3', { text: 'Description' }), el('p', { class: 'texte-libre', text: d.description })),
    blocIdentite(d),
    blocColonnes(d.colonnes_personne),
    besoins.length > 0 && el('div', { class: 'bloc-a-prevoir' },
      el('h3', { text: '📋 Besoins constatés' }),
      el('ul', { class: 'liste' }, besoins.map((b) => ligneBesoin(b, { mention: b.mention, par: parQui(b.signale_par),
        modifier: boutonModifier(cibleBesoin(b)) })))),
    el('p', { class: 'doux', text: `Signalée ${dateRelative(d.fait_le || prop.propose_le)}${moi ? ' par vous'
      : parQui(prop.propose_par) ? ` par ${parQui(prop.propose_par)}` : ''}.` }),
    // une autre équipe la rencontre avant la validation : on peut déjà noter le passage
    !prop.locale && el('p', { class: 'aide', text: 'Pas encore validée : votre saisie lui sera rattachée dès la validation.' }),
    el('div', { class: 'rangee-boutons' },
      lienGoogleMaps(d.lat, d.lng),
      moi && !liees.length && el('button', { class: 'danger', text: 'Annuler ce signalement', onclick: () => annulerProposition(prop) })),
    moi && liees.length > 0 && el('p', { class: 'aide', text: 'Une visite a été notée depuis sur cette personne : '
      + 'le signalement ne peut plus être annulé. En cas d\'erreur, prévenez un administrateur.' }),
    passages.length > 0 && el('div', { class: 'bloc' }, el('h3', { text: 'Passages (ce qui a été fait)' }),
      el('ul', { class: 'liste' }, passages.map((ps) => lignePassage(ps)))),
    !prop.locale && placeEdition((e) => e.blocAttente(prop)),
    // une autre équipe la rencontre avant la validation : on peut déjà noter le passage
    !prop.locale && el('div', { class: 'rangee-boutons barre-bas' },
      el('button', { text: '✅ Passage', 'aria-label': 'Enregistrer un passage', onclick: () => formulairePassage(cible) }),
      el('button', { text: '📋 Besoin', 'aria-label': 'Signaler un besoin', onclick: () => formulaireBesoin(cible) }),
      el('button', { class: 'absente', text: '🚫 Personne absente', onclick: () => formulaireAbsence(cible) })),
  );
  ouvrirPanneau(contenu);
}

async function annulerProposition(prop) {
  if (!confirm('Annuler cette proposition ?')) return;
  if (prop.locale) {
    retirerSaisie(prop.id);
  } else {
    const { error } = await sb.from('propositions').delete().eq('id', prop.id);
    if (error) { toast(messageErreur(error), 'erreur'); return; }
  }
  toast('Proposition annulée.');
  fermerPanneau(true);
  await charger(false, true);
}

/** Titre d'une proposition : « Nouvelle personne — Monsieur au chien ». */
function titreProposition(p) {
  const d = p.donnees || {};
  const type = p.type === 'nouveau_point' && d.nature === 'spot' ? 'Nouveau lieu habituel' : TYPES_PROPOSITION[p.type] || p.type;
  const nom = p.points?.surnom || d.surnom || etat.points.find((x) => x.id === p.point_id)?.surnom
    || signalementEnAttente(p.signalement_id)?.donnees?.surnom || 'Sans surnom';
  return `${type} — ${nom}`;
}

const libelleBesoin = (b) => `${CATEGORIES_BESOIN[b.categorie] || b.categorie}${b.urgent ? ' (urgent)' : ''}`;

/** La rencontre en une ligne : « Visite (contact), rencontre du 1 déc. 2026, 22:15 ». */
function resumeRencontre(d) {
  if (d.hors_maraude) return [libelleHorsMaraude(d), d.fait_le && `le ${dateComplete(d.fait_le)}`].filter(Boolean).join(', ');
  const quand = d.saisi_le ? `rencontre du ${dateComplete(d.fait_le)}` : '';
  if (!d.passage_type) return '';
  return [TYPES_PASSAGE[d.passage_type] || d.passage_type, quand].filter(Boolean).join(', ');
}

/** Ce qui a été proposé, en une ligne. */
function resumeProposition(p) {
  const d = p.donnees || {};
  const regles = (d.besoins_regles || []).length;
  const morceaux = [];
  if (p.type === 'nouveau_point') morceaux.push(d.adresse || ARRONDISSEMENTS[d.arrondissement] || '');
  if (p.type === 'modification') {
    const LIB = { surnom: 'surnom', description: 'description', adresse: 'adresse', arrondissement: 'arrondissement',
      sexe: 'sexe', age: 'âge', telephone: 'téléphone', nombre: 'nombre de personnes', lat: 'emplacement', colonnes_personne: 'autres informations' };
    morceaux.push(`Modifié : ${[...new Set(Object.keys(d).map((k) => LIB[k]).filter(Boolean))].join(', ')}`);
  }
  if (p.type === 'archivage') morceaux.push(`Départ${d.motif ? ` : ${d.motif}` : ''}`);
  morceaux.push(resumeRencontre(d));
  if (p.type !== 'modification' && d.nombre > 1) morceaux.push(`${d.nombre} personnes`);
  if (d.dons?.length) morceaux.push(d.dons.map((x) => DONS[x] || x).join(', '));
  if (d.besoins_nouveaux?.length) morceaux.push(`Besoins : ${d.besoins_nouveaux.map(libelleBesoin).join(', ')}`);
  if (regles) morceaux.push(`${regles} besoin${regles > 1 ? 's' : ''} réglé${regles > 1 ? 's' : ''}`);
  const absents = (d.besoins_absents || []).length;
  if (absents) morceaux.push(`${absents} besoin${absents > 1 ? 's' : ''} clos (personne absente)`);
  return morceaux.filter(Boolean).join(' · ');
}

/** Contenu complet d'une saisie, en texte, pour la transmettre autrement (SMS, e-mail…). */
function texteSaisie(p) {
  const d = p.donnees || {};
  const ligne = (lib, val) => (val ? `${lib} : ${val}` : null);
  return [
    `${titreProposition(p)} (saisie du ${dateComplete(d.saisi_le || d.fait_le)})`,
    ligne('Adresse', d.adresse),
    ligne('Arrondissement', ARRONDISSEMENTS[d.arrondissement]),
    ligne('Position', d.lat != null ? `${d.lat}, ${d.lng}` : ''),
    ligne('Description', d.description),
    ligne('Sexe', SEXES[d.sexe]),
    ligne('Âge', libelleAge(d.age)),
    ligne('Téléphone', d.telephone),
    ligne('Nombre de personnes', d.nombre),
    ligne('Rencontre', resumeRencontre(d)),
    ligne('Action initiée', (d.dons || []).map((x) => DONS[x] || x).join(', ')),
    ligne('Note', d.note),
    ...(d.besoins_nouveaux || []).map((b) => ligne('Besoin', `${libelleBesoin(b)}${b.precisions ? ` : ${b.precisions}` : ''}`)),
    ligne('Motif du départ', d.motif),
  ].filter(Boolean).join('\n');
}

async function copierSaisie(p, zone) {
  const texte = texteSaisie(p);
  try {
    await navigator.clipboard.writeText(texte);
    toast('Contenu copié : vous pouvez le coller dans un message.', 'ok');
  } catch {
    // copie automatique impossible : le texte s'affiche, prêt à être sélectionné
    // (sous les boutons, qui restent utilisables : Réessayer, Supprimer)
    zone.parentElement.querySelector('textarea.copie-saisie')?.remove();
    const champ = el('textarea', { class: 'copie-saisie', readonly: true, 'aria-label': 'Contenu de la saisie' });
    champ.value = texte;
    zone.after(champ);
    champ.focus();
    champ.select();
  }
}

/** Une proposition : état, titre, résumé, date, puis actions. */
function ligneProposition(p, etiquette, ...suite) {
  return el('li', { class: 'proposition' },
    el('div', {}, el('span', { class: `etiquette ${etiquette[0]}`, text: etiquette[1] }), ' ',
      el('strong', { text: titreProposition(p) })),
    el('div', { class: 'resume', text: resumeProposition(p) }),
    el('small', { text: `Saisie le ${dateComplete(p.locale ? (p.donnees.saisi_le || p.donnees.fait_le) : p.propose_le)}` }),
    ...suite);
}

async function mesPropositions() {
  $('menu').hidden = true;
  const liste = el('ul', { class: 'liste' }, el('li', { class: 'vide', text: 'Chargement…' }));
  const zoneLocales = el('div', {});
  ouvrirPanneau(el('div', {}, el('h2', { text: 'Mes propositions' }), zoneLocales,
    el('div', { class: 'section-propositions' }, el('h3', { text: 'Envoyées' }), liste)));

  const afficherLocales = () => {
    zoneLocales.replaceChildren();
    const refusees = saisiesRefusees();
    const locales = fileAttente();
    if (refusees.length) {
      zoneLocales.append(el('div', { class: 'section-propositions refusees' },
        el('h3', { text: `⚠ Non envoyée${refusees.length > 1 ? 's' : ''} : refusée${refusees.length > 1 ? 's' : ''} au retour du réseau` }),
        el('p', { class: 'aide', text: 'Elles restent sur votre téléphone. Renvoyez-les, ou copiez leur contenu pour le transmettre autrement.' }),
        el('ul', { class: 'liste' }, refusees.map((p) => {
          const actions = el('div', { class: 'rangee-boutons' });
          actions.append(
            el('button', { type: 'button', text: 'Réessayer', onclick: async (e) => {
              e.currentTarget.disabled = true;
              try {
                const res = await renvoyerSaisie(p.id);
                toast(res === 'envoyee' ? 'Saisie envoyée.' : 'Pas de réseau : elle partira dès que possible.', res === 'envoyee' ? 'ok' : '');
                if (res === 'envoyee' && navigator.onLine) charger(false, true);
              } catch (err) { toast(`Toujours refusée : ${messageErreur(err)}`, 'erreur'); }
              afficherLocales();
            } }),
            peutCorriger(p) && el('button', { type: 'button', class: 'secondaire', text: 'Corriger', onclick: () => corrigerProposition(p, 'refusee') }),
            el('button', { type: 'button', class: 'secondaire', text: 'Copier le contenu', onclick: () => copierSaisie(p, actions) }),
            el('button', { type: 'button', class: 'danger', text: 'Supprimer', onclick: () => {
              if (!confirm('Supprimer définitivement cette saisie du téléphone ?')) return;
              retirerSaisie(p.id); afficherLocales();
            } }));
          return ligneProposition({ ...p, locale: true }, ['rouge', 'Non envoyée'],
            el('div', { class: 'motif', text: `Motif : ${p.erreur}` }), actions);
        }))));
    }
    if (locales.length) {
      zoneLocales.append(el('div', { class: 'section-propositions' },
        el('h3', { text: 'Pas encore envoyées (pas de réseau)' }),
        el('p', { class: 'aide', text: 'Elles partiront toutes seules au retour du réseau.' }),
        el('button', { type: 'button', class: 'secondaire', text: 'Renvoyer maintenant', disabled: !navigator.onLine,
          onclick: async () => { await synchroniserMaintenant?.(); afficherLocales(); } }),
        el('ul', { class: 'liste' }, locales.map((p) => ligneProposition({ ...p, locale: true }, ['orange', 'Pas encore envoyée'],
          el('div', { class: 'rangee-boutons' },
            peutCorriger(p) && el('button', { type: 'button', class: 'secondaire', text: 'Corriger', onclick: () => corrigerProposition(p, 'file') }),
            el('button', { type: 'button', class: 'secondaire',
              text: 'Annuler cette proposition', onclick: () => annulerProposition({ ...p, locale: true }) })))))));
    }
  };
  afficherLocales();

  // Toute la soirée, toutes les saisies en attente, les refus des 7 derniers jours, puis
  // les 50 dernières ; « Afficher plus » remonte 50 par 50. Regroupées par soirée.
  const PAGE = 50;
  // équipier : ses saisies (son chef en est l'auteur) ; il ne lit pas les fiches
  const moi = () => (etat.equipier
    ? sb.from('propositions').select('*').eq('saisi_par', etat.profil.id)
    : sb.from('propositions')
      .select('*, points(surnom)') // toutes les colonnes : la base n'a peut-être pas encore les dernières
      .eq('propose_par', etat.profil.id));
  const vues = new Map();
  let charges = 0;
  let encore = false;
  const ajouter = (lignes) => { for (const p of lignes || []) vues.set(p.id, p); };

  const STATUTS = { en_attente: ['bleu', 'En attente'], validee: ['vert', 'Validée'], refusee: ['rouge', 'Refusée'] };
  const chezLeChef = (p) => p.statut === 'en_attente' && p.chef_id && !p.chef_vu_le;
  const etiquette = (p) => (chezLeChef(p) ? ['orange', 'Chez le chef']
    : p.statut === 'en_attente' && p.chef_id ? ['bleu', 'Validée par le chef, à valider par l\'administrateur']
      : STATUTS[p.statut] || ['gris', p.statut]);
  const ligneServeur = (p) => ligneProposition(p, etiquette(p),
    etat.equipier && p.chef_id && el('div', { class: 'doux', text: `Chef de maraude : ${nomChef(p.chef_id)}` }),
    !etat.equipier && p.saisi_par && p.chef_id && el('div', { class: 'doux', text: 'Saisie par votre équipier, validée par vous.' }),
    p.corrige_le && el('div', { class: 'doux', text: p.chef_id && p.corrige_par === p.chef_id
      ? '✎ Corrigée par le chef avant validation.' : '✎ Corrigée par un administrateur avant validation.' }),
    p.signalement_id && !p.point_id && p.statut === 'en_attente'
      && el('div', { class: 'doux', text: 'Rattachée à la personne dès que son signalement sera validé.' }),
    p.commentaire_admin && (p.statut === 'refusee'
      ? el('div', { class: 'motif texte-libre', text: `Motif du refus : ${p.commentaire_admin}` })
      // validée d'office (bénévole de confiance) : pas de validateur, le commentaire vient de la base
      : el('div', { class: 'doux texte-libre', text: p.statut === 'validee' && !p.traite_par
        ? `✓ ${p.commentaire_admin}` : `Admin : ${p.commentaire_admin}` })),
    p.statut === 'en_attente' && (!etat.equipier || chezLeChef(p)) && el('div', { class: 'rangee-boutons' },
      !etat.equipier && peutCorriger(p) && el('button', { type: 'button', class: 'secondaire', text: 'Corriger', onclick: () => corrigerProposition(p, 'serveur') }),
      el('button', { type: 'button', class: 'secondaire',
        text: 'Annuler cette proposition', onclick: () => annulerProposition({ ...p, propose_par: etat.profil.id }) })));

  const ceSoir = debutSoiree().getTime();
  const titreSoiree = (debut) => (debut.getTime() === ceSoir ? 'Ce soir'
    : `Soirée du ${jourLisible(debut, { long: true })}`);
  const afficher = () => {
    vider(liste);
    // chef : la saisie d'un équipier pas encore validée est dans son bandeau, pas ici
    const toutes = [...vues.values()].filter((p) => etat.equipier || !chezLeChef(p)).sort((x, y) => String(y.propose_le).localeCompare(String(x.propose_le)));
    if (!toutes.length) { liste.append(el('li', { class: 'vide', text: 'Aucune proposition envoyée pour le moment.' })); return; }
    let soiree = null;
    for (const p of toutes) {
      const debut = debutSoiree(new Date(p.propose_le));
      if (debut.getTime() !== soiree) {
        soiree = debut.getTime();
        liste.append(el('li', { class: 'titre-soiree' }, el('h4', { text: titreSoiree(debut) })));
      }
      liste.append(ligneServeur(p));
    }
    if (encore) {
      liste.append(el('li', { class: 'afficher-plus' }, el('button', { type: 'button', class: 'secondaire', id: 'btn-plus-propositions',
        text: 'Afficher plus', onclick: async (e) => {
          e.currentTarget.disabled = true;
          const { data, error } = await moi().order('propose_le', { ascending: false }).range(charges, charges + PAGE - 1);
          if (error) { toast(messageErreur(error), 'erreur'); e.currentTarget.disabled = false; return; }
          ajouter(data);
          charges += data.length;
          encore = data.length === PAGE;
          afficher();
        } })));
    }
  };

  const semaine = new Date(Date.now() - 7 * 864e5).toISOString();
  const reponses = await Promise.all([
    moi().order('propose_le', { ascending: false }).range(0, PAGE - 1),
    moi().gte('propose_le', debutSoiree().toISOString()),
    moi().eq('statut', 'en_attente'),
    moi().eq('statut', 'refusee').gte('traite_le', semaine),
  ]);
  const erreur = reponses.find((r) => r.error);
  if (erreur) { vider(liste).append(el('li', { class: 'vide', text: messageErreur(erreur.error) })); return; }
  reponses.forEach((r) => ajouter(r.data));
  charges = reponses[0].data.length;
  encore = charges === PAGE;
  afficher();
}

// ---------------------------------------------------------------------
// Équipier : membre d'une équipe sans chefferie. Sa carte ne montre que les
// personnes des zones des maraudes du soir, sans surnom, description, historique
// ni précisions des besoins (la base ne lui envoie rien d'autre : carte_equipier).
// Chacune de ses saisies (pendant la maraude seulement) va d'abord au chef de sa
// maraude, qui la valide sur sa carte (bandeau), puis à l'administration ; rien
// ne change sur la carte avant.
// ---------------------------------------------------------------------
const CLE_CHEF = 'maraudes_chef';             // chef choisi pour la soirée {id, nom, soiree}
const CLE_ACCUEIL_EQUIPIER = 'maraudes_accueil_equipier';

/** « Personne — Homme, 26-45 ans » : ce que l'équipier voit à la place du surnom. */
const libelleAnonyme = (p) => (p.nature === 'spot' ? 'Lieu habituel'
  : [p.nombre > 1 ? `Groupe de ${p.nombre}` : 'Personne', [SEXES[p.sexe], libelleAge(p.age)].filter(Boolean).join(', ')].filter(Boolean).join(' — '));

async function chargerEquipier(manuel = false, apresEnvoi = false) {
  try {
    sobriete.signatureRecue = null;
    if (!manuel && !apresEnvoi && await rienNaChange()) return false;
    const [rSignature, rCarte, rConsignes, rParametres, rChefs] = await Promise.all([
      sobriete.signatureRecue || demanderSignature(),
      sb.rpc('carte_equipier'),
      sb.from('consignes').select('id, texte, cree_le, fin_le').order('cree_le', { ascending: false }),
      requeteParametres(),
      etat.chefs ? { data: etat.chefs } : sb.rpc('chefs_possibles'),
    ]);
    if (rSignature.data === 'deconnecte') { await sessionRevoquee(); return false; }
    if (rCarte.error) throw rCarte.error;
    const c = rCarte.data || {};
    etat.enMaraude = !!c.en_maraude;
    etat.points = (c.points || []).map((p) => ({ ...p, surnom: libelleAnonyme(p), description: '', besoinsOuverts: p.besoins || [] }));
    etat.attente = []; // ses saisies n'apparaissent pas sur la carte : son chef les valide d'abord
    etat.consignes = rConsignes.error ? [] : rConsignes.data;
    etat.kits = [];
    if (!rChefs.error) etat.chefs = rChefs.data || [];
    if (!rParametres.error) { retenirParametres(rParametres.data); appliquerFonctions(); }
    sobriete.signature = rSignature.error ? null : rSignature.data;
    sobriete.dernierComplet = Date.now();
    dessiner();
    majConsignes();
    majZones();
    if (manuel) toast('Carte à jour.');
    return true;
  } catch (err) {
    toast(`Carte non actualisée : ${messageErreur(err)}`, 'erreur');
    return false;
  }
}

/** Créneaux des maraudes du soir, en mots (« Centre 19:00 – 00:00 »). */
const maraudesDuSoir = () => { const soiree = soireeEnEvidence(); return soiree ? maraudesDu(soiree) : []; };
const creneauxDuSoir = () => maraudesDuSoir().map((m) => `${m.nom} : ${creneauEnMots(m)}`).join(' ; ');

function texteHorsMaraude() {
  const creneaux = creneauxDuSoir();
  return `Pas de maraude en cours : un équipier ne peut saisir que pendant la maraude${creneaux ? ` (${creneaux})` : ''}.`;
}

/** Chef choisi plus tôt dans la soirée (retenu jusqu'au lendemain midi). */
function chefRetenu() {
  try {
    const c = JSON.parse(localStorage.getItem(CLE_CHEF) || 'null');
    return c && c.soiree === debutSoiree().toISOString() ? c : null;
  } catch { return null; }
}

function retenirChef(id) {
  try {
    localStorage.setItem(CLE_CHEF, JSON.stringify({ id, nom: nomChef(id), soiree: debutSoiree().toISOString() }));
  } catch { /* non retenu : il sera redemandé */ }
}

function nomChef(id) {
  return etat.chefs?.find((c) => c.id === id)?.nom || (chefRetenu()?.id === id && chefRetenu().nom) || 'votre chef';
}

/** Équipier : « Chef de votre maraude » (choisi une fois par soirée, modifiable) ; sinon, l'admin peut saisir au nom d'un autre. */
const champAuteur = () => (etat.equipier ? champChef() : champAuNomDe());

function champChef() {
  const retenu = chefRetenu();
  const chefs = [...(etat.chefs || [])];
  if (retenu && !chefs.some((c) => c.id === retenu.id)) chefs.push({ id: retenu.id, nom: retenu.nom }); // sans réseau
  return el('div', { class: 'champ-chef' },
    el('label', { for: 'f-chef', text: 'Chef de votre maraude *' }),
    el('select', { id: 'f-chef', name: 'chef_id', required: true },
      el('option', { value: '', text: 'Choisir…' }),
      chefs.map((c) => el('option', { value: c.id, text: c.nom, selected: c.id === retenu?.id }))),
    el('p', { class: 'aide', text: 'Votre saisie lui est envoyée : il la vérifie sur sa carte, puis un administrateur. '
      + 'Elle n\'apparaîtra sur la carte qu\'après.' }));
}

async function soumettreEquipier(prop, bouton) {
  const chef = bouton.form?.elements.chef_id?.value;
  if (!chef) { toast('Choisissez le chef de votre maraude.', 'erreur'); bouton.form?.elements.chef_id?.focus(); return; }
  if (!etat.enMaraude) { toast(texteHorsMaraude(), 'erreur'); return; }
  retenirChef(chef);
  bouton.disabled = true;
  try {
    const res = await envoyerProposition({ ...prop, chef_id: chef });
    effacerBrouillon();
    retirerMarqueurTemp();
    fermerPanneau(true);
    majFile();
    montrerEnvoiAuChef(nomChef(chef), res.envoyee);
    if (navigator.onLine) charger(false, true);
  } catch (err) {
    toast(messageErreur(err), 'erreur');
    bouton.disabled = false;
  }
}

/** Grand bandeau, jusqu'à « OK » : la saisie est partie chez le chef, la carte ne change pas encore. */
function montrerEnvoiAuChef(nom, envoyee) {
  const b = $('bandeau-envoye');
  vider(b).append(
    el('strong', { class: 'titre-envoye', text: envoyee ? `✅ Envoyé à ${nom}` : '📵 Gardé sur le téléphone' }),
    el('p', { text: envoyee
      ? `Votre proposition a été envoyée au chef de votre maraude, ${nom}. Il doit la valider sur sa carte, puis un `
        + 'administrateur. La carte ne changera qu\'après : inutile de refaire la saisie.'
      : `Pas de réseau : votre proposition sera envoyée à ${nom}, le chef de votre maraude, dès le retour du réseau. `
        + 'La carte ne changera qu\'après sa validation.' }),
    el('p', { class: 'doux', text: 'Suivi : menu ☰ « Mes propositions ».' }),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', id: 'btn-envoye-ok', text: 'OK, compris', onclick: () => { b.hidden = true; } })));
  b.hidden = false;
}

/** Fiche vue par un équipier : catégories des besoins, adresse ; ni surnom, ni description, ni historique. */
function ficheEquipier(p) {
  const { cle, libelle } = etatPoint(p);
  const ouvert = etat.enMaraude;
  const besoins = [...(p.besoinsOuverts || [])].sort((a, b) => Number(b.urgent) - Number(a.urgent));
  ouvrirPanneau(el('div', { class: 'fiche-equipier' },
    el('h2', { text: p.surnom }),
    el('div', {}, el('span', { class: `etiquette ${cle}`, text: libelle }), ' ',
      el('small', { class: 'derniere-rencontre', text: p.vu_le ? `Dernière rencontre : ${dateRelative(p.vu_le)}`
        : 'Jamais rencontrée' }), distanceDeMoi(p)),
    blocIdentite({ adresse: p.adresse, arrondissement: p.arrondissement, nombre: p.nombre }),
    besoins.length > 0 && el('div', { class: 'bloc-a-prevoir' },
      el('h3', { text: '📋 Besoins en cours (à faire)' }),
      el('ul', { class: 'liste' }, besoins.map((b) => ligneBesoin(b, { aFaire: true,
        action: ouvert && el('div', { class: 'actions-besoin' },
          el('button', { type: 'button', class: 'secondaire petit', text: 'Marquer comme réglé',
            onclick: () => formulairePassage(p, { regles: [b.id] }) }),
          el('button', { type: 'button', class: 'secondaire petit', text: 'Personne absente',
            onclick: () => formulaireAbsence(p, { coches: [b.id] }) })) })))),
    el('p', { class: 'aide', text: 'Carte d\'équipier : le prénom, la description, l\'historique et le détail des besoins '
      + 'ne sont visibles que par les chefs de maraude.' }),
    !ouvert && el('p', { class: 'message info', text: texteHorsMaraude() }),
    el('div', { class: 'rangee-boutons' }, lienGoogleMaps(p.lat, p.lng),
      ouvert && el('button', { type: 'button', class: 'secondaire', text: 'Modifier', onclick: () => formulaireModification(p) })),
    ouvert && el('div', { class: 'rangee-boutons barre-bas' },
      el('button', { text: '✅ Passage', 'aria-label': 'Enregistrer un passage', onclick: () => formulairePassage(p) }),
      el('button', { text: '📋 Besoin', 'aria-label': 'Signaler un besoin', onclick: () => formulaireBesoin(p) }),
      el('button', { class: 'absente', text: '🚫 Personne absente', onclick: () => formulaireAbsence(p) }))));
}

/** Première ouverture : ce qu'est la carte d'un équipier (pour qu'une carte vide ne surprenne pas). */
function accueilEquipier() {
  let vu = false;
  try { vu = !!localStorage.getItem(CLE_ACCUEIL_EQUIPIER); } catch { /* ignore */ }
  if (!vu) ouvrirAccueilEquipier();
}

function ouvrirAccueilEquipier() {
  const point = (titre, ...textes) => el('section', { class: 'accueil-point' }, el('h3', { text: titre }),
    ...textes.map((t) => el('p', { text: t })));
  ouvrirPanneau(el('div', { class: 'accueil-equipier' },
    el('h2', { text: '👋 Bienvenue dans l\'équipe' }),
    el('p', { class: 'message info', text: maraudesDuSoir().length
      ? `${etat.enMaraude ? 'Maraude en cours' : 'Maraude de ce soir'} — ${creneauxDuSoir()}.`
      : 'Pas de maraude en ce moment : votre carte est vide, c\'est normal.' }),
    point('🗺️ Une carte volontairement réduite',
      'Vous êtes équipier : vous voyez seulement les personnes des zones entourées, celles des maraudes de ce soir, et '
      + 'seulement pendant la soirée. En dehors, la carte est vide.',
      'Pour protéger les personnes rencontrées, vous ne voyez ni leur prénom ou surnom, ni la description, ni '
      + 'l\'historique des passages, ni le détail des besoins (seulement : vêtements, soins, renseignements…). Une personne '
      + 'apparaît ainsi : « Personne — Homme, 26-45 ans ». Votre chef de maraude, lui, voit tout.'),
    point('✍️ Ce que vous pouvez faire, pendant la maraude',
      'Enregistrer un passage, signaler un besoin, marquer un besoin comme réglé, déclarer une personne absente, '
      + 'corriger l\'emplacement, l\'adresse, le sexe ou l\'âge, signaler une nouvelle personne ou un lieu habituel.',
      'Seulement pendant la maraude, aux heures prévues : pas de saisie après coup.'),
    point('👤 Chaque saisie passe par votre chef',
      'À votre première saisie de la soirée, choisissez le chef de votre maraude. Il reçoit votre saisie sur sa carte, la '
      + 'vérifie et la valide, puis un administrateur la valide à son tour.',
      'La carte ne change qu\'après : c\'est normal, ne refaites pas la saisie. Vous suivez vos saisies dans le menu ☰ '
      + '« Mes propositions » (refusées : avec le motif).'),
    el('h3', { text: 'Guides à télécharger' }),
    el('div', { class: 'liens-guides' }, guidesPour(etat.profil.role).map((g) => lienGuide(g, 'bouton secondaire'))),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', id: 'btn-accueil-compris', text: 'J\'ai compris', onclick: () => {
        try { localStorage.setItem(CLE_ACCUEIL_EQUIPIER, '1'); } catch { /* ignore */ }
        fermerPanneau(true);
      } }))));
}

/** Bandeau du bas pour l'équipier, à l'ouverture : maraudes du soir et pourquoi la carte est réduite (ou vide). */
function majBandeauEquipier() {
  const bandeau = $('bandeau-zones');
  const libre = $('bandeau-consignes').hidden && !etat.placement && $('bandeau-placement').hidden;
  if (bandeauZones.vu === 'equipier' || !libre) { bandeau.hidden = true; return; }
  const fermer = () => { bandeauZones.vu = 'equipier'; bandeau.hidden = true; };
  vider(bandeau).append(
    el('strong', { text: etat.maraudes.length ? titreMaraudes() : '🚐 Pas de maraude en ce moment' }),
    ...etat.maraudes.map((m) => el('div', { class: 'zone-ligne' }, puceMaraude(m),
      el('div', {}, el('strong', { text: m.nom }), ` · ${zonesEnMots(m)} · ${creneauEnMots(m)}`))),
    el('p', { class: 'texte-equipier', text: etat.maraudes.length
      ? '👥 Carte d\'équipier : seulement les personnes de ces zones, sans prénom ni description. Vos saisies vont '
        + `d'abord au chef de votre maraude.${etat.enMaraude ? '' : ' Saisies possibles seulement pendant la maraude.'}`
      : '👥 Carte d\'équipier : elle ne montre les personnes que pendant les maraudes, dans leurs zones. Vide en dehors : '
        + 'c\'est normal.' }),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', class: 'secondaire', text: 'En savoir plus', onclick: () => { fermer(); ouvrirAccueilEquipier(); } }),
      el('button', { type: 'button', id: 'btn-zones-ok', text: 'OK', onclick: fermer })));
  bandeau.hidden = false;
}

// ---------------------------------------------------------------------
// Chef de maraude : saisies de ses équipiers à valider. Un bandeau en haut de
// la carte ; « Voir et valider » ouvre le formulaire habituel, déjà rempli ;
// valider (corrigé ou non) l'envoie à l'administration ; refuser, avec un motif
// que l'équipier voit.
// ---------------------------------------------------------------------
function majBandeauChef() {
  const b = $('bandeau-chef');
  if (!b) return;
  const liste = etat.aValider || [];
  if (!liste.length || etat.placement || !$('bandeau-placement').hidden) { b.hidden = true; return; }
  const a = liste[0];
  vider(b).append(
    el('strong', { text: liste.length > 1 ? `👥 ${liste.length} saisies de vos équipiers à valider`
      : '👥 Une saisie de votre équipier à valider' }),
    el('p', {}, el('strong', { text: a.equipier }), ` propose : ${titreProposition(a)} (${dateRelative(a.propose_le)}). `
      + 'Vérifiez-la et validez-la : rien ne change sur la carte avant.'),
    el('div', { class: 'rangee-boutons' },
      el('button', { type: 'button', id: 'btn-voir-saisie', text: 'Voir et valider', onclick: () => ouvrirSaisieEquipier(a) })));
  b.hidden = false;
}

function ouvrirSaisieEquipier(a) {
  const tete = el('p', { class: 'message info saisie-equipier', text: `Saisie de votre équipier ${a.equipier}, `
    + `le ${dateComplete(a.propose_le)}. Vérifiez-la, corrigez-la si besoin, puis validez : elle partira ensuite à `
    + 'l\'administrateur. Refusez-la si elle est fausse (votre équipier verra le motif).' });
  const lieu = etat.points.find((x) => x.id === a.point_id) || (a.donnees?.lat != null && a.donnees);
  if (lieu) carte.setView([lieu.lat, lieu.lng], Math.max(carte.getZoom(), 17));
  if (!peutCorriger(a)) {
    // fiche plus sur la carte (partie, fusionnée…) : le résumé seulement
    ouvrirPanneau(el('div', {}, el('h2', { text: `À valider : ${titreProposition(a)}` }), tete,
      el('p', { text: resumeProposition(a) || '—' }),
      el('div', { class: 'rangee-boutons' },
        el('button', { type: 'button', text: '✅ Valider', onclick: (e) => validerTelle(a, e.currentTarget) }),
        boutonRefusChef(a))));
    return;
  }
  corrigerProposition(a, 'chef');
  const form = document.querySelector('#panneau form');
  if (!form) return;
  const titre = form.querySelector('h2');
  titre.textContent = titre.textContent.replace(/^Corriger : /, 'À valider : ');
  titre.after(tete);
  const envoi = form.querySelector('button[type=submit]');
  envoi.textContent = '✅ Valider';
  envoi.after(boutonRefusChef(a));
}

/** Valider sans rien changer (fiche plus sur la carte). */
async function validerTelle(a, bouton) {
  bouton.disabled = true;
  try {
    const { error } = await sb.rpc('valider_par_chef', { p_id: a.id, p_donnees: null });
    if (error) throw error;
    if (peutCoordonner(etat.profil.role)) {
      const r = await sb.rpc('valider_proposition', { p_id: a.id, p_commentaire: null });
      if (r.error) throw r.error;
    }
    toast('Validé.', 'ok');
    fermerPanneau(true);
    await charger(false, true);
  } catch (err) { toast(messageErreur(err), 'erreur'); bouton.disabled = false; }
}

const boutonRefusChef = (a) => el('button', { type: 'button', class: 'danger', id: 'btn-refuser-saisie', text: 'Refuser',
  onclick: async (e) => {
    const motif = prompt('Pourquoi refuser cette saisie ? (votre équipier verra ce motif)', '');
    if (motif === null) return;
    const bouton = e.currentTarget;
    bouton.disabled = true;
    const { error } = await sb.rpc('refuser_par_chef', { p_id: a.id, p_motif: motif });
    if (error) { toast(messageErreur(error), 'erreur'); bouton.disabled = false; return; }
    toast('Saisie refusée : votre équipier verra le motif.', 'ok');
    effacerBrouillon();
    retirerMarqueurTemp();
    fermerPanneau(true);
    await charger(false, true);
  } });

init();
