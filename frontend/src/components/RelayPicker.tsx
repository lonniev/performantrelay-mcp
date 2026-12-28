/**
 * Three competitor slots and a compact chooser: discovered public relays to
 * search and tick, plus one slot the viewer may fill with their own wss:// relay.
 * On a phone the chooser opens as a bottom sheet.
 */

import { useEffect, useState } from "react";
import { BadgeCheck, Eye, Plus, Search, UserRound, X } from "lucide-react";
import { searchMatcher } from "@tollbooth-dpyc/web";
import FieldLabel from "./FieldLabel.tsx";
import { NostrWatchCredit } from "./NostrWatchLink.tsx";
import { PICK_COUNT, removePick, setCustom, togglePick, type CustomRefusal, type Picks } from "../lib/competitors.ts";
import type { DiscoveredRelay, RelayDirectory } from "../lib/relay.ts";
import { relayPlace } from "../lib/relayGeo.ts";
import { useT, type MessageKey } from "../i18n/index.ts";

const host = (url: string) => url.replace(/^wss:\/\//, "");

const REFUSAL_KEY: Record<CustomRefusal, MessageKey> = {
  invalid: "speed.badUrl",
  subject: "speed.isSubject",
  duplicate: "speed.alreadyPicked",
  full: "speed.full",
};

export default function RelayPicker({
  picks,
  onChange,
  relays,
  directory,
  discoveryFailed,
  disabled,
}: {
  picks: Picks;
  onChange: (picks: Picks) => void;
  /** The discovered list, or the verified fallback while discovery is unavailable. */
  relays: readonly DiscoveredRelay[];
  directory: RelayDirectory | null;
  discoveryFailed: boolean;
  disabled: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const toggle = () => setOpen((o) => !o);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const [query, setQuery] = useState("");
  const [own, setOwn] = useState("");
  const [refusal, setRefusal] = useState<CustomRefusal | null>(null);
  const listed = new Set(relays.map((r) => r.url));
  const matches = relays.filter((r) => {
    const match = searchMatcher(query);
    return match(r.url) || match(r.name);
  });
  const full = picks.relays.length >= PICK_COUNT;

  const applyOwn = () => {
    const next = setCustom(picks, own, listed);
    if ("refused" in next) {
      setRefusal(next.refused);
      return;
    }
    setRefusal(null);
    setOwn("");
    onChange(next);
  };

  const source =
    directory?.source === "nip66"
      ? t("speed.sourceNip66", { monitors: directory.monitors_answered, count: directory.discovered.toLocaleString() })
      : directory?.source === "nostr.watch"
        ? t("speed.sourceWatch")
        : directory || discoveryFailed
          ? t("speed.sourceFallback")
          : t("speed.discovering");

  return (
    <div className="cockpit-group relay-picker" data-testid="competition">
      <FieldLabel label={t("speed.competition")} tip={t("speed.competitionTip")} />
      <div className="flex flex-wrap items-start gap-1.5">
        {Array.from({ length: PICK_COUNT }, (_, i) => {
          const url = picks.relays[i];
          if (!url) {
            return (
              <button
                key={`empty-${i}`}
                type="button"
                className="chip chip-sm pick-slot pick-slot-empty"
                onClick={toggle}
                disabled={disabled}
                data-testid="pick-empty"
              >
                <Plus size={12} aria-hidden />
                {t("speed.pick")}
              </button>
            );
          }
          const mine = url === picks.custom;
          const geo = relayPlace(url, relays, directory?.locations);
          return (
            <span key={url} className="pick-stack">
              <span className="chip chip-sm chip-on pick-slot" data-testid="pick" data-custom={mine} title={url}>
                {mine && <UserRound size={12} aria-label={t("speed.yours")} />}
                <span className="pick-host">{host(url)}</span>
                <button
                  type="button"
                  className="pick-remove"
                  aria-label={t("speed.remove", { relay: host(url) })}
                  onClick={() => onChange(removePick(picks, url))}
                  disabled={disabled}
                >
                  <X size={12} aria-hidden />
                </button>
              </span>
              {geo && (
                <span className="pick-geo" data-testid="pick-geo" title={geo}>
                  {geo}
                </span>
              )}
            </span>
          );
        })}
        <button
          type="button"
          className="chip chip-sm"
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={t("speed.choose")}
          title={t("speed.choose")}
          onClick={toggle}
          disabled={disabled}
          data-testid="pick-open"
        >
          <Search size={13} aria-hidden />
          <span className="hidden 2xl:inline">{t("speed.choose")}</span>
        </button>
      </div>

      {open && (
        <>
          <div className="picker-backdrop" aria-hidden onClick={close} />
          <div className="card picker-panel" role="dialog" aria-label={t("speed.choose")} data-testid="picker-panel">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm">{t("speed.chosen", { count: picks.relays.length, total: PICK_COUNT })}</strong>
              <button type="button" className="chip chip-sm chip-accent" onClick={close}>
                {t("speed.done")}
              </button>
            </div>
            <label className="picker-search">
              <Search size={14} aria-hidden />
              <input
                className="field field-sm"
                type="search"
                aria-label={t("speed.search")}
                placeholder={t("speed.searchPlaceholder")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <ul className="picker-list" data-testid="picker-list">
              {matches.length === 0 && <li className="p-2 text-xs text-[var(--tb-muted)]">{t("speed.noMatches")}</li>}
              {matches.map((r) => {
                const on = picks.relays.includes(r.url);
                return (
                  <li key={r.url}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      className={on ? "picker-row picker-row-on" : "picker-row"}
                      disabled={!on && full}
                      onClick={() => onChange(togglePick(picks, r.url))}
                      title={r.url}
                    >
                      <span className="picker-tick" aria-hidden />
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-xs">{host(r.url)}</span>
                        {r.name && <span className="block truncate text-[0.7rem] text-[var(--tb-muted)]">{r.name}</span>}
                      </span>
                      <span className="picker-meta">
                        {r.verified && (
                          <span className="status-badge badge-active inline-flex items-center gap-0.5">
                            <BadgeCheck size={11} aria-hidden />
                            {t("speed.verified")}
                          </span>
                        )}
                        {r.monitors > 0 && (
                          <span className="inline-flex items-center gap-0.5" title={t("speed.monitors", { count: r.monitors })}>
                            <Eye size={11} aria-label={t("speed.monitors", { count: r.monitors })} />
                            {r.monitors}
                          </span>
                        )}
                        {r.rtt_open_ms !== null && <span>{t("speed.openRtt", { ms: r.rtt_open_ms })}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="grid gap-1">
              <FieldLabel htmlFor="own-relay" label={t("speed.ownRelay")} tip={t("speed.ownRelayTip")} />
              <div className="flex gap-1.5">
                <input
                  id="own-relay"
                  className="field field-sm min-w-0 flex-1 font-mono"
                  placeholder="wss://"
                  spellCheck={false}
                  autoCapitalize="off"
                  value={own}
                  aria-invalid={refusal !== null}
                  onChange={(e) => {
                    setOwn(e.target.value);
                    setRefusal(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && applyOwn()}
                />
                <button type="button" className="chip chip-sm" disabled={!own.trim()} onClick={applyOwn}>
                  {t("speed.use")}
                </button>
              </div>
              {refusal && (
                <p className="text-xs text-[var(--tb-danger)]" role="alert">
                  {t(REFUSAL_KEY[refusal])}
                </p>
              )}
            </div>
            <p className="text-[0.7rem] text-[var(--tb-muted)]" data-testid="picker-source">
              {source}
            </p>
            <NostrWatchCredit />
          </div>
        </>
      )}
    </div>
  );
}
