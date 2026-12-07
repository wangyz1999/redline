/**
 * The two kinds of documents redline reviews. Suggestions and comments are CriticMarkup in
 * both; what differs is what counts as literal code (markdown code spans and fences have
 * no LaTeX counterpart, where a backtick opens a quotation mark) and how the page shows
 * the text around the markup.
 */
export type Lang = "markdown" | "latex";

const LATEX = /\.(tex|ltx|latex)$/i;

export function langOf(path: string | null | undefined): Lang {
  return path && LATEX.test(path) ? "latex" : "markdown";
}
