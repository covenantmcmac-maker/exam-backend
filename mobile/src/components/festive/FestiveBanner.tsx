import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../../context/AuthContext';
import { radius, spacing } from '../../theme';
import { untilMidnight } from '../../utils/season';
import { useSeason } from './useSeason';
import Falling from './Falling';

/** Holiday greeting on the home screen. Its colours ignore the chosen theme. */
export default function FestiveBanner() {
  const { user } = useAuth();
  const { season, now } = useSeason();
  const [midnight, setMidnight] = useState(false);
  const before = useRef(season?.kind);

  // Confetti for anyone watching the countdown reach zero.
  useEffect(() => {
    if (before.current === 'eve' && season?.kind === 'newyear') setMidnight(true);
    before.current = season?.kind;
  }, [season?.kind]);

  if (!season) return null;
  const name = user?.name?.split(' ')[0];
  const to = name ? `, ${name}` : '';
  const christmas = season.kind === 'christmas';

  const title = christmas
    ? `🎄 Merry Christmas${to}!`
    : season.kind === 'eve'
      ? `⏳ ${season.year} starts in ${untilMidnight(now)}`
      : `🎆 Happy New Year${to}!`;
  const text = christmas
    ? 'Warm wishes from all of us at MAC Multimedia. 🎁'
    : season.year === 2027
      ? 'New year, new goals. The leaderboard competition starts 4 January.'
      : 'New year, new goals. We wish you success in all your exams.';

  return (
    <>
      <View style={[styles.banner, christmas ? styles.christmas : styles.newYear]}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.text}>{text}</Text>
      </View>
      {midnight && <Falling kind="confetti" />}
    </>
  );
}

const styles = StyleSheet.create({
  banner: { borderRadius: radius.md, padding: spacing.lg, marginBottom: spacing.lg, borderWidth: 2 },
  christmas: { backgroundColor: '#b91c1c', borderColor: '#15803d' },
  newYear: { backgroundColor: '#1e1b4b', borderColor: '#fbbf24' },
  title: { color: '#ffffff', fontSize: 18, fontWeight: '800' },
  text: { color: '#fef3c7', fontSize: 14, marginTop: 4 },
});
