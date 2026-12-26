/** One figure with its label, and an optional (i) that explains it. */

import type { ReactNode } from "react";
import { InfoTip } from "@tollbooth-dpyc/web/react";
import { useT } from "../i18n/index.ts";

export default function StatTile({
  label,
  value,
  tip,
  note,
}: {
  label: string;
  value: ReactNode;
  tip?: string;
  note?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="stat-tile">
      <span className="field-label text-xs text-[var(--tb-muted)]">
        {label}
        {tip ? <InfoTip text={tip} label={t("common.infoAbout", { field: label })} /> : null}
      </span>
      <span className="stat-value">{value}</span>
      {note ? <span className="text-xs text-[var(--tb-muted)]">{note}</span> : null}
    </div>
  );
}
