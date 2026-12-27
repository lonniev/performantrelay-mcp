import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { registerPerformantRelay } from "../i18n/index.ts";
import NostrWatchLink, { NostrWatchCredit } from "./NostrWatchLink.tsx";

await registerPerformantRelay();

describe("nostr.watch icon link", () => {
  it("opens the relay's nostr.watch page in a new tab, at full strength when listed", () => {
    render(<NostrWatchLink url="wss://relay.snort.social" listed />);
    const link = screen.getByRole("link", { name: "Open relay.snort.social on nostr.watch" });
    expect(link).toHaveAttribute("href", "https://nostr.watch/relays/wss/relay.snort.social/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("title", "Open relay.snort.social on nostr.watch");
    expect(link).not.toHaveClass("nostr-watch-link-dim");
    expect(link.querySelector("img")).toHaveAttribute("src", "/nostr-watch.svg");
  });

  it("dims an unlisted relay but keeps it clickable, and says so in its label", () => {
    render(<NostrWatchLink url="wss://performant.tollbooth-dpyc.org" listed={false} />);
    const link = screen.getByRole("link", { name: "PerformantRelay: not yet listed on nostr.watch" });
    expect(link).toHaveClass("nostr-watch-link-dim");
    expect(link).toHaveAttribute("href", "https://nostr.watch/relays/wss/performant.tollbooth-dpyc.org/");
    expect(link).toHaveAttribute("data-listed", "false");
  });
});

describe("nostr.watch credit", () => {
  it("thanks nostr.watch with its name linked in a new tab", () => {
    render(<NostrWatchCredit />);
    const credit = screen.getByTestId("nostr-watch-credit");
    expect(credit).toHaveTextContent(/^Thanks to nostr\.watch, the public relay monitor whose NIP-66 data .* powers relay discovery\.$/);
    const link = screen.getByRole("link", { name: "nostr.watch" });
    expect(link).toHaveAttribute("href", "https://nostr.watch/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});
