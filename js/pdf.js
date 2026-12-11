// Fabrication d'un petit fichier PDF dans le navigateur (rapport d'activité du Bilan) :
// titres, paragraphes et tableaux, en Helvetica (police intégrée à tout lecteur PDF),
// format A4. Rien n'est envoyé nulle part : le fichier est fabriqué sur l'appareil.

// Largeur des caractères 32 à 255 (codage WinAnsi), en millièmes de la taille du texte.
const LARGEURS = {
  normal: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 761, 556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500],
  gras: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 761, 556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556],
};

// Caractères hors Latin-1 qui existent dans le codage WinAnsi (tirets, guillemets, points de suspension…).
const WINANSI = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a,
  '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97,
  '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
};

/** Texte → caractères WinAnsi (un caractère = un octet). Émojis et symboles retirés, autres lettres « ? ». */
export function enWinAnsi(texte) {
  let s = '';
  for (const c of String(texte ?? '').normalize('NFC')) {
    const n = c.codePointAt(0);
    if ((n >= 32 && n < 127) || (n >= 0xa0 && n <= 0xff)) s += c;
    else if (WINANSI[c]) s += String.fromCharCode(WINANSI[c]);
    else if (n === 0x202f || n === 0x2009 || n === 0x2007) s += ' '; // espaces fines (nombres « 1 234 »)
    else if (n === 9 || n === 10 || n === 13) s += ' ';
    else if (/\p{L}|\p{N}/u.test(c)) s += '?';
  }
  return s.replace(/ {2,}/g, ' ');
}

const largeur = (s, gras, taille) => {
  const t = LARGEURS[gras ? 'gras' : 'normal'];
  let w = 0;
  for (let i = 0; i < s.length; i++) w += t[s.charCodeAt(i) - 32] || 0;
  return (w * taille) / 1000;
};

/** Coupe un texte (déjà en WinAnsi) en lignes d'au plus `max` points de large. */
function couper(s, max, gras, taille) {
  const lignes = [];
  let ligne = '';
  for (const mot of s.split(' ')) {
    const essai = ligne ? `${ligne} ${mot}` : mot;
    if (largeur(essai, gras, taille) <= max) { ligne = essai; continue; }
    if (ligne) lignes.push(ligne);
    ligne = mot;
    while (largeur(ligne, gras, taille) > max && ligne.length > 1) { // mot trop long : coupé
      let n = ligne.length - 1;
      while (n > 1 && largeur(ligne.slice(0, n), gras, taille) > max) n--;
      lignes.push(ligne.slice(0, n));
      ligne = ligne.slice(n);
    }
  }
  if (ligne || !lignes.length) lignes.push(ligne);
  return lignes;
}

const echapper = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
const f = (n) => (Math.round(n * 100) / 100).toString();

const PAGE = { l: 595.28, h: 841.89, marge: 42 };
const LARGEUR_UTILE = PAGE.l - 2 * PAGE.marge;

/**
 * Fabrique un PDF A4 à partir d'une liste de blocs :
 *   { titre }, { sousTitre }, { section }, { texte, petit, italique },
 *   { entetes: [...], lignes: [[...], ...], total: [...] }   (1re colonne à gauche, les autres à droite)
 * Renvoie un Blob « application/pdf ».
 */
