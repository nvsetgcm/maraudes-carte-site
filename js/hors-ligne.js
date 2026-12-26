// File d'attente hors ligne : si le réseau manque pendant la maraude, les
// saisies sont gardées sur le téléphone et envoyées automatiquement dès que
// la connexion revient. Chaque saisie a un identifiant unique, donc un envoi
// répété ne crée jamais de doublon.
//
// Une saisie refusée au retour du réseau (session expirée, compte désactivé…)
// n'est jamais supprimée : elle est rangée dans « Saisies non envoyées », d'où
// l'on peut la renvoyer, copier son contenu ou la supprimer.
import { sb, toast, messageErreur } from './commun.js';

const CLE = 'maraudes_file_attente';
const CLE_REFUS = 'maraudes_saisies_refusees';
let enCours = false;

const lire = (cle) => { try { return JSON.parse(localStorage.getItem(cle) || '[]'); } catch { return []; } };
const signaler = () => window.dispatchEvent(new CustomEvent('file-attente', { detail: fileAttente().length }));

export const fileAttente = () => lire(CLE);
export const saisiesRefusees = () => lire(CLE_REFUS);

function enregistrer(file) { localStorage.setItem(CLE, JSON.stringify(file)); signaler(); }
function enregistrerRefus(liste) { localStorage.setItem(CLE_REFUS, JSON.stringify(liste)); signaler(); }

/** Retire une saisie du téléphone (file d'attente ou saisies refusées). */
export function retirerSaisie(id) {
  enregistrer(fileAttente().filter((p) => p.id !== id));
  enregistrerRefus(saisiesRefusees().filter((p) => p.id !== id));
}

/**
 * Corrige le contenu d'une saisie gardée sur le téléphone (pas encore envoyée,
 * ou refusée). La date de la rencontre d'origine est gardée si la correction
 * n'en donne pas d'autre.
 */
export function corrigerSaisie(id, donnees, type = null) {
  const corriger = (p) => (p.id === id
    ? { ...p, ...(type ? { type } : {}), donnees: { fait_le: p.donnees?.fait_le, ...donnees } } : p);
  enregistrer(fileAttente().map(corriger));
  enregistrerRefus(saisiesRefusees().map(corriger));
}

/** À la déconnexion : rien ne reste sur le téléphone. */
export function effacerSaisies() {
  localStorage.removeItem(CLE);
  localStorage.removeItem(CLE_REFUS);
}

function estErreurReseau(err) {
  if (!err) return false;
  if (err instanceof TypeError) return true;
  // supabase-js renvoie une erreur sans code SQL quand le réseau échoue
  return !err.code && /fetch|network|load failed|timeout/i.test(err.message || '');
}

async function inserer(prop) {
  const { error } = await sb.from('propositions').insert({
    id: prop.id,
    type: prop.type,
    point_id: prop.point_id || null,
    // administrateur : saisie au nom d'un autre bénévole (vérifié par la base)
    ...(prop.propose_par ? { propose_par: prop.propose_par } : {}),
    // équipier : le chef de sa maraude, qui valide d'abord la saisie (vérifié par la base)
    ...(prop.chef_id ? { chef_id: prop.chef_id } : {}),
    // passage ou besoin noté sur une personne signalée, pas encore validée
    ...(prop.signalement_id ? { signalement_id: prop.signalement_id } : {}),
    donnees: prop.donnees,
  });
  if (error && error.code !== '23505') throw error; // 23505 = déjà reçue
}

/**
 * Envoi ; en cas de refus, la connexion est rafraîchie (elle a pu expirer
 * pendant une longue coupure) puis l'envoi est retenté une fois.
 */
async function insererAvecSession(prop) {
  try {
    await inserer(prop);
  } catch (err) {
    if (estErreurReseau(err)) throw err;
    const { error } = await sb.auth.refreshSession();
    if (error) throw err;
    await inserer(prop);
  }
}

/**
 * Saisie d'un administrateur (`auto_valider`) : validée dès son arrivée, comme
 * en ligne. Un échec de validation n'est pas grave : elle reste « à valider ».
 */
async function validerSiAdmin(prop) {
  if (!prop.auto_valider) return;
  try {
    const { error } = await sb.rpc('valider_proposition', { p_id: prop.id, p_commentaire: null });
    if (error) throw error;
  } catch (err) {
    toast(`Saisie envoyée, mais pas validée : ${messageErreur(err)} (à valider dans l'admin).`, 'erreur');
  }
}

