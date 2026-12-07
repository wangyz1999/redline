import { describe, expect, it } from "vitest";
import {
  accept,
  changeAmount,
  citeLabel,
  cleanText,
  docStats,
  harvestColors,
  harvestMacros,
  isTexRoot,
  langOf,
  numberTex,
  parse,
  parseBib,
  readConfig,
  scanTex,
  suggestEdit,
  texBibFiles,
  texColor,
  texGraphicsPath,
  texHeadings,
  texInline,
  texInputs,
  texMagic,
  texTitle,
  texToPlain,
  toChangesLatex,
  withChangesPackage,
  writeConfig,
} from "../src/core/index.js";

const PAPER = String.raw`\documentclass{article}
\usepackage{graphicx}
\newcommand{\model}{\textsc{Atlas}\xspace}
\newcommand{\rev}[1]{\textcolor{revcolor}{#1}}
\newcommand{\R}{\mathbb{R}}
\DeclareMathOperator*{\argmax}{arg\,max}
\definecolor{revcolor}{HTML}{008080}
\graphicspath{{figures/}}
\title{A Study}
\begin{document}
\maketitle
\begin{abstract}
We study QQcross-view'' agents with \model.
\end{abstract}
\section{Introduction}\label{sec:intro}
Agents act in $\R^n$~\citep{wang2025,lee2024}. See Sec.~\ref{sec:method} and Fig.~\ref{fig:a}.
% a comment with {braces
\subsection{Setup}
Text--more text---and 50\% of it.
\section{Method}
\label{sec:method}
\begin{figure}[t]
  \centering
  \includegraphics[width=\linewidth]{overview}
  \caption{The overview.}\label{fig:a}
\end{figure}
\begin{equation}
  x = \argmax_y f(y) \label{eq:x}
\end{equation}
\begin{align}
  a &= b \\
  c &= d \nonumber \\
  e &= f \label{eq:e}
\end{align}
\appendix
\section{Details}\label{sec:app}
\input{sections/extra}
\bibliography{refs,more}
\end{document}
`.replace(/QQ/g, "``");

describe("lang", () => {
  it("knows LaTeX files by extension", () => {
    expect(langOf("/a/paper.tex")).toBe("latex");
    expect(langOf("C:\\x\\Main.TEX")).toBe("latex");
    expect(langOf("/a/post.md")).toBe("markdown");
    expect(langOf(null)).toBe("markdown");
  });
});

describe("unsupported command ranges", () => {
  it("keeps the star and adjacent arguments together without consuming prose or another command", () => {
    const src = String.raw`Before \customBox* [{a]b}] {one {two}}{three} after \textbf{known} \LaTeX.`;
    const [custom, known, symbol] = scanTex(src).commands;
    expect(src.slice(custom.start, custom.fallbackEnd)).toBe(String.raw`\customBox* [{a]b}] {one {two}}{three}`);
    expect(custom.args).toEqual([]);
    expect(known.fallbackEnd).toBeUndefined();
    expect(symbol.fallbackEnd).toBeUndefined();
  });

  it("keeps multiline argument groups and leaves known macros and unfinished arguments alone", () => {
    const src = String.raw`\newcommand{\known}[1]{#1}
\known{body}
\customBox{first
  \textit{second}}
\incomplete{unfinished`;
    const commands = scanTex(src, undefined, harvestMacros(src)).commands;
    const [known, custom, incomplete] = ["known", "customBox", "incomplete"].map((name) => commands.find((c) => c.name === name)!);
    expect(known.fallbackEnd).toBeUndefined();
    expect(src.slice(custom.start, custom.fallbackEnd)).toBe(String.raw`\customBox{first
  \textit{second}}`);
    expect(incomplete.fallbackEnd).toBe(incomplete.nameEnd);
  });
});

describe("font declarations", () => {
  it("records declarations with their own brace scopes and distinguishes text arguments", () => {
    const src = String.raw`{\large\bfseries First {\itshape Second}} plain
\textbf{\small Third}
% {\large Comment}
$\text{\large Math}$
`;
    const scan = scanTex(src);
    expect(scan.fontGroups.map((group) => ({
      source: src.slice(group.open, group.close),
      argument: group.argument,
      declarations: group.declarations.map((command) => command.name),
    }))).toEqual([
      { source: String.raw`{\itshape Second}`, argument: false, declarations: ["itshape"] },
      { source: String.raw`{\large\bfseries First {\itshape Second}}`, argument: false, declarations: ["large", "bfseries"] },
      { source: String.raw`{\small Third}`, argument: true, declarations: ["small"] },
    ]);
    expect(scan.fontGroups.flatMap((group) => group.declarations).every((command) => command.fallbackEnd === undefined)).toBe(true);
  });
});

