/** Dates always show the four-digit year. */

import { formatDateTime } from "@tollbooth-dpyc/web";

export const DATE_TIME: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

/** A day without the clock, for compact rows. */
export const DATE_ONLY: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };

export function formatUnix(seconds: number | null | undefined, zone: string, options: Intl.DateTimeFormatOptions = DATE_TIME): string {
  if (!seconds) return "—";
  return formatDateTime(new Date(seconds * 1000).toISOString(), zone, options);
}
