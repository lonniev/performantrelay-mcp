/** Selectable relay usage tranche cards, each with its own thematic graphic. */

import { formatSats } from "@tollbooth-dpyc/web";
import TrancheArt, { type TrancheArtId } from "./TrancheArt.tsx";
import { eventsFor, TRANCHES } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

export type TranchePick = (typeof TRANCHES)[number] | "custom";

const ART: TrancheArtId[] = ["trial", "steady", "turbo"];
const NAMES = ["trial", "steady", "turbo"] as const;

export default function TrancheCards({
  pick,
  onPick,
  msatsPerEvent,
}: {
  pick: TranchePick;
  onPick: (pick: TranchePick) => void;
  msatsPerEvent: number;
}) {
  const t = useT();
  const events = (sats: number) => {
    const n = eventsFor(sats, msatsPerEvent);
    return n === null ? null : t("usage.card.events", { count: n.toLocaleString() });
  };
  return (
    <div className="tranche-grid" role="group" aria-label={t("usage.tranche")}>
      {TRANCHES.map((n, i) => (
        <button
          key={n}
          type="button"
          aria-pressed={pick === n}
          className="tranche-card"
          data-tranche={n}
          onClick={() => onPick(n)}
        >
          <TrancheArt id={ART[i]} />
          <span className="tranche-name">{t(`usage.card.${NAMES[i]}`)}</span>
          <span className="tranche-sats">{t("common.sats", { sats: formatSats(n) })}</span>
          {events(n) && <span className="tranche-events">{events(n)}</span>}
        </button>
      ))}
      <button
        type="button"
        aria-pressed={pick === "custom"}
        className="tranche-card"
        data-tranche="custom"
        onClick={() => onPick("custom")}
      >
        <TrancheArt id="custom" />
        <span className="tranche-name">{t("usage.custom")}</span>
        <span className="tranche-sats">{t("usage.card.customAmount")}</span>
        <span className="tranche-events">{t("usage.card.customRange")}</span>
      </button>
    </div>
  );
}
