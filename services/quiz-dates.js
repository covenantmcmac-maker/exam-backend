/**
 * Quiz days are Nigerian days (UTC+1, no daylight saving), stored as numbers
 * like 20261221 so ranges compare simply.
 */
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const toKey = (date) =>
  date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();

/** Midnight (as a UTC date) of the current Nigerian day. */
function lagosDay(now = Date.now()) {
  const d = new Date(now + LAGOS_OFFSET_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

const today = (now) => toKey(lagosDay(now));
const shift = (days, now) => toKey(new Date(lagosDay(now).getTime() + days * DAY_MS));

/**
 * First and last day of a week (Monday to Sunday), month, or semester
 * (January–June, July–December). `previous` gives the one just ended.
 */
function periodRange(period, previous = false, now = Date.now()) {
  const day = lagosDay(now);
  const y = day.getUTCFullYear();
  const m = day.getUTCMonth();
  let start;
  let end;
  if (period === 'week') {
    const monday = day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY_MS - (previous ? 7 * DAY_MS : 0);
    start = new Date(monday);
    end = new Date(monday + 6 * DAY_MS);
  } else {
    const length = period === 'semester' ? 6 : 1;
    const first = Math.floor(m / length) * length - (previous ? length : 0);
    start = new Date(Date.UTC(y, first, 1));
    end = new Date(Date.UTC(y, first + length, 0));
  }
  return { from: toKey(start), to: toKey(end) };
}

/** Days in a row with a finished quiz. Today not being done yet keeps it alive. */
function streakFrom(days, now = Date.now()) {
  const done = new Set(days);
  let back = done.has(today(now)) ? 0 : -1;
  let streak = 0;
  while (done.has(shift(back, now))) {
    streak += 1;
    back -= 1;
  }
  return streak;
}

module.exports = { today, shift, periodRange, streakFrom };
