import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import { Button, Card } from './ui';
import { businessesApi } from '../api/endpoints';
import { API_BASE_URL } from '../config';
import { radius, spacing } from '../theme';
import { useColors } from '../context/ThemeContext';
import type { Colors } from '../theme';
import type { Business, SocialKey } from '../api/types';

export const SOCIALS: { key: SocialKey; label: string; hint: string }[] = [
  { key: 'instagram', label: 'Instagram', hint: '@username or link' },
  { key: 'facebook', label: 'Facebook', hint: 'Page name or link' },
  { key: 'tiktok', label: 'TikTok', hint: '@username or link' },
  { key: 'x', label: 'X (Twitter)', hint: '@username or link' },
  { key: 'telegram', label: 'Telegram', hint: '@username or link' },
  { key: 'website', label: 'Website', hint: 'www.example.com' },
];

function openLink(business: Business, url: string) {
  void Linking.openURL(url);
  void businessesApi.tap(business._id).catch(() => undefined);
}

/** Opens the chat first (browsers block links opened late), then counts it. */
export function openBusinessChat(business: Business) {
  const message = `Hello ${business.name}, I found you on MAC Multimedia Exams.`;
  openLink(business, `https://wa.me/${business.whatsapp}?text=${encodeURIComponent(message)}`);
}

export function BusinessSummary({ business, compact }: { business: Business; compact?: boolean }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <>
      {!!business.photoPath && (
        <Image
          source={{ uri: `${API_BASE_URL}${business.photoPath}` }}
          style={styles.photo}
          resizeMode="cover"
          accessibilityLabel={`Photo from ${business.name}`}
        />
      )}
      <Text style={styles.name}>{business.name}</Text>
      {!!business.category && <Text style={styles.meta}>{business.category}</Text>}
      {!!business.description && (
        <Text style={styles.body} numberOfLines={compact ? 2 : undefined}>
          {business.description}
        </Text>
      )}
      <View style={styles.contacts}>
        {!!business.whatsapp && (
          <Button title="Chat on WhatsApp" size="sm" onPress={() => openBusinessChat(business)} />
        )}
        {SOCIALS.map(({ key, label }) => {
          const url = business.links?.[key];
          return url ? (
            <Button key={key} title={label} size="sm" variant="secondary" onPress={() => openLink(business, url)} />
          ) : null;
        })}
      </View>
    </>
  );
}

/** Home screen: the sponsored businesses (if any) and the way to see them all. */
export default function FeaturedBusiness() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const navigation = useNavigation<any>();
  const [businesses, setBusinesses] = useState<Business[]>([]);

  useFocusEffect(
    useCallback(() => {
      // An advert must never get in the way, so failures are silent.
      businessesApi
        .featured()
        .then((res) => setBusinesses(res.businesses ?? (res.business ? [res.business] : [])))
        .catch(() => setBusinesses([]));
    }, [])
  );

  return (
    <View style={styles.wrap}>
      {businesses.length > 0 && <SponsoredCarousel businesses={businesses} />}
      <Button
        title="Marketplace"
        variant="secondary"
        onPress={() => navigation.navigate('Businesses')}
      />
    </View>
  );
}

const SLIDE_EVERY_MS = 5000;
/** Longer wait after someone swipes or presses a button, so they can read and tap. */
const PAUSE_AFTER_TOUCH_MS = 12000;
const PEEK = 32;
const GAP = spacing.sm;

