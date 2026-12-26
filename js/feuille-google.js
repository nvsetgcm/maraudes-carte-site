// Onglet Sauvegarde : choix d'un onglet dans une feuille Google, le même pour la main courante (admin.js) et le
// compte rendu de maraude (compte-rendu.js). Chargé avec import() seulement quand un administrateur en a besoin.
import { el, vider } from './commun.js';

const NOUVEL_ONGLET = '*nouveau*'; // « * » est interdit par Google dans un nom d'onglet
export const DABORD = 'Touchez « Chercher les onglets »';

/**
 * Liste des onglets (« ＋ Nouvel onglet… » compris) et place pour un message dessous.
 * `surChoix(nom)` : onglet choisi dans la liste, ou nom nouveau validé.
 * attendre(texte) : visible mais pas encore utilisable ; proposer(onglets, nom) : remplit la liste (nom absent de la
 * liste = nouvel onglet déjà nommé) ; nom() : nom choisi, '' sinon ; dire(…) : remplace le message.
 */
export function choixOnglet({ id, titre, placeholder, surChoix }) {
  const message = el('div', { 'aria-live': 'polite' });
  const champ = el('input', { type: 'text', id: `${id}-nouveau`, maxlength: '100', autocomplete: 'off', placeholder,
    onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); valider(); } } });
  const valider = () => { if (champ.value.trim()) surChoix(champ.value.trim()); else champ.focus(); };
  const nouveau = el('div', { hidden: true }, el('label', { for: `${id}-nouveau`, text: 'Nom du nouvel onglet' }), champ,
    el('div', { class: 'rangee-boutons' }, el('button', { type: 'button', class: 'secondaire', text: 'Vérifier ce nom', onclick: valider })));
  const liste = el('select', { id, onchange: () => {
    vider(message);
    nouveau.hidden = liste.value !== NOUVEL_ONGLET;
    if (!nouveau.hidden) champ.focus();
    else if (liste.value) surChoix(liste.value);
  } });
  const choix = {
    zone: el('div', {}, el('label', { for: id, text: titre }), liste, nouveau, message),
    attendre(texte = DABORD) {
      vider(liste).append(el('option', { value: '', text: texte }));
      liste.disabled = true;
      nouveau.hidden = true;
      vider(message);
    },
    proposer(onglets, nom) {
      vider(liste).append(el('option', { value: '', text: 'Choisir…' }), ...onglets.map((o) => el('option', { value: o, text: o })),
        el('option', { value: NOUVEL_ONGLET, text: '＋ Nouvel onglet…' }));
      liste.disabled = false;
      const inconnu = !!nom && !onglets.includes(nom);
      liste.value = inconnu ? NOUVEL_ONGLET : nom || '';
      champ.value = inconnu ? nom : '';
      nouveau.hidden = !inconnu;
    },
    nom: () => (liste.value === NOUVEL_ONGLET ? champ.value.trim() : liste.value),
    dire: (...contenu) => vider(message).append(...contenu),
  };
  choix.attendre();
  return choix;
}

/** « ✓ Relié à… » suivi du lien vers la feuille. */
export const dejaRelie = (texte, lien) => el('p', { class: 'message ok' }, `✓ ${texte} `,
  el('a', { href: lien, target: '_blank', rel: 'noopener noreferrer', text: 'Ouvrir la feuille' }));
