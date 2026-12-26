/** A form label with its (i) tip, the fleet's one pattern for field help. */

import type { ReactNode } from "react";
import { InfoTip } from "@tollbooth-dpyc/web/react";
import { useT } from "../i18n/index.ts";

export default function FieldLabel({ htmlFor, label, tip }: { htmlFor?: string; label: string; tip: ReactNode }) {
  const t = useT();
  return (
    <label htmlFor={htmlFor} className="field-label gap-1 text-sm font-medium">
      {label}
      <InfoTip text={tip} label={t("common.infoAbout", { field: label })} />
    </label>
  );
}
