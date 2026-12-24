import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSeason, untilMidnight, type Season } from '../../utils/season';
import { spacing } from '../../theme';
import Falling from './Falling';

const SEEN_KEY = 'festive_splash_day';
const SHOW_MS = 4500;

/** Start-up greeting: once a day, closes by itself or on a tap. */
export default function FestiveSplash() {
  const [season, setSeason] = useState<Season | null>(null);

  useEffect(() => {
    const today = getSeason();
    if (!today) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    AsyncStorage.getItem(SEEN_KEY)
      .then((seen) => {
        if (!alive || seen === today.day) return;
        setSeason(today);
        void AsyncStorage.setItem(SEEN_KEY, today.day).catch(() => {});
        timer = setTimeout(() => setSeason(null), SHOW_MS);
      })
      .catch(() => {});
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  if (!season) return null;
  const christmas = season.kind === 'christmas';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Close greeting"
      onPress={() => setSeason(null)}
      style={[styles.screen, { backgroundColor: christmas ? '#14532d' : '#1e1b4b' }]}
    >
      <Falling kind={christmas ? 'snow' : 'confetti'} />
      <Text style={styles.art}>{christmas ? '🎄' : '🎆'}</Text>
      <Text style={styles.title}>
        {christmas
          ? 'Merry Christmas'
          : season.kind === 'eve'
            ? `${season.year} is almost here`
            : `Happy New Year ${season.year}`}
      </Text>
      <Text style={styles.from}>
        {season.kind === 'eve' ? `${untilMidnight()} to go` : 'from MAC Multimedia'}
      </Text>
      <Text style={styles.skip}>Tap to continue</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    ...StyleSheet.absoluteFill,
    zIndex: 1000,
    elevation: 1000,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  art: { fontSize: 90 },
  title: {
    color: '#ffffff',
    fontSize: 34,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: spacing.lg,
  },
  from: { color: '#fbbf24', fontSize: 18, fontWeight: '700', marginTop: spacing.sm },
  skip: { color: '#e5e7eb', fontSize: 13, marginTop: spacing.xxl },
});
