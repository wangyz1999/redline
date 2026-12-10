import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { applyView, docxView, exportTracked, readDocx, viewBlocks } from "../src/core/index.ts";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const p = (inner: string, style?: string, num?: string) =>
  `<w:p w:rsidR="00A1">${style || num ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${num ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr>` : ""}</w:pPr>` : ""}${inner}</w:p>`;
const r = (text: string, rPr = "") => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;

const BODY = [
  p(r("Garden Robots"), "Title"),
  p(r("Introduction"), "Heading1"),
  p(`<w:bookmarkStart w:id="0" w:name="intro"/>${r("The robot ")}${r("waters", "<w:b/>")}${r(" plants when the soil is dry.")}<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="1"/></w:r><w:bookmarkEnd w:id="0"/>`),
  p(`${r("See ")}<w:hyperlink r:id="rId9">${r("our site", '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>${r(" for data.")}`),
  p(`${r("As shown in ")}<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> REF fig1 \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r("Figure 1")}<w:r><w:fldChar w:fldCharType="end"/></w:r>${r(", water use fell.")}`),
  p(r("the timer runs daily"), undefined, "1"),
  p(""),
  `<w:tbl><w:tblPr/><w:tr><w:tc>${p(r("Method"))}</w:tc><w:tc>${p(r("Water"))}</w:tc></w:tr><w:tr><w:tc>${p(r("Timer"))}</w:tc><w:tc>${p(r("12 L"))}</w:tc></w:tr></w:tbl>`,
  p(`${r("Kept ")}<w:ins w:id="5" w:author="Sam" w:date="2026-01-01T00:00:00Z">${r("tracked ")}</w:ins>${r("text.")}`),
  `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>`,
].join("");

