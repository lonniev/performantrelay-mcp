/** A value in a monospace box with one-click copy. */

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { InfoTip } from "@tollbooth-dpyc/web/react";
import { useT } from "../i18n/index.ts";

export default function CopyBox({ label, value, tip }: { label: string; value: string; tip?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="grid gap-1">
      <span className="field-label text-xs font-medium text-[var(--tb-muted)]">
        {label}
        {tip ? <InfoTip text={tip} label={t("common.infoAbout", { field: label })} /> : null}
      </span>
      <div className="copy-box">
        <code className="min-w-0 flex-1 truncate font-mono text-sm">{value}</code>
        <button type="button" className="chip" onClick={() => void copy()} aria-live="polite">
          {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          {copied ? t("common.copied") : t("common.copy")}
        </button>
      </div>
    </div>
  );
}
