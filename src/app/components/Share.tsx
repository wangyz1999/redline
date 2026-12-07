/**
 * Sharing a document: start and stop, invite a person (a link) or an agent (two variables),
 * set what each may do, hand the document to someone, and see who is here now.
 */
import { useState } from "react";
import { ROLE_LABELS, ROLES, type Role } from "../../core/index.ts";
import { collabApi, personColor, refreshCollab, useCollab, type Presence } from "../lib/collab.ts";
import { Icon, I } from "../lib/icons.tsx";
import { toast } from "../lib/toast.ts";
import { copyText, cx } from "../lib/util.ts";
import { Dialog, IconButton, Segmented } from "./ui.tsx";

const ROLE_TIPS: Record<Role, string> = {
  view: "Reads the document and its comments",
  comment: "Adds comments and replies",
  suggest: "Every edit becomes a suggestion; cannot accept or reject",
  edit: "Edits directly, accepts and rejects",
};

const EXPIRES = [
  { value: "1d", label: "1 day" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "never", label: "No end" },
];

function Dot({ name, size = 22 }: { name: string; size?: number }) {
  return (
    <span
      className="inline-flex flex-none items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.45, background: personColor(name) }}
      aria-hidden
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Who else is here, for the top bar: shown only while the document is shared. */
export function PresenceDots({ me, onOpen }: { me: string; onOpen: () => void }) {
  const { info, presence } = useCollab();
  if (!info?.shared) return null;
  const seen = new Map<string, Presence>();
  for (const p of presence) if (p.name !== me && !seen.has(p.name)) seen.set(p.name, p);
  const list = [...seen.values()];
  return (
    <button type="button" className="inline-flex h-[26px] items-center gap-1 rounded-full px-1 hover:bg-hover" onClick={onOpen} data-tip="Share" aria-label="Share and people">
      {list.length ? (
        <span className="flex -space-x-1.5">
          {list.slice(0, 4).map((p) => (
            <span key={p.id} className="rounded-full ring-2 ring-[var(--bg)]" data-tip={`@${p.name} · ${p.kind === "agent" ? "agent · " : ""}${p.role}${p.section ? ` · ${p.section}` : ""}`}>
              <Dot name={p.name} size={20} />
            </span>
          ))}
        </span>
      ) : (
        <Icon icon={I.users} className="text-[12px] text-muted" />
      )}
      {list.length > 4 && <span className="text-[11px] text-muted">+{list.length - 4}</span>}
    </button>
  );
}

export function ShareDialog({ path, name, author, onClose }: { path: string; name: string; author: string; onClose: () => void }) {
  const { info } = useCollab();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [who, setWho] = useState("");
  const [role, setRole] = useState<Role>("comment");
  const [kind, setKind] = useState<"person" | "agent">("person");
  const [expires, setExpires] = useState("7d");
  const [made, setMade] = useState<{ name: string; kind: "person" | "agent"; text: string } | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refreshCollab(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const shared = !!info?.shared;
  const owner = !!info?.me.owner;
  const host = !!info?.me.host;

  const invite = () =>
    run(async () => {
      const n = who.trim();
      const r = await collabApi.invite(path, n, role, kind, expires);
      const base = r.url ?? info?.url ?? "";
      setMade({ name: n, kind, text: kind === "person" ? (r.link ?? `${base}/#join=${r.token}`) : `REDLINE_URL=${base}\nREDLINE_TOKEN=${r.token}` });
      setWho("");
    });

  const copy = (text: string, what: string) => void copyText(text).then(() => toast({ tone: "success", title: `${what} copied`, timeout: 2000 }));

  return (
    <Dialog
      title={`Share ${name}`}
      onClose={onClose}
      width={560}
      footer={
        <>
          {shared && (owner || host) && (
            <button type="button" className="rl-btn is-reject mr-auto" disabled={busy} onClick={() => void run(() => collabApi.stop(path))} data-tip="Every invitation ends">
              Stop sharing
            </button>
          )}
          <button type="button" className="rl-btn is-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4 px-5 py-4">
        {!shared && (
          <div className="flex items-center gap-3">
            <span className="flex-1 text-[13px]">
              As <b>@{author}</b>
            </span>
            <button
              type="button"
              className="rl-btn is-primary"
              disabled={busy}
              data-tip="People you invite open it in their browser, on your network, over plain HTTP. Only this document."
              onClick={() => void run(() => collabApi.share(path, author))}
            >
              <Icon icon={I.share} />
              Start sharing
            </button>
          </div>
        )}

        {shared && info?.url && (
          <div className="flex items-center gap-2 text-[12.5px]">
            <span className="rl-label w-[72px] flex-none">Address</span>
            <code className="flex-1 truncate">{info.url}</code>
            <IconButton icon={I.copy} label="Copy the address" small onClick={() => copy(info.url!, "Address")} />
          </div>
        )}

        {shared && owner && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <input
                className="rl-input min-w-0 flex-1"
                placeholder="Name"
                aria-label="Their name"
                data-tip="The name they sign with: letters, digits, . _ -"
                value={who}
                onChange={(e) => setWho(e.target.value.replace(/[^\w.-]/g, ""))}
                onKeyDown={(e) => e.key === "Enter" && who.trim() && void invite()}
              />
              <Segmented
                label="Invite"
                value={kind}
                onChange={(k) => {
                  setKind(k);
                  if (k === "agent" && role === "comment") setRole("suggest");
                }}
                options={[
                  { value: "person", label: "Person", icon: I.user, tip: "A link to open in a browser" },
                  { value: "agent", label: "Agent", icon: I.robot, tip: "REDLINE_URL and REDLINE_TOKEN for the redline CLI" },
                ]}
              />
            </div>
            <div className="flex items-center gap-2">
              <select className="rl-input flex-1" value={role} aria-label="Role" data-tip={ROLE_TIPS[role]} onChange={(e) => setRole(e.target.value as Role)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              <select className="rl-input w-[110px]" value={expires} aria-label="Ends" data-tip="When the invitation stops working" onChange={(e) => setExpires(e.target.value)}>
                {EXPIRES.map((x) => (
                  <option key={x.value} value={x.value}>
                    {x.label}
                  </option>
                ))}
              </select>
              <button type="button" className="rl-btn is-primary" disabled={busy || !who.trim()} onClick={() => void invite()}>
                <Icon icon={I.plus} />
                Invite
              </button>
            </div>
            {made && (
              <div className="flex items-start gap-2 rounded-md border border-line bg-hover p-2">
                <pre className="m-0 flex-1 whitespace-pre-wrap break-all text-[11.5px]" data-tip={made.kind === "person" ? `Send this to @${made.name}; it is shown once` : `Give these to @${made.name}; shown once`}>
                  {made.text}
                </pre>
                <IconButton icon={I.copy} label="Copy" small onClick={() => copy(made.text, made.kind === "person" ? "Link" : "Variables")} />
              </div>
            )}
          </div>
        )}

        {shared && (
          <div className="flex flex-col">
            <div className="flex items-center gap-2 py-1.5">
              <Dot name={info!.host ?? "host"} />
              <span className="flex-1 truncate text-[13px]">
                @{info!.host}
                {info!.owner === info!.host && <Icon icon={I.crown} className="ml-1.5 text-[10px] text-warn" />}
              </span>
              <span className="text-[12px] text-muted" data-tip="Shared from this machine">
                Host
              </span>
            </div>
            {info!.people.map((p) => (
              <div key={p.name} className={cx("flex items-center gap-2 py-1.5", busy && "opacity-70")}>
                <Dot name={p.name} />
                <span className="flex-1 truncate text-[13px]" data-tip={p.lastSeen ? `Seen ${new Date(p.lastSeen).toLocaleString()}` : p.id ? "Not joined yet" : undefined}>
                  @{p.name}
                  {p.kind === "agent" && <span className="rl-badge is-agent ml-1.5 h-[17px] text-[10px]">agent</span>}
                  {p.owner && <Icon icon={I.crown} className="ml-1.5 text-[10px] text-warn" />}
                </span>
                {owner && !p.owner ? (
                  <select className="rl-input w-[120px]" value={p.role} aria-label={`Role of ${p.name}`} data-tip={ROLE_TIPS[p.role]} onChange={(e) => void run(() => collabApi.role(path, p.name, e.target.value as Role))}>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[12px] text-muted">{ROLE_LABELS[p.role]}</span>
                )}
                {owner && !p.owner && p.kind === "person" && <IconButton icon={I.crown} label={`Make @${p.name} the owner`} small onClick={() => void run(() => collabApi.transfer(path, p.name))} />}
                {owner && !p.owner && <IconButton icon={I.trash} label={`Remove @${p.name}`} small onClick={() => void run(() => collabApi.revoke(path, p.name))} />}
              </div>
            ))}
            {host && !owner && (
              <button type="button" className="rl-btn is-outline mt-2 self-start" disabled={busy} onClick={() => void run(() => collabApi.transfer(path, info!.host ?? "host"))}>
                <Icon icon={I.crown} />
                Take back ownership
              </button>
            )}
          </div>
        )}
        {error && <div className="text-[12.5px] text-err">{error}</div>}
      </div>
    </Dialog>
  );
}
