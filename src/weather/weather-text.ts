// Text helpers for the Weather section. Ported from Bilawal-gods-eye (src/i18n, src/ui/unitLabels.js,
// src/ui/statusText.js). Firstlight has no translations yet: every message stays in English, and these
// keep the call sites of the original so a language layer can be put behind them later.

/** Marks a message that a language layer would translate. */
export const msg = (text: string): string => text;

/** A message with its {name} places filled. */
export function t(text: string, vars: Record<string, string | number> = {}): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "20 Dec" from an ISO time, in UTC. */
export function formatUtcDayMonth(iso: string): string {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** A legend label as the panel shows it. */
export function formatScaleLabel(label: string | number): string {
  return String(label);
}

/** A feed's error as the panel shows it. */
export function translateFeedError(text: string): string {
  return text;
}