/** Swipeable row of adverts that also moves on by itself. */
function SponsoredCarousel({ businesses }: { businesses: Business[] }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const focused = useIsFocused();
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width - spacing.lg * 2);
  const [index, setIndex] = useState(0);
  const box = useRef<View>(null);
  const scroller = useRef<ScrollView>(null);
  const current = useRef(0);
  const nextSlideAt = useRef(Date.now() + SLIDE_EVERY_MS);
  const hovering = useRef(false);
  const counted = useRef(new Set<string>());

  const count = businesses.length;
  const cardWidth = count > 1 ? width - PEEK : width;
  const step = cardWidth + GAP;

  const pause = () => {
    nextSlideAt.current = Date.now() + PAUSE_AFTER_TOUCH_MS;
  };

  const goTo = (i: number) => {
    const next = (i + count) % count;
    current.current = next;
    setIndex(next);
    scroller.current?.scrollTo({ x: next * step, animated: true });
  };

  // A fresh list starts again from the first card.
  useEffect(() => {
    current.current = 0;
    setIndex(0);
    counted.current.clear();
    nextSlideAt.current = Date.now() + SLIDE_EVERY_MS;
    scroller.current?.scrollTo({ x: 0, animated: false });
  }, [businesses]);

  // Once a second: if the row is really on screen, count the card and maybe move on.
  useEffect(() => {
    if (!focused) return undefined;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      box.current?.measureInWindow((_x, y, _w, height) => {
        const middle = y + height / 2;
        if (!height || middle < 0 || middle > window.height) {
          // Not visible: wait, so the first card seen is not already leaving.
          nextSlideAt.current = Math.max(nextSlideAt.current, Date.now() + SLIDE_EVERY_MS);
          return;
        }
        const shown = businesses[current.current];
        if (shown && !counted.current.has(shown._id)) {
          counted.current.add(shown._id);
          void businessesApi.view(shown._id).catch(() => undefined);
        }
        if (count > 1 && !hovering.current && Date.now() >= nextSlideAt.current) {
          nextSlideAt.current = Date.now() + SLIDE_EVERY_MS;
          goTo(current.current + 1);
        }
      });
    }, 1000);
    return () => clearInterval(timer);
  });

  return (
    <View
      ref={box}
      collapsable={false}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onTouchStart={pause}
      onTouchEnd={pause}
      onPointerEnter={(e) => {
        // A mouse resting on the advert holds it; a finger is handled above.
        if (e.nativeEvent.pointerType === 'mouse') hovering.current = true;
      }}
      onPointerLeave={() => {
        hovering.current = false;
      }}
    >
      <Text style={styles.meta}>Sponsored</Text>
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        // The web snaps with pagingEnabled; phones need the card width.
        pagingEnabled={Platform.OS === 'web'}
        snapToInterval={Platform.OS === 'web' ? undefined : step}
        decelerationRate="fast"
        onScrollBeginDrag={pause}
        scrollEventThrottle={100}
        onScroll={(e) => {
          const at = Math.round(e.nativeEvent.contentOffset.x / step);
          const next = Math.min(count - 1, Math.max(0, at));
          current.current = next;
          setIndex(next);
        }}
        contentContainerStyle={{ gap: GAP, paddingRight: count > 1 ? PEEK - GAP : 0 }}
      >
        {businesses.map((business) => (
          <View key={business._id} style={{ width: cardWidth }}>
            <Card style={styles.slide}>
              <BusinessSummary business={business} compact />
            </Card>
          </View>
        ))}
      </ScrollView>
      {count > 1 && (
        <View style={styles.controls}>
          <Button
            title="‹ Back"
            size="sm"
            variant="ghost"
            onPress={() => {
              pause();
              goTo(current.current - 1);
            }}
          />
          <Text style={styles.meta}>
            {index + 1} of {count}
          </Text>
          <Button
            title="Next ›"
            size="sm"
            variant="ghost"
            onPress={() => {
              pause();
              goTo(current.current + 1);
            }}
          />
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { marginBottom: spacing.lg },
    slide: { flexGrow: 1 },
    controls: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing.sm,
    },
    contacts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    photo: {
      width: '100%',
      aspectRatio: 16 / 9,
      borderRadius: radius.md,
      marginVertical: spacing.sm,
      backgroundColor: colors.border,
    },
    name: { fontSize: 17, fontWeight: '800', color: colors.text },
    meta: { fontSize: 12, color: colors.textMuted },
    body: { fontSize: 14, lineHeight: 21, color: colors.text, marginVertical: spacing.sm },
  });