function makeDocx(body = BODY): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    "_rels/.rels": strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    "word/_rels/document.xml.rels": strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org" TargetMode="External"/></Relationships>'),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${body}</w:body></w:document>`),
    "word/styles.xml": strToU8(
      `<?xml version="1.0"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>`,
    ),
    "word/numbering.xml": strToU8(
      `<?xml version="1.0"?><w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    ),
  });
}

const documentXml = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)["word/document.xml"]);

describe("reading a Word file", () => {
  it("shows its text as markdown with atoms locked", () => {
    const view = docxView(readDocx(makeDocx()));
    expect(view).toBe(
      [
        "# Garden Robots",
        "# Introduction",
        "The robot **waters** plants when the soil is dry.⟦0:footnote⟧",
        "See our site for data.",
        "As shown in ⟦1:field Figure 1⟧, water use fell.",
        "- the timer runs daily",
        "| Method | Water |\n| --- | --- |\n| Timer | 12 L |",
        "Kept tracked text.",
      ].join("\n\n") + "\n",
    );
  });

  it("escapes text that would read as markdown", () => {
    const view = docxView(readDocx(makeDocx(p(r("1. Not a list * star")) + p(r("a|b")))));
    expect(view).toBe("1\\. Not a list \\* star\n\na\\|b\n");
    expect(viewBlocks(view).map((b) => (b.kind === "para" ? b.content : ""))).toEqual(["1. Not a list * star", "a|b"]);
  });
});

describe("applying the view", () => {
  it("keeps a picture that sits alone in its paragraph", () => {
    const pic = p('<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:docPr id="1" name="Picture 1" descr="North face"/></wp:inline></w:drawing></w:r>');
    const bytes = makeDocx(p(r("Field notes"), "Heading1") + pic + p(r("The wall faces north.")));
    const model = readDocx(bytes);
    const view = docxView(model);
    expect(view).toMatch(/^⟦0:[^⟧]*⟧$/m);
    const same = applyView(model, view);
    expect(same.changed + same.added + same.removed).toBe(0);
    expect(documentXml(same.bytes)).toBe(documentXml(bytes));
    const edited = applyView(model, view.replace("faces north", "faces the north"));
    expect(edited.changed).toBe(1);
    expect(documentXml(edited.bytes)).toContain("North face");
    expect(() => exportTracked(model, view.replace("faces north", "{~~faces north~>faces the north~~}"))).not.toThrow();
  });

  it("leaves the file as it was when nothing changed", () => {
    const bytes = makeDocx();
    const model = readDocx(bytes);
    const out = applyView(model, docxView(model));
    expect(out.changed + out.added + out.removed).toBe(0);
    expect(documentXml(out.bytes)).toBe(documentXml(bytes));
    // every other part byte for byte
    const a = unzipSync(bytes);
    const b = unzipSync(out.bytes);
    for (const name of Object.keys(a)) expect(strFromU8(b[name])).toBe(strFromU8(a[name]));
  });

  it("changes text and keeps formatting, links, bookmarks and atoms", () => {
    const model = readDocx(makeDocx());
    const view = docxView(model).replace("soil is dry.", "soil is parched.").replace("our site", "our web site").replace("| 12 L |", "| 11 L |");
    const out = applyView(model, view);
    expect(out.changed).toBe(3);
    const xml = documentXml(out.bytes);
    expect(xml).toContain("parched.");
    expect(xml).toContain('<w:bookmarkStart w:id="0" w:name="intro"/>');
    expect(xml).toContain('<w:footnoteReference w:id="1"/>');
    expect(xml).toMatch(/<w:hyperlink r:id="rId9"><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/><\/w:rPr><w:t xml:space="preserve">our web site<\/w:t><\/w:r><\/w:hyperlink>/);
    expect(docxView(readDocx(out.bytes))).toBe(view);
  });

  it("adds a paragraph with the style of its prefix and removes one", () => {
    const model = readDocx(makeDocx());
    const view = docxView(model).replace("# Introduction\n\n", "# Introduction\n\nA new first line.\n\n").replace("See our site for data.\n\n", "");
    const out = applyView(model, view);
    expect([out.added, out.removed]).toEqual([1, 1]);
    const again = docxView(readDocx(out.bytes));
    expect(again).toBe(view);
  });

  it("keeps open suggestions out and applies accepted text", () => {
    const model = readDocx(makeDocx());
    const view = docxView(model).replace("soil is dry", "soil is {~~dry~>parched~~}").replace("for data.", "for data.{>>@sam: link ok?<<}");
    const xml = documentXml(applyView(model, view).bytes);
    expect(xml).toContain("soil is dry.");
    expect(xml).not.toContain("parched");
    expect(xml).not.toContain("link ok");
  });

  it("refuses edits it cannot make as content", () => {
    const model = readDocx(makeDocx());
    expect(() => applyView(model, docxView(model).replace("Kept tracked text.", "Kept text."))).toThrow(/tracked changes/);
    expect(() => applyView(model, docxView(model).replace("⟦0:footnote⟧", ""))).toThrow(/removed/);
    expect(() => applyView(model, docxView(model).replace("| Timer | 12 L |", "| Timer | 12 L |\n| Robot | 7 L |"))).toThrow(/rows or columns/);
  });

  it("notes a style change and keeps the style", () => {
    const model = readDocx(makeDocx());
    const out = applyView(model, docxView(model).replace("# Introduction", "## Introduction"));
    expect(out.notes.join(" ")).toMatch(/style/);
    expect(out.changed).toBe(0);
  });
});

describe("exporting tracked changes", () => {
  it("writes suggestions as revisions and threads as comments", () => {
    const model = readDocx(makeDocx());
    const view = docxView(model)
      .replace("soil is dry", "soil is {~~dry~>parched~~}")
      .replace("See our site", "See {==our site==}{>>@sam: is this the right link?<<}{>>@claude: yes, the lab page<<}");
    const out = exportTracked(model, view, { author: "claude", date: "2026-12-06T00:00:00Z" });
    const files = unzipSync(out.bytes);
    const xml = strFromU8(files["word/document.xml"]);
    expect(xml).toMatch(/<w:del w:id="\d+" w:author="claude" w:date="2026-12-06T00:00:00Z"><w:r><w:t xml:space="preserve">|<w:delText xml:space="preserve">dry<\/w:delText>/);
    expect(xml).toContain("<w:delText xml:space=\"preserve\">dry</w:delText>");
    expect(xml).toMatch(/<w:ins [^>]*><w:r><w:t xml:space="preserve">parched<\/w:t><\/w:r><\/w:ins>/);
    expect(xml).toMatch(/<w:commentRangeStart w:id="(\d+)"\/>/);
    const comments = strFromU8(files["word/comments.xml"]);
    expect(comments).toContain('w:author="sam"');
    expect(comments).toContain("is this the right link?");
    expect(comments).toContain("yes, the lab page");
    const ex = strFromU8(files["word/commentsExtended.xml"]);
    expect(ex).toMatch(/w15:paraIdParent=/);
    expect(strFromU8(files["[Content_Types].xml"])).toContain("/word/comments.xml");
    expect(strFromU8(files["word/_rels/document.xml.rels"])).toContain('Target="comments.xml"');
    // the tracked copy still reads as the original text (deleted text is not shown)
    expect(docxView(readDocx(out.bytes))).toContain("soil is parched");
  });
});
