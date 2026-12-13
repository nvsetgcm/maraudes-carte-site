// Fabrication d'un fichier Excel (.xlsx) dans le navigateur, sans bibliothèque
// ni service extérieur : une ou plusieurs feuilles, première ligne en gras et
// figée, filtre automatique. Un .xlsx est une archive ZIP de fichiers XML.

const encodeur = new TextEncoder();

// --- CRC-32 (contrôle d'intégrité exigé par le format ZIP) ---
const TABLE_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(octets) {
  let c = 0xffffffff;
  for (let i = 0; i < octets.length; i++) c = TABLE_CRC[(c ^ octets[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Archive ZIP sans compression (méthode « stockée »). */
function zip(fichiers) {
  const morceaux = [];
  const central = [];
  let decalage = 0;
  const date = new Date();
  const heureDos = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dateDos = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  for (const [nom, contenu] of fichiers) {
    const nomOctets = encodeur.encode(nom);
    const donnees = encodeur.encode(contenu);
    const crc = crc32(donnees);
    const entete = new DataView(new ArrayBuffer(30));
    entete.setUint32(0, 0x04034b50, true);
    entete.setUint16(4, 20, true);
    entete.setUint16(6, 0x0800, true); // noms en UTF-8
    entete.setUint16(8, 0, true);
    entete.setUint16(10, heureDos, true);
    entete.setUint16(12, dateDos, true);
    entete.setUint32(14, crc, true);
    entete.setUint32(18, donnees.length, true);
    entete.setUint32(22, donnees.length, true);
    entete.setUint16(26, nomOctets.length, true);
    entete.setUint16(28, 0, true);
    morceaux.push(new Uint8Array(entete.buffer), nomOctets, donnees);

    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, heureDos, true);
    c.setUint16(14, dateDos, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, donnees.length, true);
    c.setUint32(24, donnees.length, true);
    c.setUint16(28, nomOctets.length, true);
    c.setUint32(42, decalage, true);
    central.push(new Uint8Array(c.buffer), nomOctets);
    decalage += 30 + nomOctets.length + donnees.length;
  }
  const tailleCentral = central.reduce((t, m) => t + m.length, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, fichiers.length, true);
  fin.setUint16(10, fichiers.length, true);
  fin.setUint32(12, tailleCentral, true);
  fin.setUint32(16, decalage, true);
  return new Blob([...morceaux, ...central, new Uint8Array(fin.buffer)],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// Échappement XML + suppression des caractères interdits dans un fichier Excel
const x = (v) => String(v ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
  .replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

/** Numéro de série Excel d'une date, en heure de Paris (jours depuis le 30/12/1899). */
const PARTIES_PARIS = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function serieExcel(date) {
  const p = Object.fromEntries(PARTIES_PARIS.formatToParts(date).map((e) => [e.type, Number(e.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 86400000 + 25569;
}

function cellule(v, ref, entete) {
  if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${entete ? 1 : 2}"/>`;
  if (typeof v === 'number') return `<c r="${ref}" s="${entete ? 5 : 4}"><v>${v}</v></c>`;
  if (v && v.date instanceof Date) return `<c r="${ref}" s="3"><v>${serieExcel(v.date)}</v></c>`;
  return `<c r="${ref}" t="inlineStr" s="${entete ? 1 : 2}"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
}

const colonne = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

/** Une feuille : `figer` (première ligne figée), `filtre` (filtre automatique), `gras` (n° des lignes en gras). */
function feuilleXml({ lignes, largeurs = [], figer = true, filtre = true, gras = [0] }) {
  const nbCol = Math.max(1, ...lignes.map((l) => l.length));
  const enGras = new Set(gras);
  const volet = figer ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '';
  const plage = `A1:${colonne(nbCol - 1)}${Math.max(1, lignes.length)}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0">${volet}</sheetView></sheetViews>
<cols>${Array.from({ length: nbCol }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${largeurs[i] || 18}" customWidth="1"/>`).join('')}</cols>
<sheetData>${lignes.map((ligne, r) => `<row r="${r + 1}">${ligne.map((v, c) => cellule(v, `${colonne(c)}${r + 1}`, enGras.has(r))).join('')}</row>`).join('')}</sheetData>
${filtre ? `<autoFilter ref="${plage}"/>` : ''}
</worksheet>`;
}

const nomFeuille = (f) => x(f.nom).slice(0, 31);

/** Zone du filtre automatique d'une feuille, pour le classeur : 'Nom'!$A$1:$L$40 */
function zoneFiltre(f) {
  const nbCol = Math.max(1, ...f.lignes.map((l) => l.length));
  const nom = nomFeuille(f).replace(/'/g, "''");
  return `'${nom}'!$A$1:$${colonne(nbCol - 1)}$${Math.max(1, f.lignes.length)}`;
}

/**
 * Classeur Excel de plusieurs feuilles : [{ nom, lignes, largeurs, figer, filtre, gras }].
 * `lignes` : tableau de lignes (la première est l'en-tête). Une cellule est un texte,
 * un nombre, `{ date: Date }` (jj/mm/aaaa hh:mm:ss, heure de Paris) ou `null` (vide).
 */
export function classeurExcelFeuilles(feuilles) {
  const n = feuilles.length;
  const filtres = feuilles.map((f, i) => (f.filtre === false ? ''
    : `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${zoneFiltre(f)}</definedName>`)).join('');
  const typesFeuilles = feuilles.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" `
    + 'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('');
  const liensFeuilles = feuilles.map((_, i) => `<Relationship Id="rId${i + 1}" `
    + 'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
    + `Target="worksheets/sheet${i + 1}.xml"/>`).join('');
  return zip([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${typesFeuilles}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${
  feuilles.map((f, i) => `<sheet name="${nomFeuille(f)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${filtres ? `<definedNames>${filtres}</definedNames>` : ''}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${liensFeuilles}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy hh:mm:ss"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...feuilles.map((f, i) => [`xl/worksheets/sheet${i + 1}.xml`, feuilleXml(f)]),
  ]);
}

/** Classeur d'une seule feuille (première ligne en gras et figée, filtre automatique). */
export function classeurExcel(nom, lignes, largeurs = []) {
  return classeurExcelFeuilles([{ nom, lignes, largeurs }]);
}
