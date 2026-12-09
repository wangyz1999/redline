/**
 * Who is looking at a document right now, and where: the pages that have it open (their
 * cursor or selection, the section, the suggestion they opened) and agents that acted on it
 * in the last two minutes. Kept in memory; the server sends it to every page of the file.
 */
export interface Presence {
  /** One per page (a tab), or one per agent. */
  id: string;
  name: string;
  kind: "person" | "agent";
  /** The host, or what the invitation allows. */
  role: string;
  host: boolean;
  at: number;
  section?: string | null;
  from?: number;
  to?: number;
  /** The ref of the suggestion or thread they have open. */
  active?: string | null;
  /** The version of the text `from`/`to` count in. */
  version?: string;
}

const AGENT_TTL = 120_000;

export class PresenceBoard {
  private byFile = new Map<string, Map<string, Presence>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = new Set<string>();

  constructor(private readonly send: (file: string, list: Presence[]) => void) {}

  list(file: string): Presence[] {
    const m = this.byFile.get(file);
    if (!m) return [];
    const t = Date.now();
    for (const [id, p] of m) if (p.kind === "agent" && t - p.at > AGENT_TTL) m.delete(id);
    return [...m.values()].sort((a, b) => Number(b.host) - Number(a.host) || a.name.localeCompare(b.name));
  }

  set(file: string, p: Presence) {
    let m = this.byFile.get(file);
    if (!m) this.byFile.set(file, (m = new Map()));
    m.set(p.id, { ...m.get(p.id), ...p, at: Date.now() });
    this.changed(file);
  }

  /** An agent did something to the file: it is here for the next two minutes. */
  agent(file: string, name: string, role: string, host: boolean, section?: string | null) {
    this.set(file, { id: `agent:${name}`, name, kind: "agent", role, host, at: Date.now(), ...(section !== undefined ? { section } : {}) });
    setTimeout(() => this.changed(file), AGENT_TTL + 500);
  }

  /**
   * A page saved with its caret, counted in the version the save made: everyone gets the
   * text and the caret together, so the writer's caret keeps up with their words. Only for
   * the page `owns` accepts (a person moves only their own caret).
   */
  move(file: string, id: string, at: { from: number; to: number; version: string }, owns: (p: Presence) => boolean) {
    const m = this.byFile.get(file);
    const p = m?.get(id);
    if (!m || !p || !owns(p)) return;
    m.set(id, { ...p, ...at, at: Date.now() });
    this.dirty.delete(file);
    this.send(file, this.list(file));
  }

  remove(file: string, id: string) {
    if (this.byFile.get(file)?.delete(id)) this.changed(file);
  }

  private changed(file: string) {
    this.dirty.add(file);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      for (const f of this.dirty) this.send(f, this.list(f));
      this.dirty.clear();
    }, 150);
  }
}