export function documentPdf(blocs, { titre = '', pied = '' } = {}) {
  const pages = [];
  let ops;
  let y;
  const nouvellePage = () => { ops = []; pages.push(ops); y = PAGE.h - PAGE.marge; };
  nouvellePage();
  const reste = () => y - PAGE.marge - 14; // place jusqu'au pied de page
  const ecrire = (s, x, yb, taille, gras = false) => {
    if (s) ops.push(`BT /${gras ? 'F2' : 'F1'} ${f(taille)} Tf ${f(x)} ${f(yb)} Td (${echapper(s)}) Tj ET`);
  };
  const paragraphe = (texte, taille, gras, avant, apres) => {
    const lignes = couper(enWinAnsi(texte), LARGEUR_UTILE, gras, taille);
    const hl = taille * 1.25;
    y -= avant;
    for (const l of lignes) {
      if (reste() < hl) nouvellePage();
      y -= hl;
      ecrire(l, PAGE.marge, y + taille * 0.25, taille, gras);
    }
    y -= apres;
  };

  for (const b of blocs) {
    if (b.titre !== undefined) paragraphe(b.titre, 16, true, 0, 2);
    else if (b.sousTitre !== undefined) paragraphe(b.sousTitre, 10, false, 0, 6);
    else if (b.section !== undefined) {
      if (reste() < 80) nouvellePage(); // un titre de section n'est jamais seul en bas de page
      paragraphe(b.section, 12, true, 10, 3);
    } else if (b.texte !== undefined) paragraphe(b.texte, b.petit ? 8.5 : 10, false, 8, 0);
    else if (b.entetes) tableau(b);
  }

  function tableau({ entetes, lignes, total }) {
    const taille = 9;
    const hl = taille * 1.2;
    const pad = 3;
    const n = entetes.length;
    const corps = [...lignes, ...(total ? [total] : [])]
      .map((l) => l.map((v) => enWinAnsi(v === null || v === undefined || v === '' ? '—' : v)));
    const tetes = entetes.map(enWinAnsi);
    // Largeur naturelle de chaque colonne : son plus long texte, et le plus long mot de son titre.
    const naturelle = tetes.map((t, i) => Math.max(
      ...t.split(' ').map((m) => largeur(m, true, taille)),
      ...corps.map((l) => largeur(l[i] ?? '', i === 0, taille)),
    ) + 2 * pad);
    const somme = naturelle.reduce((a, b) => a + b, 0);
    let larg;
    if (somme <= LARGEUR_UTILE) {
      const bonus = (LARGEUR_UTILE - somme) / n;
      larg = naturelle.map((w) => w + bonus);
    } else {
      const premiere = Math.min(naturelle[0], LARGEUR_UTILE * 0.34);
      const autres = somme - naturelle[0];
      larg = naturelle.map((w, i) => (i === 0 ? premiere : (w * (LARGEUR_UTILE - premiere)) / autres));
    }
    const xs = larg.reduce((acc, w) => [...acc, acc[acc.length - 1] + w], [PAGE.marge]);

    const rangee = (cellules, { entete = false, gras = false } = {}) => {
      const morceaux = cellules.map((c, i) => couper(c ?? '', larg[i] - 2 * pad, entete || gras || i === 0, taille));
      const h = Math.max(...morceaux.map((m) => m.length)) * hl + 2 * pad;
      return { h, dessiner() {
        const haut = y;
        if (entete || gras) ops.push(`0.92 g ${f(PAGE.marge)} ${f(haut - h)} ${f(LARGEUR_UTILE)} ${f(h)} re f 0 g`);
        morceaux.forEach((m, i) => m.forEach((l, k) => {
          const g = entete || gras || i === 0;
          const w = largeur(l, g, taille);
          const x = entete ? xs[i] + (larg[i] - w) / 2 : (i === 0 ? xs[i] + pad : xs[i + 1] - pad - w);
          ecrire(l, x, haut - pad - (k + 1) * hl + taille * 0.25, taille, g);
        }));
        ops.push(`${f(PAGE.marge)} ${f(haut - h)} ${f(LARGEUR_UTILE)} ${f(h)} re S`);
        for (let i = 1; i < n; i++) ops.push(`${f(xs[i])} ${f(haut)} m ${f(xs[i])} ${f(haut - h)} l S`);
        y -= h;
      } };
    };
    const tete = rangee(tetes, { entete: true });
    if (reste() < tete.h + 3 * hl) nouvellePage();
    ops.push('0.6 G 0.5 w');
    tete.dessiner();
    corps.forEach((l, i) => {
      const r = rangee(l, { gras: total && i === corps.length - 1 });
      if (reste() < r.h) { nouvellePage(); ops.push('0.6 G 0.5 w'); tete.dessiner(); }
      r.dessiner();
    });
    ops.push('0 G 1 w');
    y -= 4;
  }

  // Pied de page : texte libre à gauche, « page 1 / 3 » à droite.
  const piedW = enWinAnsi(pied);
  pages.forEach((p, i) => {
    ops = p;
    const num = `${i + 1} / ${pages.length}`;
    ecrire(piedW, PAGE.marge, PAGE.marge - 18, 8);
    ecrire(num, PAGE.l - PAGE.marge - largeur(num, false, 8), PAGE.marge - 18, 8);
  });

  // Assemblage du fichier : catalogue, pages, polices, contenus, table des positions.
  const objets = [];
  const ajouter = (contenu) => { objets.push(contenu); return objets.length; };
  const catalogue = ajouter(null);
  const arbre = ajouter(null);
  const police = (nom) => ajouter(`<< /Type /Font /Subtype /Type1 /BaseFont /${nom} /Encoding /WinAnsiEncoding >>`);
  const f1 = police('Helvetica');
  const f2 = police('Helvetica-Bold');
  const ids = pages.map((p) => {
    const flux = p.join('\n');
    const contenu = ajouter(`<< /Length ${flux.length} >>\nstream\n${flux}\nendstream`);
    return ajouter(`<< /Type /Page /Parent ${arbre} 0 R /MediaBox [0 0 ${f(PAGE.l)} ${f(PAGE.h)}] `
      + `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contenu} 0 R >>`);
  });
  objets[catalogue - 1] = `<< /Type /Catalog /Pages ${arbre} 0 R >>`;
  objets[arbre - 1] = `<< /Type /Pages /Kids [${ids.map((i) => `${i} 0 R`).join(' ')}] /Count ${ids.length} >>`;
  const info = ajouter(`<< /Title (${echapper(enWinAnsi(titre))}) /Producer (Carte des maraudes) >>`);

  let sortie = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const positions = objets.map((o, i) => {
    const pos = sortie.length;
    sortie += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return pos;
  });
  const xref = sortie.length;
  sortie += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`
    + positions.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')
    + `trailer\n<< /Size ${objets.length + 1} /Root ${catalogue} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const octets = new Uint8Array(sortie.length);
  for (let i = 0; i < sortie.length; i++) octets[i] = sortie.charCodeAt(i) & 0xff;
  return new Blob([octets], { type: 'application/pdf' });
}
