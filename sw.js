// Service worker : permet d'ouvrir l'application même avec un réseau faible.
// Seuls les fichiers du site sont mis en cache — jamais les données des
// personnes (Supabase) ni les fonds de carte (OpenStreetMap).
const VERSION = 'maraudes-v62';
const FICHIERS = [
  './', 'index.html', 'carte.html', 'admin.html',
  'css/style.css',
  'js/config.js', 'js/affichage.js', 'js/commun.js', 'js/ui.js', 'js/carte-base.js', 'js/hors-ligne.js',
  'js/connexion.js', 'js/carte.js', 'js/admin.js', 'js/lieux.js', 'js/filtres.js', 'js/xlsx.js', 'js/archive.js', 'js/parametres.js', 'js/bilan.js', 'js/pdf.js',
  'js/zones.js', 'js/contours.js', 'js/planning.js', 'js/planning-stats.js', 'js/planning-chiffres.js', 'js/edition.js', 'js/compte-rendu.js', 'js/feuille-google.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet-rotate/leaflet-rotate.js', 'vendor/leaflet/leaflet.css', 'vendor/supabase/supabase.js',
  'vendor/leaflet.markercluster/leaflet.markercluster.js', 'vendor/leaflet.markercluster/MarkerCluster.css',
  'icons/logo.png', 'icons/favicon.png', 'icons/icone-192.png', 'manifest.webmanifest',
];
// vendor/chartjs et vendor/jspdf (graphiques et rapport PDF des statistiques du planning, administrateurs) :
// volontairement hors de la liste (570 Ko que les téléphones des bénévoles n'ont pas à télécharger),
// gardés en cache à la première ouverture comme aide/.

// Toujours demander au serveur s'il y a une nouvelle version (« no-cache » : le
// navigateur revérifie au lieu d'utiliser sa copie de 10 minutes ; si rien n'a
// changé, le serveur répond « inchangé » sans renvoyer le fichier).
const fraiche = (url) => fetch(url, { cache: 'no-cache', credentials: 'same-origin' });

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => Promise.all(FICHIERS.map((f) => fraiche(f).then((rep) => (rep.ok ? c.put(f, rep) : null)))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((cles) => Promise.all(cles.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Réseau d'abord (pour avoir toujours la dernière version), cache en secours.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fraiche(e.request.url)
      .then((rep) => {
        if (rep.ok) { const copie = rep.clone(); caches.open(VERSION).then((c) => c.put(e.request, copie)); }
        return rep;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
