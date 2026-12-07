import { Facet } from "@codemirror/state";
import type { Format, Lang } from "../../core/index.ts";

/** The language of the document an editor shows (markdown unless configured). */
export const docLang = Facet.define<Lang, Lang>({ combine: (v) => v[0] ?? "markdown" });

/** What the file is (MDX, Quarto, R Markdown are markdown with extras; Word is a markdown view). */
export const docFormat = Facet.define<Format, Format>({ combine: (v) => v[0] ?? "markdown" });