describe("parse in LaTeX", () => {
  it("does not take ``quotes'' for code spans", () => {
    const src = "``a'' and {++b++} and ``c''";
    expect(parse(src).changes).toHaveLength(0); // markdown: between backtick runs is code
    expect(parse(src, "latex").changes).toHaveLength(1);
    expect(cleanText(src, "latex")).toBe("``a'' and b and ``c''");
  });
  it("leaves markup in verbatim literal", () => {
    const src = "\\verb|{++x++}| \\begin{verbatim}\n{--y--}\n\\end{verbatim} {++z++}";
    expect(parse(src, "latex").changes.map((c) => c.newText)).toEqual(["z"]);
  });
  it("accepts and rejects with the dialect", () => {
    expect(accept("``q'' {++x++} ``r''", undefined, "latex")).toBe("``q'' x ``r''");
  });
});

describe("scanTex", () => {
  const scan = scanTex(PAPER, undefined, harvestMacros(PAPER));
  it("finds the document body", () => {
    expect(PAPER.slice(scan.docBeginStart!, scan.docBegin!)).toBe("\\begin{document}");
    expect(PAPER.slice(scan.docEnd!, scan.docEnd! + 14)).toBe("\\end{document}");
  });
  it("finds headings with levels and titles", () => {
    const hs = texHeadings(scan);
    expect(hs.map((h) => [h.level, h.title.text])).toEqual([
      [1, "Introduction"],
      [2, "Setup"],
      [1, "Method"],
      [1, "Details"],
    ]);
  });
  it("reads arguments of known commands", () => {
    const cite = scan.commands.find((c) => c.name === "citep")!;
    expect(cite.args[2]?.text).toBe("wang2025,lee2024");
    const g = scan.commands.find((c) => c.name === "includegraphics")!;
    expect(g.args[0]?.text).toBe("width=\\linewidth");
    expect(g.args[1]?.text).toBe("overview");
  });
  it("finds math of every kind", () => {
    const kinds = scan.math.map((m) => m.env ?? (m.display ? "display" : "inline"));
    expect(kinds).toEqual(["inline", "equation", "align"]);
    expect(PAPER.slice(scan.math[0].open, scan.math[0].close)).toBe("\\R^n");
  });
  it("finds comments, which hide braces from the scanner", () => {
    expect(scan.comments).toHaveLength(1);
    expect(scan.comments[0].full).toBe(true);
    // the `{` in the comment did not swallow the rest: \subsection was still found
    expect(scan.commands.some((c) => c.name === "subsection")).toBe(true);
  });
  it("finds the characters LaTeX prints differently", () => {
    const texts = scan.specials.map((s) => s.text);
    expect(texts).toContain("“");
    expect(texts).toContain("”");
    expect(texts).toContain("–");
    expect(texts).toContain("—");
    expect(texts).toContain("%");
    expect(texts).toContain("\u00a0");
  });
  it("finds environments with their extents", () => {
    const fig = scan.envs.find((e) => e.name === "figure")!;
    expect(PAPER.slice(fig.start, fig.beginEnd)).toBe("\\begin{figure}[t]");
    expect(PAPER.slice(fig.endStart, fig.end)).toBe("\\end{figure}");
    expect(scan.envs.find((e) => e.name === "document")!.depth).toBe(0);
    expect(fig.depth).toBe(1);
  });
  it("is not confused by CriticMarkup braces or a % in a note", () => {
    const src = "\\textbf{a {++b++} c} {==x==}{>>@human: cut 50% here<<} \\emph{d}";
    const s = scanTex(src);
    const bf = s.commands.find((c) => c.name === "textbf")!;
    expect(bf.args[0]?.text).toBe("a {++b++} c");
    expect(s.comments).toHaveLength(0);
    expect(s.commands.find((c) => c.name === "emph")?.args[0]?.text).toBe("d");
  });
  it("lists inputs, bibliographies and graphics paths", () => {
    expect(texInputs(scan)).toEqual(["sections/extra"]);
    expect(texBibFiles(scan)).toEqual(["refs.bib", "more.bib"]);
    expect(texGraphicsPath(scan)).toEqual(["figures/"]);
  });
});

