/** Short lines on time, purpose and sound money for the Overview scroller. */

import { shuffle, type Quote } from "@tollbooth-dpyc/web";
import { tr, type MessageKey, type Translate } from "../i18n/index.ts";

export const QUOTE_COUNT = 6;

export function quotes(t: Translate = tr): Quote[] {
  return Array.from({ length: QUOTE_COUNT }, (_, i) => ({
    text: t(`quotes.${i}.text` as MessageKey),
    author: t(`quotes.${i}.author` as MessageKey),
  }));
}

/** Shuffle once per page load so the scroller's first line is not always the same. */
export function shuffledQuotes(t: Translate = tr): Quote[] {
  return shuffle(quotes(t));
}
