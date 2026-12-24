import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

const CONFETTI = ['#ef4444', '#fbbf24', '#22c55e', '#3b82f6', '#ec4899', '#a855f7'];
const native = Platform.OS !== 'web';

/**
 * Snow (keeps falling) or confetti (falls once). Purely decoration: taps pass
 * through, and nothing moves for people who ask their phone to reduce motion.
 */
export default function Falling({ kind }: { kind: 'snow' | 'confetti' }) {
  const [still, setStill] = useState(true);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => alive && setStill(reduce))
      .catch(() => alive && setStill(false));
    return () => {
      alive = false;
    };
  }, []);

  if (still) return null;
  return (
    <View
      style={[StyleSheet.absoluteFill, styles.layer]}
      accessibilityElementsHidden
      aria-hidden
    >
      {Array.from({ length: kind === 'snow' ? 22 : 45 }, (_, i) => (
        <Piece key={i} kind={kind} index={i} />
      ))}
    </View>
  );
}

function Piece({ kind, index }: { kind: 'snow' | 'confetti'; index: number }) {
  const { width, height } = useWindowDimensions();
  const fall = useRef(new Animated.Value(0)).current;
  const look = useMemo(() => {
    const snow = kind === 'snow';
    return {
      left: Math.random(),
      size: snow ? 4 + Math.random() * 6 : 7 + Math.random() * 6,
      duration: snow ? 7000 + Math.random() * 7000 : 2200 + Math.random() * 1800,
      delay: Math.random() * (snow ? 7000 : 800),
      drift: (Math.random() - 0.5) * (snow ? 50 : 120),
    };
  }, [kind]);

  useEffect(() => {
    const once = Animated.timing(fall, {
      toValue: 1,
      duration: look.duration,
      easing: Easing.linear,
      useNativeDriver: native,
    });
    const run = Animated.sequence([
      Animated.delay(look.delay),
      kind === 'snow' ? Animated.loop(once) : once,
    ]);
    run.start();
    return () => run.stop();
  }, [fall, kind, look]);

  return (
    <Animated.View
      style={{
        position: 'absolute',
        top: -20,
        left: look.left * width,
        width: look.size,
        height: kind === 'snow' ? look.size : look.size * 1.6,
        borderRadius: kind === 'snow' ? look.size : 2,
        backgroundColor: kind === 'snow' ? '#ffffff' : CONFETTI[index % CONFETTI.length],
        // A faint edge keeps white flakes visible on light themes.
        borderWidth: kind === 'snow' ? 1 : 0,
        borderColor: '#93c5fd',
        transform: [
          { translateY: fall.interpolate({ inputRange: [0, 1], outputRange: [0, height + 40] }) },
          { translateX: fall.interpolate({ inputRange: [0, 1], outputRange: [0, look.drift] }) },
        ],
      }}
    />
  );
}

const styles = StyleSheet.create({
  layer: { overflow: 'hidden', pointerEvents: 'none' },
});
