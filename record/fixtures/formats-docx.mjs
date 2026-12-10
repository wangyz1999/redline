// A Word file for the Word shot (record/clips/54-word.mjs), built at record time: a short survey
// report as Word would save it, with a Title, Heading 1 sections, bold and italic runs, a
// footnote, a table and a bulleted list. Deterministic bytes (fixed dates in the zip).
//
// `photo: true` adds a picture in a paragraph of its own (Word's default for an inserted
// picture), which the view keeps as a locked block and Apply writes back untouched.
import { deflateRawSync, deflateSync } from "node:zlib";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS = [
  `xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas"`,
  `xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`,
  `xmlns:r="${R}"`,
  `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"`,
  `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"`,
  `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`,
  `xmlns:w="${W}"`,
  `xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"`,
  `mc:Ignorable="w14"`,
].join(" ");
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n`;

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A run: text with optional bold/italic. */
const run = (text, { b = false, i = false } = {}) => {
  const rPr = b || i ? `<w:rPr>${b ? "<w:b/>" : ""}${i ? "<w:i/>" : ""}</w:rPr>` : "";
  return `<w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
};
const para = (runs, { style, num, jc } = {}) => {
  const ppr = [style ? `<w:pStyle w:val="${style}"/>` : "", num ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr>` : "", jc ? `<w:jc w:val="${jc}"/>` : ""].join("");
  return `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}${runs.join("")}</w:p>`;
};
const footnoteRef = (id) => `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
const cell = (text, { b = false, right = false, w }) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/>${right ? `<w:jc w:val="right"/>` : ""}</w:pPr>${run(text, { b })}</w:p></w:tc>`;
const WIDTHS = [3600, 2700, 2700];
const row = (cells, head = false) => `<w:tr>${cells.map((c, k) => cell(c, { b: head, right: k > 0, w: WIDTHS[k] })).join("")}</w:tr>`;
const table = (rows) =>
  `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="9000" w:type="dxa"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>` +
  `<w:tblGrid>${WIDTHS.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows.map((r, k) => row(r, k === 0)).join("")}</w:tbl>`;
const EMU = 9525; // per pixel at 96 dpi
const photo = (rid, { w, h, name, descr }) =>
  `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w * EMU}" cy="${h * EMU}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
  `<wp:docPr id="1" name="${esc(name)}" descr="${esc(descr)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
  `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="${esc(name)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
  `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w * EMU}" cy="${h * EMU}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
  `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

const body = ({ photo: withPhoto }) => [
  para([run("Field walls of Low Pasture")], { style: "Title" }),
  para([run("A survey for the parish meeting, November 2026", { i: true })], { style: "Subtitle" }),
  para([run("Summary")], { style: "Heading1" }),
  para([
    run("No deed or estate map dates the three walls above the village, but their lichens keep a record. Measured against dated headstones, the map lichen grows "),
    run("0.47 mm a year", { b: true }),
    run(", which dates each wall to within a decade."),
    footnoteRef(1),
  ]),
  para([run("Findings")], { style: "Heading1" }),
  withPhoto ? photo("rId10", { w: 360, h: 200, name: "Picture 1", descr: "Hagg Side, north face" }) : "",
  table([
    ["Wall", "Largest thallus", "Built"],
    ["Low Pasture", "98 mm", "c. 1801"],
    ["Hagg Side", "121 mm", "c. 1753"],
    ["Crook Gill", "74 mm", "c. 1853"],
  ]),
  para([run("Hagg Side is the oldest, and it was standing well before the enclosure award of 1806.")]),
  para([run("Recommendations")], { style: "Heading1" }),
  para([run("Record the capstones carefully before any repair.")], { style: "ListParagraph", num: 1 }),
  para([run("Leave the lichen in place: it is the only record the walls have.")], { style: "ListParagraph", num: 1 }),
].join("");

const SECT = `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/><w:cols w:space="708"/></w:sectPr>`;
const document = (opts) => `${XML}<w:document ${NS}><w:body>${body(opts)}${SECT}</w:body></w:document>`;

const style = (id, name, { type = "paragraph", based, next, ppr = "", rpr = "", extra = "" } = {}) =>
  `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${based ? `<w:basedOn w:val="${based}"/>` : ""}${next ? `<w:next w:val="${next}"/>` : ""}${extra}<w:qFormat/>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}${rpr ? `<w:rPr>${rpr}</w:rPr>` : ""}</w:style>`;
