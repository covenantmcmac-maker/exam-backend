import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getSeason } from '../../utils/season';

/** Puts a Santa hat on whatever it wraps (the logo) at Christmas. */
export default function SantaHat({ children }: { children: React.ReactNode }) {
  if (getSeason()?.kind !== 'christmas') return <>{children}</>;
  return (
    <View style={styles.wrap}>
      {children}
      <View style={styles.hat} aria-hidden>
        <View style={styles.cone} />
        <View style={styles.brim} />
        <View style={styles.pom} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignSelf: 'center' },
  hat: {
    position: 'absolute',
    top: -12,
    right: -16,
    width: 38,
    height: 34,
    transform: [{ rotate: '24deg' }],
    pointerEvents: 'none',
  },
  cone: {
    position: 'absolute',
    top: 2,
    left: 3,
    width: 0,
    height: 0,
    borderLeftWidth: 16,
    borderRightWidth: 16,
    borderBottomWidth: 26,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: '#dc2626',
  },
  brim: {
    position: 'absolute',
    top: 25,
    left: 0,
    width: 38,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#d1d5db',
  },
  pom: {
    position: 'absolute',
    top: -3,
    left: 14,
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#d1d5db',
  },
});
