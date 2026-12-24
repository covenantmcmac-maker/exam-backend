/**
 * Which holiday theme is on, by the date in Nigeria (UTC+1). It turns itself on
 * and off: Christmas 1-30 December, New Year's Eve 31 December, New Year 1-7 January.
 */
export interface Season {
  kind: 'christmas' | 'eve' | 'newyear';
  /** The new year being welcomed (for Christmas, the current year). */
  year: number;
  /** Today in Nigeria, e.g. "2026-12-25". */
  day: string;
}

const HOUR = 60 * 60 * 1000;

export function getSeason(now: number = Date.now()): Season | null {
  const lagos = new Date(now + HOUR);
  const year = lagos.getUTCFullYear();
  const month = lagos.getUTCMonth();
  const date = lagos.getUTCDate();
  const day = lagos.toISOString().slice(0, 10);
  if (month === 11 && date <= 30) return { kind: 'christmas', year, day };
  if (month === 11) return { kind: 'eve', year: year + 1, day };
  if (month === 0 && date <= 7) return { kind: 'newyear', year, day };
  return null;
}

/** "05:12:33" until midnight in Nigeria. */
export function untilMidnight(now: number = Date.now()): string {
  const day = 24 * HOUR;
  const left = Math.ceil((day - ((now + HOUR) % day)) / 1000);
  return [left / 3600, (left % 3600) / 60, left % 60]
    .map((n) => String(Math.floor(n)).padStart(2, '0'))
    .join(':');
}