describe("macros", () => {
  it("harvests definitions of every form", () => {
    const m = harvestMacros(PAPER);
    expect(m.model).toMatchObject({ args: 0, body: "\\textsc{Atlas}\\xspace" });
    expect(m.rev).toMatchObject({ args: 1 });
    expect(m.argmax).toMatchObject({ op: true, star: true, body: "arg\\,max" });
    expect(harvestMacros("\\def\\foo#1#2{#2#1}").foo).toMatchObject({ args: 2, body: "#2#1" });
    expect(harvestMacros("\\newcommand{\\x}[2][d]{#1#2}").x).toMatchObject({ args: 2, opt: "d" });
  });
  it("reads colors", () => {
    expect(harvestColors(PAPER).revcolor).toBe("#008080");
    expect(texColor("D1383D", "HTML", {})).toBe("#D1383D");
    expect(texColor("0,0.5,1", "rgb", {})).toBe("rgb(0,128,255)");
    expect(texColor("revcolor", undefined, harvestColors(PAPER))).toBe("#008080");
    expect(texColor("red!50!black", undefined, {})).toBe("red");
    expect(texColor("x{y}", undefined, {})).toBeNull();
    expect(texInline("\\textcolor[HTML]{2F6FDE}{hi}", {})[0]).toMatchObject({ t: "style", color: "#2F6FDE" });
  });
});

describe("numberTex", () => {
  const scan = scanTex(PAPER, undefined, harvestMacros(PAPER));
  const nums = numberTex(PAPER, scan);
  it("numbers sections, the appendix with letters", () => {
    expect(nums.labels["sec:intro"]).toMatchObject({ num: "1", kind: "section" });
    expect(nums.labels["sec:method"]).toMatchObject({ num: "2", kind: "section" });
    expect(nums.labels["sec:app"]).toMatchObject({ num: "A", kind: "section" });
  });
  it("numbers floats and equations", () => {
    expect(nums.labels["fig:a"]).toMatchObject({ num: "1", kind: "figure" });
    expect(nums.labels["eq:x"]).toMatchObject({ num: "1", kind: "equation" });
    // the second align row is \nonumber: the third row is (3)
    expect(nums.labels["eq:e"]).toMatchObject({ num: "3", kind: "equation" });
  });
  it("gives subsections dotted numbers", () => {
    const setup = texHeadings(scan).find((h) => h.title.text === "Setup")!;
    expect(nums.headings[setup.start]).toBe("1.1");
  });
});

describe("texInline and texToPlain", () => {
  it("expands user macros and styles", () => {
    const m = harvestMacros(PAPER);
    expect(texTitle("Using \\model for $x$", m)).toBe("Using Atlas for x");
    const nodes = texInline("\\rev{new} \\textbf{b}", { macros: m, colors: harvestColors(PAPER) });
    expect(nodes[0]).toMatchObject({ t: "style", style: "color", color: "#008080" });
  });
  it("reduces a paper to its prose", () => {
    const plain = texToPlain(PAPER, harvestMacros(PAPER));
    expect(plain).not.toContain("documentclass");
    expect(plain).not.toContain("a comment");
    expect(plain).toContain("We study “cross-view” agents with Atlas.");
    expect(plain).toContain("The overview.");
    expect(plain).toContain("Text–more text—and 50% of it.");
  });
});

describe("LaTeX budgets", () => {
  it("reads and writes settings as a % comment", () => {
    const src = "% redline: limit=250 unit=words sections=h1\n\\section{A}\nx";
    expect(readConfig(src).config).toMatchObject({ limit: 250, unit: "words", sections: "h1" });
    const next = writeConfig("\\section{A}\n", { limit: 100, eol: "lf", sections: "h1", compact: "off", unit: "words" }, "latex");
    expect(next.split("\n")[0]).toBe("% redline: limit=100 unit=words sections=h1");
  });
  it("counts the abstract and each section on its own", () => {
    const src = `% redline: limit=6 unit=words\n${PAPER}`;
    const s = docStats(src, {}, "latex");
    const titles = s.sections.map((x) => x.title);
    // \maketitle prints nothing here (the title is in the preamble): no front matter section;
    // Setup is a level-2 heading, inside Introduction
    expect(titles).toEqual(["Abstract", "Introduction", "Method", "Details"]);
    expect(docStats(src, { sections: "h2" }, "latex").sections.map((x) => x.title)).toContain("Setup");
    const abs = s.sections.find((x) => x.title === "Abstract")!;
    expect(abs.exportText).toBe("We study “cross-view” agents with Atlas.");
    expect(abs.counted.words).toBe(6);
    expect(abs.over).toBe(false);
    expect(s.sections.find((x) => x.title === "Introduction")!.over).toBe(true);
  });

  it("prints a makecell's text without its alignment", () => {
    expect(texToPlain("\\makecell[l]{Round won\\\\outcome}")).toBe("Round won\noutcome");
  });

  it("files a suggestion in the abstract under the abstract, not the front matter around it", () => {
    const src = "\\begin{document}\nBy Ann.\n\\begin{abstract}\nWe {++really ++}study.\n\\end{abstract}\n\\section{A}\nText.";
    const s = docStats(src, {}, "latex");
    expect(s.sections.map((x) => [x.title, x.pending])).toEqual([
      ["Front matter", 0],
      ["Abstract", 1],
      ["A", 0],
    ]);
  });
});

