// Page de connexion / inscription / mot de passe oublié.
import {
  CONFIG, sb, configOk, sessionEtProfil, pageAccueilPour, messageErreur, enregistrerServiceWorker, el,
  CLE_APRES_CONNEXION, LIEN_FICHE, ROLES_CARTE, CLE_DECONNECTE, brancherErreurs,
} from './commun.js';

const $ = (id) => document.getElementById(id);
const VUES = ['vue-config', 'vue-connexion', 'vue-inscription', 'vue-oubli', 'vue-nouveau-mdp', 'vue-attente'];

function afficher(vue) {
  VUES.forEach((v) => { $(v).hidden = v !== vue; });
}

function message(texte, type = 'info') {
  const m = $('message');
  m.hidden = !texte;
  m.className = `message ${type}`;
  m.textContent = texte || '';
}

async function occupe(form, fn) {
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try { await fn(); } catch (err) { message(messageErreur(err), 'erreur'); } finally { btn.disabled = false; }
}

// ---------------------------------------------------------------------
// Lien d'invitation (…/index.html#invitation=<jeton>) : le compte créé avec ce
// lien est activé directement. Le jeton est retiré de l'adresse aussitôt et
// gardé le temps de la visite seulement.
// ---------------------------------------------------------------------
const CLE_INVITATION = 'maraudes_invitation';

