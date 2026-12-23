import React, { useCallback, useMemo, useState } from 'react';
import { Image, Linking, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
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

export function BusinessSummary({ business }: { business: Business }) {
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
      {!!business.description && <Text style={styles.body}>{business.description}</Text>}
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

/** Home screen: one sponsored business (if any) and the way to see them all. */
export default function FeaturedBusiness() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const navigation = useNavigation<any>();
  const [business, setBusiness] = useState<Business | null>(null);

  useFocusEffect(
    useCallback(() => {
      // An advert must never get in the way, so failures are silent.
      businessesApi
        .featured()
        .then((res) => setBusiness(res.business))
        .catch(() => setBusiness(null));
    }, [])
  );

  return (
    <View style={styles.wrap}>
      {business && (
        <Card>
          <Text style={styles.meta}>Sponsored</Text>
          <BusinessSummary business={business} />
        </Card>
      )}
      <Button
        title="Marketplace"
        variant="secondary"
        onPress={() => navigation.navigate('Businesses')}
      />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { marginBottom: spacing.lg },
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
