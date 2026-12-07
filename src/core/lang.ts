/**
 * The kinds of documents redline reviews. Suggestions and comments are CriticMarkup in all
 * of them; what differs is what counts as literal code (markdown and Typst code spans and
 * fences, LaTeX verbatim, where a backtick opens a quotation mark), how settings are written,
 * and how the page shows the text around the markup.
 *
 * `Lang` is what the parsing core needs: how to read the text. `Format` is what the file is:
 * MDX, Quarto and R Markdown read as markdown with a few extra constructs, and a Word file
 * is reviewed through a markdown view of its text (see `docx/`).
 */
export type Lang = "markdown" | "latex" | "typst" | "plain";

export type Format = "markdown" | "mdx" | "quarto" | "rmarkdown" | "latex" | "typst" | "text" | "docx";

const FORMATS: [RegExp, Format][] = [
  [/\.(tex|ltx|latex)$/i, "latex"],
  [/\.typ$/i, "typst"],
  [/\.mdx$/i, "mdx"],
  [/\.qmd$/i, "quarto"],
  [/\.rmd$/i, "rmarkdown"],
  [/\.(txt|text)$/i, "text"],
  [/\.docx$/i, "docx"],
];

/** Every extension redline opens, lower case. */
export const DOC_EXTENSIONS = [".md", ".markdown", ".mdx", ".qmd", ".rmd", ".txt", ".text", ".tex", ".ltx", ".latex", ".typ", ".docx"];

export const FORMAT_LABEL: Record<Format, string> = {
  markdown: "Markdown",
  mdx: "MDX",
  quarto: "Quarto",
  rmarkdown: "R Markdown",
  latex: "LaTeX",
  typst: "Typst",
  text: "Text",
  docx: "Word",
};

export function formatOf(path: string | null | undefined): Format {
  if (!path) return "markdown";
  for (const [re, f] of FORMATS) if (re.test(path)) return f;
  return "markdown";
}

export function langOf(path: string | null | undefined): Lang {
  return langOfFormat(formatOf(path));
}

export function langOfFormat(format: Format): Lang {
  return format === "latex" ? "latex" : format === "typst" ? "typst" : format === "text" ? "plain" : "markdown";
}

/** Whether redline opens files with this name. */
export function isDocPath(path: string): boolean {
  const lower = path.toLowerCase();
  return DOC_EXTENSIONS.some((e) => lower.endsWith(e));
}

/** Formats that compile to a PDF shown beside the text. */
export function hasPdf(format: Format): boolean {
  return format === "latex" || format === "typst";
}