function lireInvitation() {
  const m = location.hash.match(/^#invitation=([0-9a-f]{64})$/);
  if (m) {
    try { sessionStorage.setItem(CLE_INVITATION, m[1]); } catch { /* ignore */ }
    history.replaceState(null, '', location.pathname + location.search);
  }
  try { return sessionStorage.getItem(CLE_INVITATION); } catch { return null; }
}

/** Bandeau « invitation » si un lien d'invitation a été ouvert ; vrai dans ce cas. */
function montrerInvitation() {
  if (!lireInvitation()) return false;
  $('bandeau-invitation').hidden = false;
  $('texte-inscription').hidden = true; // « devra être activé par un administrateur » : pas avec une invitation
  // le rôle est donné par l'invitation : pas de question
  $('i-role-bloc').hidden = true;
  $('i-role-bloc').disabled = true;
  return true;
}

function oublierInvitation() {
  try { sessionStorage.removeItem(CLE_INVITATION); } catch { /* ignore */ }
  $('bandeau-invitation').hidden = true;
}

/** Compte déjà créé, encore « en attente », qui ouvre un lien d'invitation. */
async function utiliserInvitation(jeton) {
  const { error } = await sb.rpc('utiliser_invitation', { p_jeton: jeton });
  oublierInvitation();
  if (error) { message(messageErreur(error), 'erreur'); return false; }
  return true;
}

async function aiguiller() {
  let res = await sessionEtProfil();
  if (!res) { afficher(lireInvitation() ? 'vue-inscription' : 'vue-connexion'); return; }
  const jeton = lireInvitation();
  if (res.profil?.role === 'en_attente' && jeton && await utiliserInvitation(jeton)) res = await sessionEtProfil();
  const role = res.profil?.role;
  if (ROLES_CARTE.includes(role)) {
    // lien vers une fiche reçu avant de se connecter : on y va directement
    let suite = null;
    try { suite = sessionStorage.getItem(CLE_APRES_CONNEXION); sessionStorage.removeItem(CLE_APRES_CONNEXION); } catch { /* ignore */ }
    location.replace(suite && LIEN_FICHE.test(suite) ? suite : pageAccueilPour(role));
    return;
  }
  afficher('vue-attente');
  $('texte-attente').textContent = role === 'desactive'
    ? 'Ce compte a été désactivé. Contactez un administrateur de l\'association.'
    : 'Votre compte est bien créé. Un administrateur doit maintenant l\'activer : '
      + 'prévenez-le, puis touchez « Vérifier à nouveau ».';
}

/** Case « Afficher le mot de passe » sous chaque champ mot de passe (moins de fautes de frappe). */
function boutonsAfficherMotDePasse() {
  document.querySelectorAll('input[type=password]').forEach((champ) => {
    const caseAfficher = el('input', { type: 'checkbox', onchange: (e) => { champ.type = e.target.checked ? 'text' : 'password'; } });
    champ.after(el('label', { class: 'inline afficher-mdp' }, caseAfficher, 'Afficher le mot de passe'));
  });
}

async function init() {
  brancherErreurs('connexion');
  document.title = `Connexion — ${CONFIG.nomAssociation}`;
  boutonsAfficherMotDePasse();
  $('titre').textContent = CONFIG.nomAssociation;
  enregistrerServiceWorker();

  if (!configOk) { afficher('vue-config'); return; }

  let deconnecte = false;
  try { deconnecte = sessionStorage.getItem(CLE_DECONNECTE) === '1'; sessionStorage.removeItem(CLE_DECONNECTE); } catch { /* ignore */ }
  if (deconnecte) {
    message('Cet appareil a été déconnecté par un administrateur et tout ce qu\'il contenait a été effacé. '
      + 'Reconnectez-vous avec votre mot de passe (« Mot de passe oublié » pour en choisir un nouveau).', 'erreur');
  }
  montrerInvitation();
  // lien d'invitation ouvert alors que cette page est déjà affichée
  window.addEventListener('hashchange', () => { if (montrerInvitation()) aiguiller(); });

  document.querySelectorAll('[data-vue]').forEach((b) =>
    b.addEventListener('click', () => { message(''); afficher(b.dataset.vue); }));

  // Lien « mot de passe oublié » reçu par e-mail
  sb.auth.onAuthStateChange((evt) => {
    if (evt === 'PASSWORD_RECOVERY') { message('Choisissez votre nouveau mot de passe.'); afficher('vue-nouveau-mdp'); }
  });

  $('vue-connexion').addEventListener('submit', (e) => {
    e.preventDefault();
    occupe(e.target, async () => {
      const { error } = await sb.auth.signInWithPassword({
        email: $('c-email').value.trim(),
        password: $('c-mdp').value,
      });
      if (error) throw error;
      message('');
      await aiguiller();
    });
  });

  $('vue-inscription').addEventListener('submit', (e) => {
    e.preventDefault();
    occupe(e.target, async () => {
      const invitation = lireInvitation();
      const prenom = $('i-prenom').value.trim();
      const nom = $('i-nom').value.trim();
      if (!prenom || !nom) { message('Indiquez votre prénom et votre nom.', 'erreur'); return; }
      // rôle demandé (pas avec une invitation) : l'administrateur le voit en activant le compte
      const roleDemande = invitation ? null : e.target.querySelector('input[name=role_demande]:checked')?.value || null;
      const { data, error } = await sb.auth.signUp({
        email: $('i-email').value.trim(),
        password: $('i-mdp').value,
        options: {
          // lien d'invitation : la base active le compte dès sa création
          data: { prenom, nom, nom_affiche: `${prenom} ${nom}`, ...(invitation ? { invitation } : {}),
            ...(roleDemande ? { role_demande: roleDemande } : {}) },
          emailRedirectTo: location.origin + location.pathname,
        },
      });
      if (error) throw error;
      if (invitation) oublierInvitation();
      if (!data.session) {
        // avec une invitation, la base a activé le compte (si le lien était encore valable) : on le verra à la connexion
        message(invitation
          ? 'Compte créé. Confirmez votre adresse en cliquant sur le lien reçu par e-mail, puis connectez-vous.'
          : 'Compte créé. Confirmez votre adresse en cliquant sur le lien reçu par e-mail, '
            + 'puis attendez l\'activation par un administrateur.', 'ok');
        afficher('vue-connexion');
      } else {
        await aiguiller();
      }
    });
  });

  $('vue-oubli').addEventListener('submit', (e) => {
    e.preventDefault();
    occupe(e.target, async () => {
      const { error } = await sb.auth.resetPasswordForEmail($('o-email').value.trim(), {
        redirectTo: location.origin + location.pathname,
      });
      if (error) throw error;
      message('Si un compte existe pour cette adresse, un e-mail vient d\'être envoyé.', 'ok');
      afficher('vue-connexion');
    });
  });

  $('vue-nouveau-mdp').addEventListener('submit', (e) => {
    e.preventDefault();
    occupe(e.target, async () => {
      const { error } = await sb.auth.updateUser({ password: $('n-mdp').value });
      if (error) throw error;
      message('Mot de passe modifié.', 'ok');
      await aiguiller();
    });
  });

  $('btn-reverifier').addEventListener('click', () => aiguiller());
  $('btn-deconnexion').addEventListener('click', async () => {
    await sb.auth.signOut();
    message('');
    afficher('vue-connexion');
  });

  if (location.hash.includes('type=recovery')) return; // laisse onAuthStateChange gérer
  await aiguiller();
}

init();
