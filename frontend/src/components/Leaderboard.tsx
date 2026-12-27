/**
 * Top 5 relays by round-trip p50 over the last 30 days: a compact podium strip
 * in the cockpit bar. Every row is a race the MCP ran from its own host, so it
 * is the same for every observer.
 */

import { Medal, Trophy } from "lucide-react";
import { shortNpub } from "@tollbooth-dpyc/web";
import { useTimezone } from "@tollbooth-dpyc/web/react";
import FieldLabel from "./FieldLabel.tsx";
import NostrWatchLink from "./NostrWatchLink.tsx";
import { DATE_ONLY, formatUnix } from "../lib/dates.ts";
import { RELAY_URL, type BoardEntry } from "../lib/relay.ts";
import { formatMs } from "../lib/stats.ts";
import { useT } from "../i18n/index.ts";

/** The leaderboard keeps the best five relays. */
const BOARD_SIZE = 5;

const name = (url: string) => (url === RELAY_URL ? "PerformantRelay" : url.replace(/^wss:\/\//, ""));

/** Gold, silver and bronze for the podium; 4th and 5th wear the plain medal. */
const MEDAL = ["medal-gold", "medal-silver", "medal-bronze"];

export default function Leaderboard({
  board,
  error,
  loading,
  status,
  listed,
}: {
  board: readonly BoardEntry[] | null;
  error: string | null;
  loading: boolean;
  /** One line about how the last race was recorded, if any. */
  status?: string | null;
  /** Whether nostr.watch is likely to list the relay, which sets its icon's strength. */
  listed: (url: string) => boolean;
}) {
  const t = useT();
  const [, zone] = useTimezone();
  // The strip shows at most the top five; the heading counts what is actually shown.
  const rows = (board ?? []).slice(0, BOARD_SIZE);
  return (
    <section className="leaderboard" data-testid="leaderboard" aria-busy={loading || undefined}>
      <div className="leaderboard-head">
        <Trophy size={15} aria-hidden className="text-[var(--tb-accent)]" />
        <FieldLabel label={rows.length === 0 ? t("board.titleEmpty") : t("board.title", { count: rows.length })} tip={t("board.tip")} />
        <span className="leaderboard-where" data-testid="board-where">
          {t("board.where")}
        </span>
        {status && (
          <span className="text-xs text-[var(--tb-muted)]" role="status" data-testid="board-status">
            {status}
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="leaderboard-empty" data-testid="board-empty">
          {error && !loading ? t("board.unavailable") : loading ? t("app.loading") : t("board.empty")}
        </p>
      ) : (
        <ol className="leaderboard-rows">
          {rows.map((e) => (
            <li
              key={e.relay_url}
              className={e.relay_url === RELAY_URL ? "leaderboard-row leaderboard-row-subject" : "leaderboard-row"}
              data-testid="board-row"
              title={e.relay_url}
            >
              <span className={`leaderboard-medal ${MEDAL[e.rank - 1] ?? "medal-plain"}`} aria-label={t("board.rank", { rank: e.rank })}>
                <Medal size={16} aria-hidden />
                <span>{e.rank}</span>
              </span>
              <span className="min-w-0">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-semibold">{name(e.relay_url)}</span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMs(e.p50_ms)}</span>
                </span>
                <span className="block truncate text-[0.66rem] leading-tight text-[var(--tb-muted)]">
                  {t("board.pings", { count: e.pings })} · {formatUnix(e.recorded_at, zone, DATE_ONLY)}
                </span>
                <span className="block truncate font-mono text-[0.62rem] leading-tight text-[var(--tb-muted)]" title={e.submitter_npub}>
                  {shortNpub(e.submitter_npub)}
                </span>
              </span>
              <NostrWatchLink url={e.relay_url} listed={listed(e.relay_url)} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
