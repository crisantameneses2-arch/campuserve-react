/*
 * A small .xlsx (Office Open XML) writer: one worksheet, text and number
 * cells, bold rows, money formatting and column widths. Enough for report
 * exports without a spreadsheet library.
 *
 * The workbook is a ZIP of a few XML parts, stored uncompressed.
 */

/** A cell: text, a number, { money } for a 2-decimal amount, or empty. */
export type XlsxCell =
  | string
  | number
  | { money: number }
  | null
  | undefined;

export type XlsxOptions = {
  /** Column widths in characters, first column first. */
  columnWidths?: number[];
  /** Row indexes (0-based) to show in bold. */
  boldRows?: number[];
};

const STYLE_NORMAL = 0;
const STYLE_BOLD = 1;
const STYLE_MONEY = 2;
const STYLE_BOLD_MONEY = 3;

/* ---------------- XML ---------------- */

function escapeXml(value: string): string {
  return value
    // Characters XML 1.0 does not allow.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnName(index: number): string {
  let name = "";
  let number = index + 1;

  while (number > 0) {
    const remainder = (number - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    number = Math.floor((number - 1) / 26);
  }

  return name;
}

function cellXml(cell: XlsxCell, reference: string, bold: boolean): string {
  if (cell === null || cell === undefined || cell === "") {
    return "";
  }

  if (typeof cell === "object") {
    const amount = Number(cell.money);
    if (!Number.isFinite(amount)) return "";
    const style = bold ? STYLE_BOLD_MONEY : STYLE_MONEY;
    return `<c r="${reference}" s="${style}"><v>${amount}</v></c>`;
  }

  const style = bold ? STYLE_BOLD : STYLE_NORMAL;
  const styleAttribute = style ? ` s="${style}"` : "";

  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) return "";
    return `<c r="${reference}"${styleAttribute}><v>${cell}</v></c>`;
  }

  return (
    `<c r="${reference}" t="inlineStr"${styleAttribute}>` +
    `<is><t xml:space="preserve">${escapeXml(String(cell))}</t></is></c>`
  );
}

function sheetXml(rows: XlsxCell[][], options: XlsxOptions): string {
  const bold = new Set(options.boldRows ?? []);

  const cols = (options.columnWidths ?? [])
    .map(
      (width, index) =>
        `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
    )
    .join("");

  const rowXml = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((cell, columnIndex) =>
          cellXml(
            cell,
            `${columnName(columnIndex)}${rowIndex + 1}`,
            bold.has(rowIndex)
          )
        )
        .join("");

      return cells ? `<row r="${rowIndex + 1}">${cells}</row>` : "";
    })
    .join("");

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    (cols ? `<cols>${cols}</cols>` : "") +
    `<sheetData>${rowXml}</sheetData>` +
    `</worksheet>`
  );
}

function safeSheetName(name: string): string {
  const cleaned = name.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31);
  return cleaned || "Sheet1";
}

/* ---------------- ZIP (stored) ---------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStored(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate =
    ((Math.max(1980, now.getFullYear()) - 1980) << 9) |
    ((now.getMonth() + 1) << 5) |
    now.getDate();

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.data);
    const size = file.data.length;

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true); // extra
    cv.setUint16(32, 0, true); // comment
    cv.setUint16(34, 0, true); // disk
    cv.setUint16(36, 0, true); // internal attributes
    cv.setUint32(38, 0, true); // external attributes
    cv.setUint32(42, offset, true);
    central.set(name, 46);

    localParts.push(local, file.data);
    centralParts.push(central);
    offset += local.length + size;
  }

  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);

  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const parts = [...localParts, ...centralParts, end];
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let position = 0;
  for (const part of parts) {
    output.set(part, position);
    position += part.length;
  }
  return output;
}

/* ---------------- workbook ---------------- */

/** The bytes of a one-sheet .xlsx workbook. */
export function buildXlsx(
  sheetName: string,
  rows: XlsxCell[][],
  options: XlsxOptions = {}
): Uint8Array {
  const encoder = new TextEncoder();
  const xml = (text: string) => encoder.encode(text);
  const head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
  const relationships = "http://schemas.openxmlformats.org/package/2006/relationships";
  const officeRelationships =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

  return zipStored([
    {
      name: "[Content_Types].xml",
      data: xml(
        `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
          `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
          `</Types>`
      ),
    },
    {
      name: "_rels/.rels",
      data: xml(
        `${head}<Relationships xmlns="${relationships}">` +
          `<Relationship Id="rId1" Type="${officeRelationships}/officeDocument" Target="xl/workbook.xml"/>` +
          `</Relationships>`
      ),
    },
    {
      name: "xl/workbook.xml",
      data: xml(
        `${head}<workbook xmlns="${main}" xmlns:r="${officeRelationships}">` +
          `<sheets><sheet name="${escapeXml(safeSheetName(sheetName))}" sheetId="1" r:id="rId1"/></sheets>` +
          `</workbook>`
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: xml(
        `${head}<Relationships xmlns="${relationships}">` +
          `<Relationship Id="rId1" Type="${officeRelationships}/worksheet" Target="worksheets/sheet1.xml"/>` +
          `<Relationship Id="rId2" Type="${officeRelationships}/styles" Target="styles.xml"/>` +
          `</Relationships>`
      ),
    },
    {
      name: "xl/styles.xml",
      data: xml(
        `${head}<styleSheet xmlns="${main}">` +
          `<fonts count="2">` +
          `<font><sz val="11"/><name val="Calibri"/></font>` +
          `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
          `</fonts>` +
          `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
          `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
          `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
          `<cellXfs count="4">` +
          `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
          `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
          `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
          `<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>` +
          `</cellXfs>` +
          `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
          `</styleSheet>`
      ),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      data: xml(sheetXml(rows, options)),
    },
  ]);
}

/** Build the workbook and start the browser download. */
export function downloadXlsx(
  fileName: string,
  sheetName: string,
  rows: XlsxCell[][],
  options: XlsxOptions = {}
): void {
  const bytes = buildXlsx(sheetName, rows, options);
  // buildXlsx returns a fresh array that fills its whole buffer.
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // Give the browser a moment to start the download before releasing it.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
