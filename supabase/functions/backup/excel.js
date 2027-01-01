/* Makes an Excel file (.xlsx) in the browser. An .xlsx file is a zip of small XML files.
   sheets: [{ name, rows: [{ column: value }] }] */
function excelFile(sheets) {
  // Characters that XML does not allow are dropped, and the special ones are escaped.
  const xml = value =>
    String(value)
      .replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
      .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const types = 'http://schemas.openxmlformats.org/package/2006';
  // Everything is written as text, so Excel never runs a value as a formula.
  const cell = (value, style = 0) => {
    if (value == null) return '<c/>';
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return `<c t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(text.slice(0, 32000))}</t></is></c>`;
  };
  const title = key => {
    const words = key.replace(/_/g, ' ');
    return words[0].toUpperCase() + words.slice(1);
  };

  const sheetXml = ({ rows }) => {
    const columns = rows.length ? Object.keys(rows[0]) : [];
    const widths = columns.map(c =>
      Math.min(60, Math.max(c.length, ...rows.slice(0, 500).map(r => String(r[c] ?? '').length)) + 3)
    );
    return (
      head +
      `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      (columns.length
        ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
        : '') +
      `<sheetData><row>${columns.length ? columns.map(c => cell(title(c), 1)).join('') : cell('Nothing here yet')}</row>` +
      rows.map(r => `<row>${columns.map(c => cell(r[c])).join('')}</row>`).join('') +
      '</sheetData></worksheet>'
    );
  };
  const names = [];
  for (const { name } of sheets) {
    const base = title(name)
      .replace(/[\\/?*[\]:]/g, ' ')
      .slice(0, 28);
    let unique = base,
      number = 1;
    while (names.some(n => n.toLowerCase() === unique.toLowerCase())) unique = `${base} ${++number}`;
    names.push(unique);
  }

  return zip({
    '[Content_Types].xml':
      head +
      `<Types xmlns="${types}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels':
      head +
      `<Relationships xmlns="${types}/relationships"><Relationship Id="r1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':
      head +
      `<workbook xmlns="${main}" xmlns:r="${office}"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':
      head +
      `<Relationships xmlns="${types}/relationships">${sheets.map((s, i) => `<Relationship Id="r${i + 1}" Type="${office}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="styles" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml':
      head +
      `<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]))
  });
}

/* A plain zip without compression. files: { path: text } */
function zip(files) {
  const table = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  const crc = bytes => {
    let c = ~0;
    for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8);
    return ~c >>> 0;
  };
  // Each number is [size in bytes, value], smallest byte first.
  const pack = numbers =>
    new Uint8Array(
      numbers.flatMap(([size, value]) => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255))
    );
  const parts = [],
    index = [];
  let place = 0,
    indexSize = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = new TextEncoder().encode(path),
      data = new TextEncoder().encode(text);
    // Version, flags, no compression, time, date (1 January 2026), checksum, sizes, name length, extra length.
    const about = [
      [2, 20],
      [2, 0],
      [2, 0],
      [2, 0],
      [2, 0x5c21],
      [4, crc(data)],
      [4, data.length],
      [4, data.length],
      [2, name.length],
      [2, 0]
    ];
    const local = pack([[4, 0x04034b50], ...about]);
    parts.push(local, name, data);
    const entry = pack([[4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, place]]);
    index.push(entry, name);
    place += local.length + name.length + data.length;
    indexSize += entry.length + name.length;
  }
  const count = Object.keys(files).length;
  const end = pack([
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, count],
    [2, count],
    [4, indexSize],
    [4, place],
    [2, 0]
  ]);
  return new Blob([...parts, ...index, end], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
}

export { excelFile };
