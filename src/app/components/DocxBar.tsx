/**
 * The strip above a Word file's text: the .docx is never edited directly. Accepted changes
 * go into it on Apply; Export downloads a copy with the changes tracked for Word users.
 */
import { useMemo } from "react";
import { originalText } from "../../core/index.ts";
import { Icon, I } from "../lib/icons.tsx";
import type { DocxInfo } from "../lib/api.ts";
import { controller } from "../state/controller.ts";
import { cx } from "../lib/util.ts";

export function DocxBar({ name, text, docx }: { name: string; text: string; docx: DocxInfo }) {
  // accepted text that is not in the .docx yet
  const pending = useMemo(() => originalText(text).trim() !== docx.base.trim(), [text, docx.base]);
  return (
    <div className="flex h-8 flex-none items-center gap-2 border-b border-line bg-paper px-3 text-[12px] text-muted" role="region" aria-label="Word file">
      <Icon icon={I.file} className="text-subtle" />
      <span className="truncate" data-tip={`You edit a markdown view of ${name}; the .docx changes only on Apply`}>
        {name}
      </span>
      {docx.stale && (
        <span className="flex items-center gap-1 text-warn" data-tip="The .docx changed in Word since redline read it: Reload to start from it (this text goes to History)">
          <Icon icon={I.warn} />
          Changed in Word
        </span>
      )}
      <div className="flex-1" />
      <button type="button" className="rl-btn is-sm" data-tip="Start again from the .docx (this text goes to History)" onClick={() => void controller.docxReload()}>
        <Icon icon={I.sync} />
        Reload
      </button>
      <button type="button" className="rl-btn is-sm" data-tip="Download a copy with every change tracked and the comments as Word comments" onClick={() => controller.docxExport()}>
        <Icon icon={I.down} />
        Export with changes
      </button>
      <button
        type="button"
        className={cx("rl-btn is-sm", pending ? "is-primary" : "is-outline")}
        data-tip={pending ? "Write the accepted text into the .docx (open suggestions stay here)" : "The .docx has every accepted change"}
        aria-disabled={docx.stale || undefined}
        onClick={() => void controller.docxApply()}
      >
        <Icon icon={I.check} />
        Apply to Word
      </button>
    </div>
  );
}
