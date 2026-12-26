import type { AccountState } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

export default function StatusBadge({ status }: { status: AccountState }) {
  const t = useT();
  return <span className={`status-badge badge-${status}`}>{t(`status.${status}`)}</span>;
}