/**
 * Envoie une proposition, ou la met en file d'attente si pas de réseau.
 * @returns {Promise<{envoyee: boolean, id: string}>}
 */
export async function envoyerProposition(prop) {
  prop = { ...prop, id: prop.id || crypto.randomUUID() };
  prop.donnees = { fait_le: new Date().toISOString(), ...prop.donnees };

  if (!navigator.onLine) {
    enregistrer([...fileAttente(), prop]);
    return { envoyee: false, id: prop.id };
  }
  try {
    await insererAvecSession(prop);
    return { envoyee: true, id: prop.id };
  } catch (err) {
    if (estErreurReseau(err)) {
      enregistrer([...fileAttente(), prop]);
      return { envoyee: false, id: prop.id };
    }
    throw err;
  }
}

/** Signalement saisi sans réseau : son adresse est cherchée au moment de l'envoi (IGN seulement). */
async function completerAdresse(prop) {
  const d = prop.donnees || {};
  if (prop.type !== 'nouveau_point' || d.adresse || !Number.isFinite(d.lat) || !Number.isFinite(d.lng)) return prop;
  try {
    const { adresseIgnDe } = await import('./lieux.js');
    const adresse = await adresseIgnDe(d.lat, d.lng);
    return adresse ? { ...prop, donnees: { ...d, adresse } } : prop;
  } catch { return prop; }
}

/** Tente d'envoyer tout ce qui attend. Retourne le nombre envoyé. */
export async function synchroniser() {
  if (enCours || !navigator.onLine) return 0;
  const file = fileAttente();
  if (!file.length) return 0;
  enCours = true;
  let envoyes = 0;
  const reste = [];
  const refus = [];
  try {
    for (const saisie of file) {
      const prop = await completerAdresse(saisie);
      try {
        await insererAvecSession(prop);
        envoyes++;
        await validerSiAdmin(prop);
      } catch (err) {
        if (estErreurReseau(err)) { reste.push(saisie); continue; }
        // refus définitif : la saisie est gardée de côté, jamais supprimée
        refus.push({ ...prop, erreur: messageErreur(err), refusee_le: new Date().toISOString() });
      }
    }
  } finally {
    // une saisie ajoutée pendant l'envoi reste dans la file
    const envoyees = new Set(file.map((p) => p.id));
    enregistrer([...reste, ...fileAttente().filter((p) => !envoyees.has(p.id))]);
    if (refus.length) enregistrerRefus([...saisiesRefusees(), ...refus]);
    enCours = false;
  }
  if (refus.length) {
    const motif = refus[0].erreur.replace(/\.+$/, '');
    toast(refus.length > 1
      ? `${refus.length} saisies n'ont pas pu être envoyées : ${motif}. Elles restent sur le téléphone, dans « Mes propositions ».`
      : `Une saisie n'a pas pu être envoyée : ${motif}. Elle reste sur le téléphone, dans « Mes propositions ».`, 'erreur');
  }
  if (envoyes) toast(envoyes > 1 ? `${envoyes} saisies hors ligne envoyées.` : 'Saisie hors ligne envoyée.', 'ok');
  return envoyes;
}

/**
 * Renvoie une saisie refusée. Pas de réseau : elle repart dans la file
 * d'attente. Nouveau refus : elle reste de côté avec le nouveau motif.
 * @returns {Promise<'envoyee'|'en_attente'|'refusee'>}
 */
export async function renvoyerSaisie(id) {
  const prop = saisiesRefusees().find((p) => p.id === id);
  if (!prop) return 'envoyee';
  const { erreur, refusee_le, ...saisie } = prop;
  try {
    if (!navigator.onLine) throw new TypeError('hors ligne');
    await insererAvecSession(saisie);
    enregistrerRefus(saisiesRefusees().filter((p) => p.id !== id));
    await validerSiAdmin(saisie);
    return 'envoyee';
  } catch (err) {
    if (estErreurReseau(err)) {
      enregistrerRefus(saisiesRefusees().filter((p) => p.id !== id));
      enregistrer([...fileAttente(), saisie]);
      return 'en_attente';
    }
    enregistrerRefus(saisiesRefusees().map((p) => (p.id === id ? { ...p, erreur: messageErreur(err), refusee_le: new Date().toISOString() } : p)));
    throw err;
  }
}

/** Démarre la synchronisation automatique. */
export function demarrerSynchro(apresEnvoi) {
  const lancer = async () => { if (await synchroniser()) apresEnvoi?.(); };
  window.addEventListener('online', lancer);
  setInterval(lancer, 30000);
  lancer();
  return lancer;
}