const STYLES =
  `${XML}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>` +
  `<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  style("Title", "Title", { based: "Normal", next: "Normal", ppr: `<w:spacing w:after="80"/>`, rpr: `<w:rFonts w:ascii="Calibri Light" w:hAnsi="Calibri Light"/><w:sz w:val="56"/>` }) +
  style("Subtitle", "Subtitle", { based: "Normal", next: "Normal", rpr: `<w:color w:val="595959"/><w:sz w:val="28"/>` }) +
  style("Heading1", "heading 1", { based: "Normal", next: "Normal", ppr: `<w:keepNext/><w:spacing w:before="360" w:after="80"/><w:outlineLvl w:val="0"/>`, rpr: `<w:color w:val="2F5496"/><w:sz w:val="32"/>` }) +
  style("ListParagraph", "List Paragraph", { based: "Normal", ppr: `<w:ind w:left="720"/><w:contextualSpacing/>` }) +
  style("FootnoteText", "footnote text", { based: "Normal", ppr: `<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>`, rpr: `<w:sz w:val="20"/>` }) +
  `<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>` +
  `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>` +
  `</w:styles>`;

const NUMBERING =
  `${XML}<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>` +
  `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr></w:lvl>` +
  `</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

const FOOTNOTES =
  `${XML}<w:footnotes xmlns:w="${W}">` +
  `<w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>` +
  `<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>` +
  `<w:footnote w:id="1"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>${run(" 212 headstones in 14 upland churchyards, resurveyed in 2025.")}</w:p></w:footnote>` +
  `</w:footnotes>`;

const SETTINGS = `${XML}<w:settings xmlns:w="${W}"><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

const rel = (id, type, target) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/>`;
const docRels = ({ photo }) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  rel("rId1", "styles", "styles.xml") +
  rel("rId2", "settings", "settings.xml") +
  rel("rId3", "numbering", "numbering.xml") +
  rel("rId4", "footnotes", "footnotes.xml") +
  (photo ? rel("rId10", "image", "media/image1.png") : "") +
  `</Relationships>`;
const RELS =
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  rel("rId1", "officeDocument", "word/document.xml") +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
  rel("rId3", "extended-properties", "docProps/app.xml") +
  `</Relationships>`;
const CT = "application/vnd.openxmlformats-officedocument";
const TYPES =
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>` +
  `<Override PartName="/word/document.xml" ContentType="${CT}.wordprocessingml.document.main+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="${CT}.wordprocessingml.styles+xml"/>` +
  `<Override PartName="/word/settings.xml" ContentType="${CT}.wordprocessingml.settings+xml"/>` +
  `<Override PartName="/word/numbering.xml" ContentType="${CT}.wordprocessingml.numbering+xml"/>` +
  `<Override PartName="/word/footnotes.xml" ContentType="${CT}.wordprocessingml.footnotes+xml"/>` +
  `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
  `<Override PartName="/docProps/app.xml" ContentType="${CT}.extended-properties+xml"/>` +
  `</Types>`;
const CORE =
  `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
  `<dc:title>Field walls of Low Pasture</dc:title><dc:creator>Wren Ashdown</dc:creator><cp:lastModifiedBy>Wren Ashdown</cp:lastModifiedBy><cp:revision>3</cp:revision>` +
  `<dcterms:created xsi:type="dcterms:W3CDTF">2026-11-02T09:00:00Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">2026-11-08T16:20:00Z</dcterms:modified></cp:coreProperties>`;
const APP = `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Office Word</Application><DocSecurity>0</DocSecurity><Pages>1</Pages></Properties>`;

// ---------------------------------------------------------------- the photo: a flat PNG

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
const chunk = (type, data) => Buffer.concat([u32(data.length), Buffer.from(type, "ascii"), data, u32(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])))]);
/** A small grey-green stone texture, enough for Word to show something. */
function png(w = 90, h = 50) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const v = ((x * 7 + y * 13) % 17) * 3;
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = 120 + v;
      raw[o + 1] = 128 + v;
      raw[o + 2] = 110 + v;
    }
  }
  const ihdr = Buffer.concat([u32(w), u32(h), Buffer.from([8, 2, 0, 0, 0])]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- the zip

/** A zip of `files` ({ name: Buffer|string }), deflated, every entry dated 2026-11-08 16:20. */
function zip(files) {
  const time = (16 << 11) | (20 << 5);
  const date = ((2026 - 1980) << 9) | (11 << 5) | 8;
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const comp = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const fname = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(fname.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, fname, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(time, 12);
    cen.writeUInt16LE(date, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(fname.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, fname);
    offset += 30 + fname.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** The survey report as a .docx (a Buffer). */
export function surveyDocx({ photo = false } = {}) {
  return zip({
    "[Content_Types].xml": TYPES,
    "_rels/.rels": RELS,
    "docProps/core.xml": CORE,
    "docProps/app.xml": APP,
    "word/document.xml": document({ photo }),
    "word/styles.xml": STYLES,
    "word/settings.xml": SETTINGS,
    "word/numbering.xml": NUMBERING,
    "word/footnotes.xml": FOOTNOTES,
    "word/_rels/document.xml.rels": docRels({ photo }),
    ...(photo ? { "word/media/image1.png": png() } : {}),
  });
}
