// =====================================================================
//  CONFIGURATION — à remplir avec les valeurs de VOTRE projet Supabase
//  (Supabase > Project Settings > API Keys / Data API).
//
//  La clé « publishable » (anciennement « anon ») est FAITE pour être
//  publique : elle peut figurer dans ce fichier et sur GitHub. La sécurité
//  est assurée par les règles de la base (voir supabase/schema.sql).
//
//  ⚠️  Ne mettez JAMAIS ici la clé « secret ».
// =====================================================================
export const CONFIG = {
  supabaseUrl: 'https://oavjjlbhkrxuvcrugfxk.supabase.co',
  supabaseKey: 'sb_publishable_0RDVqCfWamvEpYcH1hd-TA_VplfV-LU',

  // Nom affiché en haut de l'application
  nomAssociation: 'Maraudes Paris',

  // Centre et zoom de la carte au démarrage
  centre: [48.8566, 2.3522],
  zoom: 13,

  // Seuils de couleur des points (en heures depuis la dernière fois vue)
  seuilRecentHeures: 48,     // vert en dessous
  seuilAncienHeures: 24 * 7, // orange en dessous, gris au-delà
};
