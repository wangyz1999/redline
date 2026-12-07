import { describe, expect, it } from "vitest";
import { argKeys, citeLabel, cleanLine, closestKeys, harvestMacros, labelTarget, macroDefs, numberTex, parseBib, parseTexBib, refUses, scanTex } from "../src/core/index.js";

const DOC = String.raw`\documentclass{article}
\newcommand{\model}{\textsc{Atlas}\xspace}
% \newcommand{\old}{gone}
\def\R{\mathbb{R}}
\begin{document}
\section{Method}\label{sec:method}
We train \model{} on $\R^n$. See Fig.~\ref{fig:a}, Eq.~\eqref{eq:x} and \cref{fig:a,sec:method}.

\begin{figure}[t]
  \centering
  \includegraphics[width=\linewidth]{overview}
  \caption{The \model{} overview.}\label{fig:a}
\end{figure}
\begin{table}[h]
  \caption{Scores.}\label{tab:s}
  \begin{tabular}{lr}
    A & 1 \\
  \end{tabular}
\end{table}
\begin{equation}
  x = y \label{eq:x}
\end{equation}
Some text before a stray label.\label{txt:a} And after.
\end{document}
`;

const macros = harvestMacros(DOC);
const scan = scanTex(DOC, undefined, macros);
const nums = numberTex(DOC, scan);

describe("label targets", () => {
  it("records where each label is", () => {
    expect(DOC.startsWith("\\label{fig:a}", nums.labels["fig:a"].at)).toBe(true);
    expect(DOC.startsWith("\\label{eq:x}", nums.labels["eq:x"].at)).toBe(true);
  });
  it("finds the figure, its caption and image", () => {
    const t = labelTarget(DOC, scan, nums.labels["fig:a"].at, "figure", macros);
    expect(t).toMatchObject({ kind: "float", env: "figure", caption: "The \\model{} overview.", images: ["overview"], table: null });
  });
  it("finds a table's tabular", () => {
    const t = labelTarget(DOC, scan, nums.labels["tab:s"].at, "table", macros);
    expect(t.kind).toBe("float");
    if (t.kind === "float") {
      expect(t.table?.spec).toBe("lr");
      expect(t.table?.body).toContain("A & 1");
    }
  });
  it("finds the equation", () => {
    const t = labelTarget(DOC, scan, nums.labels["eq:x"].at, "equation", macros);
    expect(t).toMatchObject({ kind: "math", env: "equation" });
    if (t.kind === "math") expect(t.tex).toContain("x = y");
  });
  it("finds the section and the start of its text", () => {
    const t = labelTarget(DOC, scan, nums.labels["sec:method"].at, "section", macros);
    expect(t).toMatchObject({ kind: "section", title: "Method" });
    if (t.kind === "section") {
      expect(t.text.startsWith("We train Atlas on")).toBe(true);
      // its first paragraph, as source
      expect(DOC.slice(t.lead.from, t.lead.to)).toBe(String.raw`We train \model{} on $\R^n$. See Fig.~\ref{fig:a}, Eq.~\eqref{eq:x} and \cref{fig:a,sec:method}.`);
    }
  });
  it("falls back to the paragraph", () => {
    const t = labelTarget(DOC, scan, nums.labels["txt:a"].at, "other", macros);
    expect(t.kind).toBe("text");
    if (t.kind === "text") expect(t.text).toContain("Some text before a stray label.");
  });
});

describe("references and definitions", () => {
  it("lists where labels are referenced", () => {
    const uses = refUses(scan);
    expect(uses["fig:a"]).toHaveLength(2);
    expect(uses["sec:method"]).toHaveLength(1);
    expect(uses["eq:x"]).toHaveLength(1);
  });
  it("gives each key of a command with its offsets", () => {
    const c = scan.commands.find((x) => x.name === "cref")!;
    const keys = argKeys(c);
    expect(keys.map((k) => k.key)).toEqual(["fig:a", "sec:method"]);
    for (const k of keys) expect(DOC.slice(k.start, k.end)).toBe(k.key);
  });
  it("finds macro definitions, not commented ones", () => {
    const defs = macroDefs(DOC);
    expect(DOC.startsWith("\\newcommand{\\model}", defs.model)).toBe(true);
    expect(DOC.startsWith("\\def\\R", defs.R)).toBe(true);
    expect(defs.old).toBeUndefined();
  });
});

