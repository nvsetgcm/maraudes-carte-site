// Affichage choisi sur ce téléphone : mode nuit (automatique, activé ou
// désactivé) et taille du texte. Chargé avant tout le reste de la page pour
// éviter un éclair blanc la nuit. Rien n'est envoyé : choix gardés sur l'appareil.
(function () {
  // Jamais affichée dans le cadre d'un autre site (qui pourrait faire toucher un
  // bouton à l'insu de la personne) : la page reste alors blanche.
  if (window.top !== window.self) document.documentElement.style.display = 'none';

  var CLES = { theme: 'maraudes_theme', taille: 'maraudes_taille_texte' };
  var DEFAUTS = { theme: 'auto', taille: 'normale' };
  var sombre = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function lire(nom) {
    try { return localStorage.getItem(CLES[nom]) || DEFAUTS[nom]; } catch (e) { return DEFAUTS[nom]; }
  }

  function appliquer() {
    var theme = lire('theme');
    var nuit = theme === 'nuit' || (theme === 'auto' && !!sombre && sombre.matches);
    var racine = document.documentElement;
    racine.classList.toggle('nuit', nuit);
    racine.setAttribute('data-taille-texte', lire('taille'));
    var couleur = document.querySelector('meta[name=theme-color]');
    if (couleur) couleur.setAttribute('content', nuit ? '#16181c' : '#bf2426');
  }

  appliquer();
  if (sombre && sombre.addEventListener) sombre.addEventListener('change', appliquer);

  // Application installée : elle s'ouvre sur la page de connexion. Si ce téléphone connaît
  // déjà une session et un compte actif, on va tout de suite sur la bonne page, sans attendre
  // (la page d'arrivée revérifie le compte auprès du serveur et revient ici si besoin).
  // Pas avec un lien d'invitation ou de nouveau mot de passe ; une fois par onglet au plus.
  function allerDirectement() {
    if (document.documentElement.getAttribute('data-page') !== 'connexion' || location.hash || location.search) return;
    try {
      var s = sessionStorage;
      if (s.getItem('maraudes_aiguille') || s.getItem('maraudes_invitation') || s.getItem('maraudes_apres_connexion')
        || s.getItem('maraudes_deconnecte_a_distance')) return;
      var compte = null;
      for (var i = 0; i < localStorage.length; i++) {
        var cle = localStorage.key(i);
        if (/^sb-.+-auth-token$/.test(cle)) {
          var session = JSON.parse(localStorage.getItem(cle) || 'null');
          compte = session && session.user && session.user.id;
        }
      }
      var profil = JSON.parse(localStorage.getItem('maraudes_profil') || 'null');
      var page = profil && { equipier: 'carte.html', maraudeur: 'carte.html', coordinateur: 'admin.html', admin: 'admin.html' }[profil.role];
      if (!compte || !page || profil.id !== compte) return;
      s.setItem('maraudes_aiguille', '1');
      location.replace(page);
    } catch (e) { /* stockage indisponible : chemin habituel */ }
  }
  allerDirectement();

  window.affichage = {
    lire: lire,
    choisir: function (nom, valeur) {
      try { localStorage.setItem(CLES[nom], valeur); } catch (e) { /* navigation privée */ }
      appliquer();
    },
  };
})();