describe("bib", () => {
  const bib = parseBib(String.raw`@article{wang2025,
    title = {Cross-View {Agents}},
    author = {Wang, Yunzhe and Lee, Ann and Kim, Bo},
    year = 2025,
  }
  @inproceedings{lee2024, author = "Ann Lee and Bo Kim", title = "T", year = "2024"}
  @misc{org, author = {{OpenAI}}, year = {2023}}
  @string{x = "y"}`);
  it("parses entries", () => {
    expect(Object.keys(bib)).toEqual(["wang2025", "lee2024", "org"]);
    expect(bib.wang2025).toMatchObject({ authors: ["Wang", "Lee", "Kim"], year: "2025", title: "Cross-View Agents" });
    expect(bib.lee2024.authors).toEqual(["Lee", "Kim"]);
    expect(bib.org.authors).toEqual(["OpenAI"]);
  });
  it("labels citations by command", () => {
    expect(citeLabel("citet", ["wang2025"], bib).text).toBe("Wang et al. (2025)");
    expect(citeLabel("citep", ["wang2025", "lee2024"], bib).text).toBe("(Wang et al., 2025; Lee and Kim, 2024)");
    expect(citeLabel("citep", ["nope"], bib)).toEqual({ text: "(?nope)", missing: ["nope"] });
  });
});

describe("changes export", () => {
  it("turns suggestions into changes-package commands", () => {
    const src = "We {--very --}train {++big ++}models and {~~report~>show~~} results.{>>@claude: tighter, 50% shorter<<}";
    expect(toChangesLatex(src)).toBe(
      "We \\deleted{very }train \\added{big }models and \\replaced{show}{report} results.\\comment{claude: tighter, 50\\% shorter}",
    );
  });
  it("writes changes LaTeX cannot carry as accepted", () => {
    expect(toChangesLatex("a & b \\\\{++\nc & d \\\\++}")).toBe("a & b \\\\\nc & d \\\\");
    expect(toChangesLatex("$x {++ + y++}$")).toBe("$x  + y$");
  });
  it("loads the package once, on the line of \\begin{document}", () => {
    const src = "\\documentclass{article}\n\\begin{document}\nx\n\\end{document}";
    const out = withChangesPackage(src);
    expect(out).toContain("\\usepackage{changes}\\begin{document}");
    expect(withChangesPackage(out)).toBe(out);
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
  });
});

describe("project helpers", () => {
  it("reads magic comments and roots", () => {
    expect(texMagic("% !TEX root = ../main.tex\n% !TeX program = xelatex\n")).toEqual({ root: "../main.tex", program: "xelatex" });
    expect(isTexRoot(PAPER)).toBe(true);
    expect(isTexRoot("% \\documentclass{x}\n\\section{A}")).toBe(false);
  });
});

describe("suggesting in LaTeX", () => {
  it("reads ``quotes'' as text, not a code span", () => {
    const src = "He said ``{++very ++}good'' and ``fine''.";
    // inside the insertion: an edit there extends it instead of nesting a new one
    const at = src.indexOf("very") + 2;
    expect(suggestEdit(src, at, at, "X", { lang: "latex" }).text).toBe("He said ``{++veXry ++}good'' and ``fine''.");
    // read as markdown, the quotes would make a code span that hides the insertion
    expect(suggestEdit(src, at, at, "X").text).not.toBe("He said ``{++veXry ++}good'' and ``fine''.");
  });
});

describe("change amounts", () => {
  it("counts a change in the budget's unit", () => {
    const md = parse("We {~~test~>evaluate it~~} here.").changes[0];
    expect(changeAmount(md, "chars")).toBe(7);
    expect(changeAmount(md, "words")).toBe(1);
    const tex = parse("We {++\\textbf{really} ++}test.", "latex").changes[0];
    expect(changeAmount(tex, "words", "lf", "latex")).toBe(1);
    expect(changeAmount(tex, "chars", "lf", "latex")).toBe(6);
  });
});