describe("closest keys", () => {
  const keys = ["zhai2023investigating", "wang2025", "lee2024", "sec:method", "sec:methods-extra"];
  it("suggests a key the typed one starts", () => {
    expect(closestKeys("zhai2023", keys)[0]).toBe("zhai2023investigating");
  });
  it("suggests near typos", () => {
    expect(closestKeys("wnag2025", keys)[0]).toBe("wang2025");
    expect(closestKeys("sec:metod", keys)[0]).toBe("sec:method");
  });
  it("suggests nothing far away", () => {
    expect(closestKeys("smith1999", keys)).toEqual([]);
  });
});

describe("clean lines", () => {
  it("maps a source position to its line in the clean text", () => {
    const src = "a\n{--b\nc--}\nd {>>note\nmore<<}\ne";
    // the deletion leaves its line break: "a", "", "d", "e"
    expect(cleanLine(src, src.indexOf("d"))).toBe(3);
    expect(cleanLine(src, src.lastIndexOf("e"))).toBe(4);
    // inside a change: where the change starts
    expect(cleanLine(src, src.indexOf("c--"))).toBe(2);
  });
});

describe("bibliography details", () => {
  const bib = parseBib(String.raw`@inproceedings{zhai2023,
  title = {Investigating the {Catastrophic} Forgetting},
  author = {Zhai, Yuexiang and Tong, Shengbang and others},
  booktitle = {Conference on Parsimony and Learning},
  year = {2023},
  doi = {https://doi.org/10.1000/xyz},
}
@article{lee2024,
  title = {A Study},
  author = {Jane Lee},
  journal = {arXiv preprint arXiv:2401.01234},
  year = 2024
}
@misc{web,
  title = {Page},
  eprint = {2402.00001},
  archivePrefix = {arXiv},
  url = {https://example.org/page}
}`);
  it("reads full names, venue and links", () => {
    expect(bib.zhai2023).toMatchObject({ names: ["Yuexiang Zhai", "Shengbang Tong"], venue: "Conference on Parsimony and Learning", doi: "10.1000/xyz" });
    expect(bib.lee2024).toMatchObject({ names: ["Jane Lee"], arxiv: "2401.01234" });
    expect(bib.web).toMatchObject({ arxiv: "2402.00001", url: "https://example.org/page" });
  });
  it("records where each entry starts", () => {
    expect(bib.lee2024.at).toBeGreaterThan(0);
  });
});

describe("inline LaTeX bibliographies", () => {
  const source = String.raw`
\bibitem{stray} Outside the bibliography.
\begin{thebibliography}{9}
% \bibitem{commented}
\bibitem{first} A. Author, \emph{First work}.
\bibitem[Custom]{custom} A \textbf{custom} entry
  on two lines.
\bibitem{second} B. Author, {~~Draft~>Second~~} work.
\end{thebibliography}
\begin{thebibliography}{9}
\bibitem[Example et~al.(2024a)Example and Sample]{example} Third work.
\bibitem{other} Fourth work.
\end{thebibliography}
`;
  const bib = parseTexBib(source);

  it("keeps labels, formatted entry text and source locations", () => {
    expect(Object.keys(bib)).toEqual(["first", "custom", "second", "example", "other"]);
    expect(bib.first).toMatchObject({ label: "1", text: "A. Author, First work.", at: source.indexOf("\\bibitem{first}") });
    expect(bib.custom).toMatchObject({ label: "Custom", text: "A custom entry on two lines." });
    expect(bib.second).toMatchObject({ label: "2", text: "B. Author, Second work." });
    expect(bib.other.label).toBe("1");
  });

  it("renders numbered, custom and author–year citations", () => {
    expect(citeLabel("cite", ["second", "custom", "missing"], bib)).toEqual({ text: "[2, Custom, ?missing]", missing: ["missing"] });
    expect(citeLabel("citenum", ["first"], bib).text).toBe("1");
    expect(citeLabel("citet", ["example"], bib).text).toBe("Example et al. (2024a)");
  });
});
