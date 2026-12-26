// Tout modifier depuis la carte (administrateur) : passages, besoins, règlements, saisies en
// attente, fiches, personnes parties. Chargé par carte.js seulement quand on s'en sert.
import {
  sb, el, vider, toast, messageErreur, dateRelative, DONS, TYPES_PASSAGE, CATEGORIES_BESOIN, ARRONDISSEMENTS,
  auteursPossibles, nb, jourLisible, motsRecherche, trierRecherche,
} from './commun.js';
import { PARAMETRES, colonnesAjoutees } from './parametres.js';
import { distanceEntre, texteDistance, deplacementEnMots, DEPLACEMENT_LOIN } from './carte-base.js';
import {
  ouvrirPanneau, fermerPanneau, abandonnerSaisie, lireFormulaire, jourLocal, heureLocale, champsColonnes, lireColonnes, ligneBesoin,
} from './ui.js';

const nomDe = (p) => p?.surnom || 'Sans surnom';
const quandExact = (le) => `le ${jourLisible(le)} à ${heureLocale(new Date(le))}`;
const texteBesoin = (b) => `${CATEGORIES_BESOIN[b.categorie] || b.categorie}${b.precisions ? ` — ${b.precisions}` : ''}`;

/** `ctx` : ce que carte.js prête (état, rechargement, fiches, placement…). */
export function creerEdition(ctx) {
  const { etat, charger, fichePoint, ficheAttente, nomCompte, demarrerPlacement, lignePassage, boutonModifier } = ctx;

  const pointDe = (id) => etat.points.find((x) => x.id === id);
  const lignePassageTexte = (x) => [
    `${TYPES_PASSAGE[x.type] || x.type}${(x.dons || []).length ? ` : ${x.dons.map((c) => DONS[c] || c).join(', ')}` : ''}${x.nombre > 1 && x.type !== 'absent' ? `, ${x.nombre} personnes` : ''}`,
    ` — ${quandExact(x.fait_le)}, ${nomCompte(x.fait_par) || 'compte inconnu'}`, x.note ? ` (${x.note})` : ''].join('');

  /** Tout relire, puis rouvrir la fiche de la personne (si elle est encore sur la carte). */
  async function terminer(message, pointId = null) {
    fermerPanneau(true);
    await charger(false, true);
    const p = pointId && pointDe(pointId);
    if (p) fichePoint(p);
    toast(message, 'ok'); // après la fiche : l'ouvrir efface les messages de l'écran précédent
  }

  /** Appel à la base ; vrai s'il a réussi (sinon le message est affiché). */
  async function appeler(nom, arguments_) {
    const { error } = await sb.rpc(nom, arguments_);
    if (!error) return true;
    toast(/could not find|schema cache/i.test(error.message || '')
      ? 'Disponible après la mise à jour de la base.' : messageErreur(error), 'erreur');
    return false;
  }

  /** Formulaire de ces actions : titre, contenu, boutons ; `action(valeurs, form)` au toucher du bouton. */
  function dialogue({ titre, contenu, bouton, danger = false, retour, action }) {
    const form = el('form', { class: 'formulaire-edition', 'data-saisie': '' },
      el('h2', { text: titre }), contenu,
      el('div', { class: 'rangee-boutons' },
        el('button', { type: 'submit', class: danger ? 'danger' : 'succes', text: bouton }),
        el('button', { type: 'button', class: 'secondaire', text: retour ? 'Retour' : 'Annuler',
          onclick: () => { if (!abandonnerSaisie()) return; if (retour) retour(); else fermerPanneau(true); } })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const envoi = form.querySelector('button[type=submit]');
      envoi.disabled = true;
      try { await action(lireFormulaire(form), form); } finally { envoi.disabled = false; }
    });
    ouvrirPanneau(form);
    return form;
  }

  const optionsComptes = (choisi) => auteursPossibles(etat.comptes, { desactives: true })
    .map((c) => el('option', { value: c.id, selected: c.id === choisi, text: c.texte }));

  /** Retour à la fiche de la personne. */
  const retourFiche = (pointId) => { const p = pointDe(pointId); return p ? () => fichePoint(p) : null; };

  /** Choisir une autre personne de la carte : les plus proches d'abord, ou une recherche. */
  function champPersonne(depuis, sauf) {
    const recherche = el('input', { type: 'search', class: 'recherche-personne', placeholder: 'Chercher (surnom, adresse…)',
      'aria-label': 'Chercher la bonne personne', autocomplete: 'off' });
    const liste = el('div', { class: 'choix-personne' });
    const proches = etat.points.filter((x) => x.id !== sauf)
      .map((x) => ({ x, d: distanceEntre(depuis, x) })).sort((a, b) => a.d - b.d);
    let choisie = '';
    const remplir = () => {
      choisie = liste.querySelector('input:checked')?.value || choisie;
      const mots = motsRecherche(recherche.value);
      const candidats = (mots.length ? trierRecherche(proches, mots, (c) => c.x) : proches).slice(0, 8);
      const garde = proches.find((c) => c.x.id === choisie);
      if (garde && !candidats.includes(garde)) candidats.unshift(garde);
      vider(liste);
      if (!candidats.length) liste.append(el('p', { class: 'vide', text: 'Aucune personne trouvée.' }));
      for (const { x, d } of candidats) {
        liste.append(el('label', { class: 'inline' },
          el('input', { type: 'radio', name: 'personne', value: x.id, required: true, checked: x.id === choisie }),
          el('span', {}, el('strong', { text: nomDe(x) }), el('br'),
            el('small', { text: [x.adresse || ARRONDISSEMENTS[x.arrondissement], `à ${texteDistance(d)}`].filter(Boolean).join(' · ') }))));
      }
    };
    recherche.addEventListener('input', remplir);
    recherche.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    remplir();
    return el('fieldset', {}, el('legend', { text: 'Quelle personne ? *' }), recherche, liste);
  }

  // -------------------------------------------------------------------
  // Règlement d'un besoin
  // -------------------------------------------------------------------

  /** Réglé lors de quel passage déjà noté, ou sans passage (qui, quand) ; ou remis « à faire ». */
  async function reglement(b) {
    const { data: passages, error } = await sb.from('passages').select('id, type, dons, note, nombre, fait_le, fait_par')
      .eq('point_id', b.point_id).gte('fait_le', b.signale_le).order('fait_le', { ascending: false }).limit(40);
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    const rencontres = (passages || []).filter((x) => x.type !== 'absent');
    const regle = b.statut === 'regle';
    const quand = new Date(regle && b.regle_le ? b.regle_le : Date.now());
    const actuel = regle ? b.regle_passage_id || 'sans' : null;
    const choix = (valeur, texte) => el('label', { class: 'inline choix-reglement' },
      el('input', { type: 'radio', name: 'lors', value: valeur, required: true, checked: valeur === actuel }), texte);
    const sansPassage = el('div', { class: 'qui-a-regle', hidden: actuel !== 'sans' },
      el('label', { for: 'ed-par', text: 'Qui l\'a réglé ?' }),
      el('select', { id: 'ed-par', name: 'par' }, optionsComptes(regle ? b.regle_par : etat.profil.id)),
      el('label', { for: 'ed-jour', text: 'Quand ?' }),
      el('div', { class: 'ligne-date-heure' },
        el('input', { type: 'date', id: 'ed-jour', name: 'jour', value: jourLocal(quand), max: jourLocal(new Date()), required: true }),
        el('input', { type: 'time', name: 'heure', value: heureLocale(quand), required: true, 'aria-label': 'Heure' })));
    const form = dialogue({
      titre: regle ? 'Corriger le règlement' : 'Réglé lors d\'un passage déjà noté', bouton: 'Enregistrer', retour: retourFiche(b.point_id),
      contenu: [
        el('p', { class: 'besoin-a-regler', text: texteBesoin(b) }),
        el('p', { class: 'aide', text: `Signalé ${quandExact(b.signale_le)}. Passages notés depuis, avec la personne présente :` }),
        el('fieldset', {}, el('legend', { text: 'Ce besoin a été réglé…' }),
          rencontres.map((x) => choix(x.id, lignePassageTexte(x))),
          choix('sans', 'Sans passage (partenaire, appel, information reçue…)'),
          b.statut !== 'a_faire' && choix('a_faire', '↺ Il n\'est pas réglé : le remettre à faire')),
        !rencontres.length && el('p', { class: 'aide', text: 'Aucun passage depuis le signalement de ce besoin.' }),
        sansPassage],
      action: async (v) => {
        const args = { p_besoin: b.id, p_statut: v.lors === 'a_faire' ? 'a_faire' : 'regle', p_passage: null, p_par: null, p_quand: null };
        if (v.lors === 'sans') {
          // la minute affichée : la même date garde ses secondes
          const change = v.jour !== jourLocal(quand) || v.heure !== heureLocale(quand);
          const le = change ? new Date(`${v.jour}T${v.heure}`) : quand;
          if (Number.isNaN(le.getTime()) || le > new Date()) { toast('Date illisible ou dans le futur.', 'erreur'); return; }
          args.p_par = v.par;
          args.p_quand = le.toISOString();
        } else if (v.lors !== 'a_faire') args.p_passage = v.lors;
        if (await appeler('corriger_reglement', args)) {
          await terminer(v.lors === 'a_faire' ? 'Besoin remis à faire.' : 'Règlement enregistré.', b.point_id);
        }
      },
    });
    form.addEventListener('change', () => { sansPassage.hidden = form.elements.lors.value !== 'sans'; });
  }

  async function rouvrir(b) {
    if (!confirm(`Remettre ce besoin « à faire » ?\n\n${texteBesoin(b)}`)) return;
    if (await appeler('corriger_reglement', { p_besoin: b.id, p_statut: 'a_faire' })) await terminer('Besoin remis à faire.', b.point_id);
  }

  /** Un passage déjà noté : cocher les besoins qu'il a réglés (le chef a oublié de le faire). */
  async function besoinsRegles(x) {
    const { data, error } = await sb.from('besoins')
      .select('id, point_id, categorie, precisions, urgent, statut, signale_le, regle_le, regle_passage_id')
      .eq('point_id', x.point_id).in('statut', ['a_faire', 'regle']).lte('signale_le', x.fait_le).order('signale_le');
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    if (!data.length) { toast('Aucun besoin n\'avait été signalé avant ce passage.'); return; }
    const parLui = (b) => b.regle_passage_id === x.id;
    dialogue({
      titre: 'Besoins réglés par ce passage', bouton: 'Enregistrer', retour: retourFiche(x.point_id),
      contenu: [
        el('p', { text: lignePassageTexte(x) }),
        el('p', { class: 'aide', text: 'Cochez les besoins que ce passage a réglés : ils passent « réglés », à sa date et au nom du bénévole. '
          + 'Décochez : le besoin redevient à faire.' }),
        el('fieldset', { class: 'besoins-du-passage' }, el('legend', { text: 'Besoins signalés avant ce passage' }),
          data.map((b) => el('label', { class: 'inline' },
            el('input', { type: 'checkbox', name: 'regles', value: b.id, checked: parLui(b) }),
            `${texteBesoin(b)}${b.statut === 'regle' && !parLui(b) ? ` (déjà réglé le ${jourLisible(b.regle_le)}, autrement)` : ''}`)))],
      action: async (_v, form) => {
        const coches = new Set([...form.querySelectorAll('input[name=regles]:checked')].map((c) => c.value));
        const changes = data.filter((b) => coches.has(b.id) !== parLui(b));
        if (!changes.length) { toast('Rien n\'a été changé.'); return; }
        for (const b of changes) {
          const ok = await appeler('corriger_reglement', coches.has(b.id)
            ? { p_besoin: b.id, p_statut: 'regle', p_passage: x.id } : { p_besoin: b.id, p_statut: 'a_faire' });
          if (!ok) { await charger(false, true); return; }
        }
        await terminer('Besoins mis à jour.', x.point_id);
      },
    });
  }

  // -------------------------------------------------------------------
  // Passages
  // -------------------------------------------------------------------

  function ajouterBesoin(x) {
    dialogue({
      titre: 'Ajouter un besoin oublié', bouton: 'Ajouter le besoin', retour: retourFiche(x.point_id),
      contenu: [
        el('p', { text: lignePassageTexte(x) }),
        el('p', { class: 'aide', text: 'Le besoin prend la date et le bénévole de ce passage. Il apparaît « à faire » et dans la main courante.' }),
        el('label', { for: 'ed-categorie', text: 'Catégorie' }),
        el('select', { id: 'ed-categorie', name: 'categorie' }, Object.entries(CATEGORIES_BESOIN).map(([c, lib]) => el('option', { value: c, text: lib }))),
        el('label', { for: 'ed-precisions', text: 'Précisions : que faut-il faire ? *' }),
        el('textarea', { id: 'ed-precisions', name: 'precisions', maxlength: 500, required: true }),
        el('label', { class: 'inline' }, el('input', { type: 'checkbox', name: 'urgent' }), 'Urgent')],
      action: async (v) => {
        if (!(v.precisions || '').trim()) { toast('Précisez le besoin : que faut-il faire ?', 'erreur'); return; }
        if (await appeler('ajouter_besoin', { p_passage: x.id, p_categorie: v.categorie, p_precisions: v.precisions.trim(), p_urgent: !!v.urgent })) {
          await terminer('Besoin ajouté.', x.point_id);
        }
      },
    });
  }

  function supprimerPassage(x, prop) {
    const signale = (prop?.donnees?.besoins_nouveaux || []).length;
    const radio = (nom, valeur, titre, texte, coche = false) => el('label', { class: 'inline choix-suppression' },
      el('input', { type: 'radio', name: nom, value: valeur, required: true, checked: coche }),
      el('span', {}, el('strong', { text: titre }), el('br'), texte));
    dialogue({
      titre: 'Supprimer ce passage', bouton: '🗑 Supprimer', danger: true, retour: retourFiche(x.point_id),
      contenu: [
        el('p', { text: lignePassageTexte(x) }),
        signale > 0 && el('fieldset', {}, el('legend', { text: 'Que faut-il supprimer ? *' }),
          radio('quoi', 'passage', 'Seulement le passage', `Personne n'a été rencontré ce jour-là. ${signale > 1 ? 'Les besoins signalés' : 'Le besoin signalé'} avec lui reste${signale > 1 ? 'nt' : ''}.`),
          radio('quoi', 'tout', 'Tout : erreur, essai ou doublon', `Le passage et ${signale > 1 ? 'les besoins signalés' : 'le besoin signalé'} avec lui.`)),
        x.type !== 'absent' && el('fieldset', { class: 'besoins-du-passage' }, el('legend', { text: 'Les besoins qu\'il avait réglés, s\'il y en a' }),
          radio('regles', 'rouvrir', 'Redeviennent à faire', 'Ils n\'ont pas été réglés.', true),
          radio('regles', 'garder', 'Restent réglés', 'Sans passage.')),
        x.type === 'absent' && el('p', { class: 'aide', text: 'Les besoins clos par cette absence redeviennent à faire.' }),
        el('p', { class: 'aide', text: 'Restaurable pendant 30 jours : administration, onglet Données, Corbeille.' })],
      action: async (v) => {
        const ok = v.quoi === 'tout'
          ? await toutSupprimer(x, prop, v.regles) : await appeler('supprimer_passage', { p_passage: x.id, p_rouvrir: v.regles !== 'garder' });
        if (ok) await terminer('Passage supprimé (corbeille, 30 jours).', x.point_id);
      },
    });
  }

  /** Le passage et ses signalements ; les besoins qu'il avait réglés suivent le choix fait. */
  async function toutSupprimer(x, prop, regles) {
    if (regles !== 'garder') {
      const { data, error } = await sb.from('besoins').select('id, proposition_id').eq('regle_passage_id', x.id);
      if (error) { toast(messageErreur(error), 'erreur'); return false; }
      for (const b of data) {
        if (b.proposition_id !== prop.id && !await appeler('corriger_reglement', { p_besoin: b.id, p_statut: 'a_faire' })) return false;
      }
    }
    return appeler('supprimer_signalement', { p_id: prop.id, p_garder_passage: false });
  }

  async function fusionnerPassages(x) {
    const { data, error } = await sb.from('passages').select('id, type, dons, note, nombre, fait_le, fait_par').eq('point_id', x.point_id)
      .order('fait_le', { ascending: false }).limit(40);
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    const autres = data.filter((y) => y.id !== x.id && y.type !== 'absent');
    if (!autres.length) { toast('Aucun autre passage à fusionner.'); return; }
    dialogue({
      titre: 'Fusionner deux passages', bouton: 'Fusionner', retour: retourFiche(x.point_id),
      contenu: [
        el('p', { class: 'aide', text: 'La même rencontre notée deux fois : il n\'en reste qu\'une, avec les dons, les notes et les besoins réglés des deux.' }),
        el('p', {}, el('strong', { text: 'Ce passage : ' }), lignePassageTexte(x)),
        el('fieldset', {}, el('legend', { text: 'C\'est la même rencontre que… *' }),
          autres.map((y) => el('label', { class: 'inline' }, el('input', { type: 'radio', name: 'autre', value: y.id, required: true }), lignePassageTexte(y)))),
        el('fieldset', {}, el('legend', { text: 'Quelle date et quel bénévole garder ? *' }),
          el('label', { class: 'inline' }, el('input', { type: 'radio', name: 'garder', value: 'celui-ci', required: true }), 'Ceux de ce passage'),
          el('label', { class: 'inline' }, el('input', { type: 'radio', name: 'garder', value: 'autre' }), 'Ceux de l\'autre'))],
      action: async (v) => {
        const [garde, doublon] = v.garder === 'autre' ? [v.autre, x.id] : [x.id, v.autre];
        if (await appeler('fusionner_passages', { p_garde: garde, p_doublon: doublon })) await terminer('Les deux passages n\'en font plus qu\'un.', x.point_id);
      },
    });
  }

  function deplacerPassage(x) {
    const depuis = pointDe(x.point_id);
    if (!depuis) { toast('Cette personne n\'est plus sur la carte.', 'erreur'); return; }
    dialogue({
      titre: 'Mettre ce passage sur une autre personne', bouton: 'Déplacer', retour: retourFiche(x.point_id),
      contenu: [
        el('p', { text: lignePassageTexte(x) }),
        el('p', { class: 'aide', text: `Noté sur « ${nomDe(depuis)} » par erreur ? Les besoins signalés avec lui suivent. `
          + `Les besoins de « ${nomDe(depuis)} » qu'il avait réglés redeviennent à faire.` }),
        champPersonne(depuis, x.point_id)],
      action: async (v) => {
        if (await appeler('deplacer_passage', { p_passage: x.id, p_point: v.personne })) await terminer('Passage déplacé.', v.personne);
      },
    });
  }

  // -------------------------------------------------------------------
  // Besoins
  // -------------------------------------------------------------------

  function suivi(b) {
    dialogue({
      titre: 'Suivi du besoin', bouton: 'Enregistrer', retour: retourFiche(b.point_id),
      contenu: [
        el('p', { class: 'besoin-a-regler', text: texteBesoin(b) }),
        el('label', { class: 'inline' }, el('input', { type: 'checkbox', name: 'en_cours', checked: !!b.en_cours_le }),
          '▶ En cours : transmis, ou pris en charge par quelqu\'un'),
        el('label', { for: 'ed-responsable', text: 'Responsable' }),
        el('select', { id: 'ed-responsable', name: 'responsable' }, el('option', { value: '', text: 'Personne pour le moment' }), optionsComptes(b.responsable)),
        el('label', { for: 'ed-echeance', text: 'À faire avant le' }),
        el('input', { type: 'date', id: 'ed-echeance', name: 'echeance', value: b.echeance || '' })],
      action: async (v) => {
        const valeurs = { responsable: v.responsable || null, echeance: v.echeance || null };
        if (!!v.en_cours !== !!b.en_cours_le) valeurs.en_cours_le = v.en_cours ? new Date().toISOString() : null;
        const { error } = await sb.from('besoins').update(valeurs).eq('id', b.id);
        if (error) { toast(messageErreur(error), 'erreur'); return; }
        await terminer('Suivi enregistré.', b.point_id);
      },
    });
  }

  async function supprimerBesoin(b) {
    if (!confirm(`Supprimer ce besoin ?\n\n${texteBesoin(b)}\n\nLe passage noté avec lui reste. Il disparaît de la main courante ; `
      + 'restaurable pendant 30 jours (administration, onglet Données, Corbeille).')) return;
    if (await appeler('supprimer_besoin', { p_besoin: b.id })) await terminer('Besoin supprimé (corbeille, 30 jours).', b.point_id);
  }

  function deplacerBesoin(b) {
    const depuis = pointDe(b.point_id);
    if (!depuis) { toast('Cette personne n\'est plus sur la carte.', 'erreur'); return; }
    dialogue({
      titre: 'Mettre ce besoin sur une autre personne', bouton: 'Déplacer', retour: retourFiche(b.point_id),
      contenu: [
        el('p', { class: 'besoin-a-regler', text: texteBesoin(b) }),
        el('p', { class: 'aide', text: `Noté sur « ${nomDe(depuis)} » par erreur ? Le passage noté avec lui y reste.` }),
        champPersonne(depuis, b.point_id)],
      action: async (v) => {
        if (await appeler('deplacer_besoin', { p_besoin: b.id, p_point: v.personne })) await terminer('Besoin déplacé.', v.personne);
      },
    });
  }

  // -------------------------------------------------------------------
  // La saisie : cadre, réponses aux questions ajoutées
  // -------------------------------------------------------------------

  function cadre(prop, pointId) {
    const d = prop.donnees || {};
    const actuel = d.passage_type ? 'maraude' : d.source === 'vue' ? 'vue' : d.source === 'informe' ? 'informe' : '';
    const choix = (valeur, texte) => el('label', { class: 'inline' },
      el('input', { type: 'radio', name: 'cadre', value: valeur, required: true, checked: valeur === actuel }), texte);
    const types = el('fieldset', { hidden: true }, el('legend', { text: 'Type de rencontre' }),
      Object.entries(TYPES_PASSAGE).map(([t, lib]) => el('label', { class: 'inline' },
        el('input', { type: 'radio', name: 'type_rencontre', value: t, checked: t === 'visite' }), lib)));
    const perte = el('p', { class: 'message info', hidden: true, text: 'Hors maraude, il n\'y a pas de passage : celui-ci est retiré, avec ce qui a été donné. '
      + 'Les besoins signalés restent.' });
    const form = dialogue({
      titre: 'Changer le cadre', bouton: 'Enregistrer', retour: retourFiche(pointId),
      contenu: [
        el('fieldset', {}, el('legend', { text: 'Dans quel cadre ? *' }),
          choix('maraude', 'En maraude'),
          choix('vue', 'En dehors d\'une maraude, le bénévole a vu la personne'),
          choix('informe', 'En dehors d\'une maraude, sur la foi d\'une information (personne non vue)')),
        types, perte],
      action: async (v) => {
        if (v.cadre === actuel) { toast('Rien n\'a été changé.'); return; }
        const hors = v.cadre !== 'maraude';
        if (await appeler('corriger_cadre', { p_proposition: prop.id, p_hors: hors, p_source: hors ? v.cadre : null, p_type: hors ? null : v.type_rencontre })) {
          await terminer('Cadre modifié.', pointId);
        }
      },
    });
    form.addEventListener('change', () => {
      const v = form.elements.cadre.value;
      types.hidden = v !== 'maraude' || actuel === 'maraude';
      perte.hidden = v === 'maraude' || actuel !== 'maraude';
    });
  }

  function reponses(prop, pointId) {
    const d = prop.donnees || {};
    const p = pointDe(pointId);
    dialogue({
      titre: 'Réponses aux questions', bouton: 'Enregistrer', retour: retourFiche(pointId),
      contenu: [
        el('p', { class: 'aide', text: 'Réponses données lors de ce signalement (colonnes ajoutées de la main courante).' }),
        champsColonnes({ ...p?.colonnes, ...d.colonnes_personne, ...d.colonnes })],
      action: async (_v, form) => {
        const lues = lireColonnes(form, { effacer: true });
        if (await appeler('corriger_signalement', { p_id: prop.id, p_donnees: lues, p_fiche: true })) await terminer('Réponses enregistrées.', pointId);
      },
    });
  }

  // -------------------------------------------------------------------
  // Boutons « Autres actions » du formulaire ✎ Modifier
  // -------------------------------------------------------------------
  const action = (texte, faire, classe = 'secondaire') => el('button', { type: 'button', class: classe, text: texte,
    onclick: async (e) => {
      const b = e.currentTarget;
      if (!abandonnerSaisie()) return;
      b.disabled = true;
      try { await faire(b); } finally { b.disabled = false; }
    } });
  const groupe = (...boutons) => el('fieldset', { class: 'actions-edition' }, el('legend', { text: 'Autres actions' }),
    el('div', { class: 'pile-boutons' }, boutons.flat()));

  /** `cible` : celle de « ✎ » (carte.js) ; `prop` : la saisie d'origine, si elle existe encore. */
  function actionsModifier(cible, prop) {
    if (cible.attente) {
      return groupe(boutonsAttente(cible.attente),
        ['nouveau_point', 'passage', 'besoin'].includes(cible.attente.type) && (cible.attente.donnees?.besoins_nouveaux || []).length > 0
          && action('🚐 Changer le cadre (en maraude ou non)', () => cadre(cible.attente, cible.attente.point_id)));
    }
    const signale = (prop?.donnees?.besoins_nouveaux || []).length > 0;
    const questions = prop && signale && colonnesAjoutees().length > 0;
    if (cible.passage) {
      const x = cible.passage;
      return groupe(
        x.type !== 'absent' && action('✅ Il a réglé un besoin…', () => besoinsRegles(x)),
        prop && action('＋ Ajouter un besoin oublié', () => ajouterBesoin(x)),
        action('↪ Mettre sur une autre personne', () => deplacerPassage(x)),
        x.type !== 'absent' && action('⇄ Fusionner avec un autre passage', () => fusionnerPassages(x)),
        signale && action('🚐 Changer le cadre (en maraude ou non)', () => cadre(prop, x.point_id)),
        questions && action('📝 Réponses aux questions', () => reponses(prop, x.point_id)),
        action('🗑 Supprimer ce passage', () => supprimerPassage(x, prop), 'danger'));
    }
    const b = cible.besoin;
    return groupe(
      b.statut && b.statut !== 'a_faire'
        ? [b.statut === 'regle' && action('✎ Corriger le règlement (qui, quand, quel passage)', () => reglement(b)),
          action('↺ Remettre à faire', () => rouvrir(b))]
        : [action('✅ Réglé lors d\'un passage déjà noté…', () => reglement({ ...b, statut: 'a_faire' })),
          action('▶ Suivi : en cours, responsable, échéance', () => suivi(b))],
      action('↪ Mettre sur une autre personne', () => deplacerBesoin(b)),
      prop && signale && action('🚐 Changer le cadre (en maraude ou non)', () => cadre(prop, b.point_id)),
      questions && action('📝 Réponses aux questions', () => reponses(prop, b.point_id)),
      action('🗑 Supprimer ce besoin', () => supprimerBesoin(b), 'danger'));
  }

  // -------------------------------------------------------------------
  // Saisies en attente : valider, corriger, refuser
  // -------------------------------------------------------------------

  async function valider(prop) {
    if (prop.type === 'nouveau_point') {
      const proche = etat.points.filter((x) => (x.nature || 'personne') === (prop.donnees.nature || 'personne'))
        .map((x) => ({ x, d: distanceEntre(prop.donnees, x) })).filter(({ d }) => d <= 100).sort((a, b) => a.d - b.d)[0];
      if (proche && !confirm(`« ${nomDe(proche.x)} » est déjà sur la carte, à ${texteDistance(proche.d)}. `
        + 'Est-ce une autre personne ?\n\nOK : valider une nouvelle fiche.\nAnnuler : ne rien faire (« C\'est une personne déjà sur la carte » les réunit).')) return;
    }
    const { data, error } = await sb.rpc('valider_proposition', { p_id: prop.id, p_commentaire: null });
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    await terminer('Saisie validée.', data || prop.point_id);
  }

  function refuser(prop) {
    const motif = el('textarea', { id: 'ed-motif', name: 'motif', maxlength: 500 });
    dialogue({
      titre: 'Refuser cette saisie', bouton: '✕ Refuser', danger: true,
      retour: prop.point_id ? retourFiche(prop.point_id) : () => ficheAttente(prop),
      contenu: [
        el('p', { text: ctx.titreProposition(prop) }),
        el('div', { class: 'puces-motifs' }, PARAMETRES.motifs_refus.map((m) => el('button', { type: 'button', class: 'puce-motif', text: m,
          onclick: () => { motif.value = m; } }))),
        el('label', { for: 'ed-motif', text: 'Motif (montré au bénévole)' }), motif],
      action: async (v) => {
        if (await appeler('refuser_proposition', { p_id: prop.id, p_motif: (v.motif || '').trim() || null })) await terminer('Saisie refusée.', prop.point_id);
      },
    });
  }

  function dejaConnue(prop) {
    dialogue({
      titre: 'Une personne déjà sur la carte', bouton: 'Réunir', retour: () => ficheAttente(prop),
      contenu: [
        el('p', { class: 'aide', text: 'Le passage et les besoins de cette saisie sont rattachés à la fiche choisie. Aucune nouvelle fiche n\'est créée.' }),
        champPersonne(prop.donnees, null)],
      action: async (v) => {
        if (await appeler('fusionner_proposition', { p_id: prop.id, p_point: v.personne, p_commentaire: null })) await terminer('Saisie rattachée à cette personne.', v.personne);
      },
    });
  }

  function deplacerAttente(prop) {
    const d = prop.donnees;
    const nom = d.surnom || 'cette personne';
    fermerPanneau(true);
    demarrerPlacement(`Touchez le nouvel emplacement de « ${nom} ».`, async (pos) => {
      if (!confirm(`Déplacer « ${nom} » de ${deplacementEnMots(d, pos)} ?${distanceEntre(d, pos) > DEPLACEMENT_LOIN ? '\n\n⚠ C\'est loin : vérifiez qu\'il s\'agit bien de la bonne personne.' : ''}`)) return;
      const { error } = await sb.from('propositions').update({ donnees: { ...d, lat: pos.lat, lng: pos.lng } }).eq('id', prop.id);
      if (error) { toast(messageErreur(error), 'erreur'); return; }
      await charger(false, true);
      const neuve = etat.attente.find((a) => a.id === prop.id);
      if (neuve) ficheAttente(neuve);
      toast('Emplacement corrigé : relisez, puis validez.', 'ok');
    });
  }

  const boutonsAttente = (prop) => [
    action('✓ Valider cette saisie', () => valider(prop), 'succes'),
    ctx.peutCorriger(prop) && action('✎ Tout corriger (lieu, personne, rencontre, besoins)', () => ctx.corrigerProposition(prop, 'admin')),
    prop.type === 'nouveau_point' && action('📍 Déplacer le point', () => deplacerAttente(prop)),
    prop.type === 'nouveau_point' && action('⇄ C\'est une personne déjà sur la carte', () => dejaConnue(prop)),
    action('✕ Refuser', () => refuser(prop), 'danger')];

  /** Fiche d'un signalement en attente. */
  const blocAttente = (prop) => el('fieldset', { class: 'actions-edition' }, el('legend', { text: '🛠 Administrateur' }),
    el('div', { class: 'pile-boutons' }, boutonsAttente(prop)));

  // -------------------------------------------------------------------
  // Fiche : type, doublon, suppression ; historique complet
  // -------------------------------------------------------------------

  async function majFiche(p, valeurs, message) {
    const { error } = await sb.from('points').update({ ...valeurs, modifie_le: new Date().toISOString() }).eq('id', p.id);
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    await terminer(message, p.id);
  }

  function fusionnerFiche(p) {
    dialogue({
      titre: `Fusionner un doublon dans « ${nomDe(p)} »`, bouton: 'Fusionner', retour: () => fichePoint(p),
      contenu: [
        el('p', { class: 'aide', text: 'L\'autre fiche disparaît : ses passages, besoins et saisies sont rattachés à celle-ci, dont les champs vides '
          + 'sont complétés. Annulable pendant 30 jours (administration, onglet Données, Corbeille).' }),
        champPersonne(p, p.id)],
      action: async (v) => {
        const autre = pointDe(v.personne);
        if (!confirm(`« ${nomDe(autre)} » va disparaître dans « ${nomDe(p)} ». Continuer ?`)) return;
        if (await appeler('fusionner_points', { p_garde: p.id, p_doublon: v.personne })) await terminer('Fiches fusionnées.', p.id);
      },
    });
  }

  async function supprimerFiche(p) {
    if (!confirm(`Supprimer « ${nomDe(p)} » et tout son historique ?\n\nRestaurable pendant 30 jours : administration, onglet Données, Corbeille.\n\n`
      + 'Si la personne est seulement partie, utilisez plutôt « Signaler un départ ».')) return;
    const { data, error } = await sb.from('points').delete().eq('id', p.id).select('id');
    if (error || !data?.length) { toast(error ? messageErreur(error) : 'La fiche n\'a pas été supprimée.', 'erreur'); return; }
    await terminer('Fiche supprimée (corbeille, 30 jours).');
  }

  /** Bas de la fiche d'une personne ; `autres` : ses modifications et départs en attente. */
  function blocFiche(p, autres = []) {
    const spot = p.nature === 'spot';
    return el('fieldset', { class: 'actions-edition' }, el('legend', { text: '🛠 Administrateur' }),
      autres.length > 0 && el('ul', { class: 'liste attentes-fiche' }, autres.map((a) => el('li', {},
        el('div', {}, el('strong', { text: ctx.titreProposition(a) }), el('br'), el('small', { text: ctx.resumeProposition(a) })),
        el('div', { class: 'rangee-boutons' },
          action('✓ Valider', () => valider(a), 'succes petit'),
          ctx.peutCorriger(a) && action('✎ Corriger', () => ctx.corrigerProposition(a, 'admin'), 'secondaire petit'),
          action('✕ Refuser', () => refuser(a), 'danger petit'))))),
      el('div', { class: 'pile-boutons' },
        action('🕘 Tout l\'historique : passages et besoins réglés', () => historique(p)),
        action(spot ? '🧍 C\'est une personne (plus un lieu habituel)' : '📌 En faire un lieu habituel',
          () => majFiche(p, { nature: spot ? 'personne' : 'spot' }, spot ? 'Devenu une personne.' : 'Devenu un lieu habituel.')),
        action('⇄ Fusionner un doublon dans cette fiche', () => fusionnerFiche(p)),
        action('🗑 Supprimer cette fiche', () => supprimerFiche(p), 'danger')));
  }

  /** Tous les passages et tous les besoins réglés ou clos, chacun avec son ✎. */
  async function historique(p, retour = () => fichePoint(p)) {
    const [rP, rB] = await Promise.all([
      sb.from('passages').select('type, dons, note, nombre, fait_le, id, point_id, proposition_id, fait_par').eq('point_id', p.id)
        .order('fait_le', { ascending: false }).limit(300),
      sb.from('besoins').select('id, point_id, categorie, precisions, urgent, statut, clos_absent, signale_le, signale_par, regle_le, regle_par, '
        + 'regle_passage_id, proposition_id, responsable, echeance, en_cours_le').eq('point_id', p.id).in('statut', ['regle', 'clos'])
        .order('regle_le', { ascending: false }).limit(300)]);
    if (rP.error || rB.error) { toast(messageErreur(rP.error || rB.error), 'erreur'); return; }
    const issue = (b) => {
      const le = b.regle_le ? ` le ${jourLisible(b.regle_le)}` : '';
      if (b.statut === 'clos') return b.clos_absent ? `Clos${le} : personne absente` : `Clos${le} (départ)`;
      const passage = rP.data.find((x) => x.id === b.regle_passage_id);
      return `Réglé${le}${passage ? `, passage de ${nomCompte(passage.fait_par) || 'compte inconnu'}` : `, sans passage${b.regle_par ? `, ${nomCompte(b.regle_par)}` : ''}`}`;
    };
    ouvrirPanneau(el('div', { class: 'historique-complet' },
      el('h2', { text: `Historique : ${nomDe(p)}` }),
      el('div', { class: 'bloc' }, el('h3', { text: `Besoins réglés ou clos (${rB.data.length})` }),
        rB.data.length ? el('ul', { class: 'liste' }, rB.data.map((b) => ligneBesoin(b, { mention: issue(b), par: nomCompte(b.signale_par),
          modifier: boutonModifier({ genre: 'besoin', besoin: b }) }))) : el('p', { class: 'vide', text: 'Aucun.' })),
      el('div', { class: 'bloc' }, el('h3', { text: `Tous les passages (${rP.data.length})` }),
        rP.data.length ? el('ul', { class: 'liste' }, rP.data.map((x) => {
          const siens = rB.data.filter((b) => b.regle_passage_id === x.id);
          return lignePassage({ ...x, regles: siens.filter((b) => b.statut === 'regle'), clos: siens.filter((b) => b.statut === 'clos') });
        })) : el('p', { class: 'vide', text: 'Aucun.' })),
      el('div', { class: 'rangee-boutons' }, el('button', { type: 'button', class: 'secondaire', text: 'Retour', onclick: retour }))));
  }

  // -------------------------------------------------------------------
  // Personnes parties (fiches archivées) : les remettre sur la carte
  // -------------------------------------------------------------------
  async function personnesParties() {
    const { data, error } = await sb.from('points')
      .select('id, lat, lng, surnom, description, adresse, arrondissement, sexe, age, telephone, nombre, colonnes, nature, statut, vu_le, modifie_le')
      .eq('statut', 'archive').order('modifie_le', { ascending: false }).limit(500);
    if (error) { toast(messageErreur(error), 'erreur'); return; }
    const recherche = el('input', { type: 'search', placeholder: 'Chercher (surnom, adresse…)', 'aria-label': 'Chercher une personne partie' });
    const liste = el('ul', { class: 'liste' });
    const remplir = () => {
      const mots = motsRecherche(recherche.value);
      const trouvees = (mots.length ? trierRecherche(data, mots, (x) => x) : data).slice(0, 40);
      vider(liste);
      if (!trouvees.length) liste.append(el('li', { class: 'vide', text: data.length ? 'Aucune personne trouvée.' : 'Aucune personne partie.' }));
      for (const p of trouvees) {
        liste.append(el('li', {},
          el('strong', { text: nomDe(p) }), el('br'),
          el('small', { text: [p.adresse || ARRONDISSEMENTS[p.arrondissement], p.vu_le ? `vue ${dateRelative(p.vu_le)}` : 'jamais rencontrée'].filter(Boolean).join(' · ') }),
          el('div', { class: 'rangee-boutons' },
            action('↩ Remettre sur la carte', () => majFiche(p, { statut: 'actif' }, 'De nouveau sur la carte.'), 'secondaire petit'),
            action('🕘 Historique', () => historique(p, personnesParties), 'secondaire petit'),
            action('🗑 Supprimer', () => supprimerFiche(p), 'danger petit'))));
      }
    };
    recherche.addEventListener('input', remplir);
    ouvrirPanneau(el('div', { class: 'personnes-parties' },
      el('h2', { text: `Personnes parties (${nb(data.length, 'fiche')})` }),
      el('p', { class: 'aide', text: 'Les plus récentes d\'abord. Remises sur la carte, elles retrouvent leurs besoins fermés au départ.' }),
      recherche, liste));
    remplir();
  }

  return { actionsModifier, blocAttente, blocFiche, reglement, personnesParties };
}
