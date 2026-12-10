// walls.tex as the earlier takes left it, for the takes that start from there.
import { fixture } from "./session.mjs";
import { rewrite } from "./critic.mjs";

/** The paper after the abstract's cuts: those accepted, Wren's thread resolved, the Introduction's two deletions still open. */
export function wallsAccepted() {
  const text = rewrite(fixture("walls.tex"), (u, i) => (i === 0 ? "" : i <= 5 ? u.accepted : u.source));
  return text.replace("\\begin{abstract}\n\n", "\\begin{abstract}\n");
}
