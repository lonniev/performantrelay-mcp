import { describe, expect, it } from "vitest";
import { LANGUAGES, localeProblems, setLanguage, translate } from "@tollbooth-dpyc/web";
import english from "../i18n/en.ts";
import { registerPerformantRelay, WORDS } from "../i18n/index.ts";
import { QUOTE_COUNT } from "./quotes.ts";

describe("i18n parity", () => {
  for (const { code } of LANGUAGES.filter((l) => l.code !== "en")) {
    it(`${code}: every message is there, with English's {{places}}`, async () => {
      const locale = (await import(`../i18n/${code}.ts`)).default;
      expect(localeProblems(english, locale)).toEqual([]);
    });
  }

  it("no message keeps a single-brace {place} or a raw ${…}", () => {
    for (const [key, text] of Object.entries(english)) {
      expect(text, key).not.toMatch(/(^|[^{])\{\w+\}(?!\})|\$\{/);
    }
  });

  it("words are read through the package, in the chosen language", async () => {
    await registerPerformantRelay();
    expect(translate("usage.buy", undefined, WORDS)).toBe(english["usage.buy"]);
    await setLanguage("fr");
    const fr = (await import("../i18n/fr.ts")).default as Record<string, string>;
    expect(translate("usage.buy", undefined, WORDS)).toBe(fr["usage.buy"]);
    await setLanguage("en");
  });

  it("every quote has English text and an author", () => {
    for (let i = 0; i < QUOTE_COUNT; i++) {
      expect(english[`quotes.${i}.text` as keyof typeof english]).toBeTruthy();
      expect(english[`quotes.${i}.author` as keyof typeof english]).toBeTruthy();
    }
  });
});
