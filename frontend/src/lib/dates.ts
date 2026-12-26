/** Dates always show the four-digit year. */

import { formatDateTime } from "@tollbooth-dpyc/web";

export const DATE_TIME: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

export function formatUnix(seconds: number | null | undefined, zone: string): string {
  if (!seconds) return "—";
  return formatDateTime(new Date(seconds * 1000).toISOString(), zone, DATE_TIME);
}
