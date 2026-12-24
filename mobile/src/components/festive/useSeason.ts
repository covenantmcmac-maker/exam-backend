import { useEffect, useState } from 'react';
import { getSeason, type Season } from '../../utils/season';

/** The current season, refreshed every second on New Year's Eve for the countdown. */
export function useSeason(): { season: Season | null; now: number } {
  const [now, setNow] = useState(Date.now());
  const season = getSeason(now);
  const every = season?.kind === 'eve' ? 1000 : 60000;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);

  return { season, now };
}
