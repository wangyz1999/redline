import { Facet } from "@codemirror/state";
import type { Lang } from "../../core/index.ts";

/** The language of the document an editor shows (markdown unless configured). */
export const docLang = Facet.define<Lang, Lang>({ combine: (v) => v[0] ?? "markdown" });
