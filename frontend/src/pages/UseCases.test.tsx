import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { registerPerformantRelay } from "../i18n/index.ts";
import en from "../i18n/en.ts";
import UseCases, { DIAGRAMS, USE_CASE_IDS } from "./UseCases.tsx";

await registerPerformantRelay();

const SECTIONS = ["summary", "classic", "nostr", "commons", "performant"] as const;

function renderPage() {
  return render(
    <MemoryRouter>
      <UseCases />
    </MemoryRouter>,
  );
}

describe("Use Cases page", () => {
  it("shows all seven use cases", () => {
    const { container } = renderPage();
    expect(USE_CASE_IDS).toHaveLength(7);
    const cards = container.querySelectorAll("[data-usecase]");
    expect([...cards].map((c) => c.getAttribute("data-usecase"))).toEqual([...USE_CASE_IDS]);
    for (const id of USE_CASE_IDS) {
      expect(screen.getByRole("heading", { level: 2, name: en[`uc.${id}.title`] })).toBeInTheDocument();
    }
  });

  it("pairs every use case with its painted artwork and a picture-rail link", () => {
    const { container } = renderPage();
    for (const id of USE_CASE_IDS) {
      const card = container.querySelector(`[data-usecase="${id}"]`) as HTMLElement;
      const art = within(card).getByRole("img", { name: en[`uc.${id}.alt`] });
      expect(art).toHaveAttribute("src", `/images/use-cases/${id}.webp`);
      expect(existsSync(resolve(__dirname, `../../public/images/use-cases/${id}.webp`)), id).toBe(true);
      const rail = screen.getByRole("navigation", { name: en["uc.rail"] });
      expect(within(rail).getByRole("link", { name: new RegExp(en[`uc.${id}.short`]) })).toHaveAttribute("href", `#uc-${id}`);
    }
  });

  it("draws an inline SVG protocol flow diagram for every use case", () => {
    const { container } = renderPage();
    for (const id of USE_CASE_IDS) {
      const card = container.querySelector(`[data-usecase="${id}"]`) as HTMLElement;
      const svg = card.querySelector(`svg[data-diagram="${id}"]`) as SVGElement;
      expect(svg, id).not.toBeNull();
      expect(svg).toHaveAttribute("role", "img");
      expect(svg.querySelectorAll("[data-actor]")).toHaveLength(3);
      expect(svg.querySelectorAll("[data-step]")).toHaveLength(DIAGRAMS[id].steps.length);
      expect(svg.textContent).toContain(en["uc.actor.relay"]);
      for (const step of DIAGRAMS[id].steps) expect(svg.textContent).toContain(en[step.label]);
    }
  });

  it("gives every use case its summary, classic tactics, Nostr tactic, Tragedy of the Commons and PerformantRelay advantage", () => {
    const { container } = renderPage();
    for (const id of USE_CASE_IDS) {
      const card = container.querySelector(`[data-usecase="${id}"]`) as HTMLElement;
      for (const s of SECTIONS) {
        const section = card.querySelector(`[data-section="${s}"]`) as HTMLElement;
        expect(section, `${id}.${s}`).not.toBeNull();
        expect(within(section).getByText(en[`uc.section.${s}`])).toBeInTheDocument();
        expect(section).toHaveTextContent(en[`uc.${id}.${s}`]);
      }
    }
  });

  it("offers the Speedometer and the 100-sat starter tranche", () => {
    renderPage();
    const races = screen.getAllByRole("link", { name: en["uc.cta.speedometer"] });
    const trials = screen.getAllByRole("link", { name: en["uc.cta.trial"] });
    expect(races.length).toBeGreaterThan(0);
    expect(trials.length).toBeGreaterThan(0);
    for (const a of races) expect(a).toHaveAttribute("href", "/speedometer");
    for (const a of trials) expect(a).toHaveAttribute("href", "/usage?sats=100");
  });
});
