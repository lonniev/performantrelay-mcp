/** A small nostr.watch icon that opens a relay's nostr.watch page in a new tab, dimmed when the relay is not listed there. */

import { NOSTR_WATCH_URL, nostrWatchRelayUrl } from "../lib/nostrWatch.ts";
import { RELAY_URL } from "../lib/relay.ts";
import { useT } from "../i18n/index.ts";

const host = (url: string) => url.replace(/^wss:\/\//, "");

export default function NostrWatchLink({ url, listed }: { url: string; listed: boolean }) {
  const t = useT();
  const href = nostrWatchRelayUrl(url);
  if (href === null) return null;
  const relay = url === RELAY_URL ? "PerformantRelay" : host(url);
  const label = listed ? t("watch.open", { relay }) : t("watch.unlisted", { relay });
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={listed ? "nostr-watch-link" : "nostr-watch-link nostr-watch-link-dim"}
      aria-label={label}
      title={label}
      data-testid={`nostr-watch-${host(url)}`}
      data-listed={listed}
    >
      <img src="/nostr-watch.svg" alt="" width={14} height={14} aria-hidden />
    </a>
  );
}

/** A one-line thank-you to nostr.watch, with its name linked. Every locale keeps the name "nostr.watch". */
export function NostrWatchCredit({ className }: { className?: string }) {
  const t = useT();
  const [before, after = ""] = t("watch.credit").split("nostr.watch");
  return (
    <p className={className ? `nostr-watch-credit ${className}` : "nostr-watch-credit"} data-testid="nostr-watch-credit">
      {before}
      <a href={NOSTR_WATCH_URL} target="_blank" rel="noopener noreferrer">
        nostr.watch
      </a>
      {after}
    </p>
  );
}
