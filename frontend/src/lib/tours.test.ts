import { describe, expect, it } from "vitest";
import { lintTours } from "@tollbooth-dpyc/web";
import { registerPerformantRelay } from "../i18n/index.ts";
import { TOUR_PAGES, tours } from "./tours.ts";

await registerPerformantRelay();

describe("tours", () => {
  it("covers sign-in, wallet, account and each PerformantRelay page", () => {
    const shown = tours();
    for (const page of TOUR_PAGES) expect(shown[page], page).toBeTruthy();
  });

  it("speaks in the voice the package holds every site to", () => {
    expect(lintTours(tours())).toEqual([]);
  });
});
