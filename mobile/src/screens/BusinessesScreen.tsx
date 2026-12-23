import React, { useCallback, useMemo, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Button, Card, EmptyState, ErrorNote, Field, Loading } from '../components/ui';
import { BusinessSummary, SOCIALS } from '../components/FeaturedBusiness';
import { useDialog } from '../components/Dialog';
import { useAuth } from '../context/AuthContext';
import { businessesApi } from '../api/endpoints';
import { canPickPhoto, pickPhoto } from '../utils/pickPhoto';
import { spacing } from '../theme';
import { useColors } from '../context/ThemeContext';
import type { Colors } from '../theme';
import type { Business, BusinessInput, SocialLinks } from '../api/types';

const BLANK = {
  name: '',
  category: '',
  description: '',
  whatsapp: '',
  links: {} as SocialLinks,
  featured: false,
};
const ADVERTISE_URL = `https://wa.me/2348106318820?text=${encodeURIComponent(
  'Hello, I would like to list my business on the MAC Multimedia Exams Marketplace.'
)}`;

export default function BusinessesScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { isAdmin } = useAuth();
  const dialog = useDialog();
  const [items, setItems] = useState<Business[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(BLANK);
  const [months, setMonths] = useState('1');
  const [photo, setPhoto] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await businessesApi.list();
      setItems(res.businesses);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load businesses.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const clearForm = () => {
    setForm(BLANK);
    setMonths('1');
    setPhoto(null);
    setEditing(null);
    setFormError(null);
  };

  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
      await load();
    } catch (e) {
      await dialog.notify('Error', e instanceof Error ? e.message : 'That did not work.');
    }
  };

  const save = async () => {
    setSaving(true);
    setFormError(null);
    try {
      const input: BusinessInput = { ...form, ...(photo ? { photo } : {}) };
      if (editing) await businessesApi.update(editing, input);
      else await businessesApi.create({ ...input, months: Number(months) });
      clearForm();
      await load();
      await dialog.notify('Saved', 'The business listing has been saved.');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  const choosePhoto = async () => {
    try {
      const picked = await pickPhoto();
      if (picked) setPhoto(picked);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not use that picture.');
    }
  };

  const edit = (b: Business) => {
    setEditing(b._id);
    setPhoto(null);
    setFormError(null);
    setForm({
      name: b.name,
      category: b.category,
      description: b.description,
      whatsapp: b.whatsapp,
      links: b.links ?? {},
      featured: b.featured,
    });
  };

  const remove = async (b: Business) => {
    const ok = await dialog.confirm('Remove business', `Remove ${b.name} and its counts?`, {
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (ok) await run(() => businessesApi.remove(b._id));
  };

  const statusLine = (b: Business) => {
    const expired = new Date(b.expiresAt!).getTime() <= Date.now();
    const state = !b.isActive ? 'Paused' : expired ? 'Expired' : 'Live';
    const date = new Date(b.expiresAt!).toLocaleDateString();
    return `${state} · ${expired ? 'ended' : 'ends'} ${date}${b.featured ? ' · Featured' : ''}`;
  };

  if (loading) return <Loading text="Loading the Marketplace…" />;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <ErrorNote message={error} />

        {isAdmin && (
          <Card>
            <Text style={styles.heading}>{editing ? 'Edit business' : 'Add a business'}</Text>
            <Field label="Business name" value={form.name} maxLength={80} accessibilityLabel="Business name"
              onChangeText={(name) => setForm((f) => ({ ...f, name }))} />
            <Field label="Category (optional)" value={form.category} maxLength={40} accessibilityLabel="Category"
              placeholder="e.g. Fashion, Food, Gadgets"
              onChangeText={(category) => setForm((f) => ({ ...f, category }))} />
            <Field label="Description" value={form.description} maxLength={300} multiline
              accessibilityLabel="Description" style={{ minHeight: 90, textAlignVertical: 'top' }}
              onChangeText={(description) => setForm((f) => ({ ...f, description }))} />
            <Field label="WhatsApp number" value={form.whatsapp} keyboardType="phone-pad"
              accessibilityLabel="WhatsApp number" placeholder="0803 000 0000"
              onChangeText={(whatsapp) => setForm((f) => ({ ...f, whatsapp }))} />
            <Text style={styles.meta}>Add WhatsApp, any of the links below, or both.</Text>
            {SOCIALS.map(({ key, label, hint }) => (
              <Field key={key} label={`${label} (optional)`} value={form.links[key] ?? ''} placeholder={hint}
                accessibilityLabel={label} autoCapitalize="none" autoCorrect={false}
                onChangeText={(value) => setForm((f) => ({ ...f, links: { ...f.links, [key]: value } }))} />
            ))}
            {!editing && (
              <Field label="Months paid for (1 to 12)" value={months} keyboardType="number-pad"
                accessibilityLabel="Months paid for" onChangeText={setMonths} />
            )}
            <View style={styles.buttons}>
              <Button
                title={form.featured ? '★ Featured on home screen' : '☆ Not featured'}
                variant="secondary"
                size="sm"
                onPress={() => setForm((f) => ({ ...f, featured: !f.featured }))}
              />
              {canPickPhoto && (
                <Button title={photo ? 'Photo chosen ✓' : 'Choose photo'} variant="secondary" size="sm"
                  onPress={() => void choosePhoto()} />
              )}
            </View>
            {!canPickPhoto && <Text style={styles.meta}>Add photos from the web version.</Text>}
            <ErrorNote message={formError} />
            <Button title={editing ? 'Save changes' : 'Add business'} onPress={() => void save()} loading={saving} />
            {editing && <Button title="Cancel" variant="ghost" onPress={clearForm} />}
          </Card>
        )}

        {items.length === 0 && !error && (
          <EmptyState icon="🛍️" title="No businesses yet" subtitle="Businesses will appear here." />
        )}

        {items.map((b) => (
          <Card key={b._id}>
            <BusinessSummary business={b} />
            {isAdmin && (
              <>
                <Text style={[styles.meta, { marginTop: spacing.md }]}>{statusLine(b)}</Text>
                <Text style={styles.meta}>
                  Shown {b.views} times · {b.taps} contact taps
                </Text>
                <View style={styles.buttons}>
                  <Button title="Edit" size="sm" variant="secondary" onPress={() => edit(b)} />
                  <Button title="Renew 1 month" size="sm" variant="secondary"
                    onPress={() => void run(() => businessesApi.update(b._id, { renewMonths: 1 }))} />
                  <Button title={b.isActive ? 'Pause' : 'Resume'} size="sm" variant="ghost"
                    onPress={() => void run(() => businessesApi.update(b._id, { isActive: !b.isActive }))} />
                  <Button title="Remove" size="sm" variant="ghost" onPress={() => void remove(b)} />
                </View>
              </>
            )}
          </Card>
        ))}

        {!isAdmin && (
          <Button title="List your business" variant="secondary" onPress={() => void Linking.openURL(ADVERTISE_URL)} />
        )}
        <Text style={styles.disclaimer}>
          These businesses are run by their owners. MAC Multimedia does not guarantee their goods or
          services, so check before you pay.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg },
    scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
    heading: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: spacing.md },
    meta: { fontSize: 13, color: colors.textMuted },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginVertical: spacing.sm },
    disclaimer: { fontSize: 12, color: colors.textMuted, textAlign: 'center', marginTop: spacing.lg },
  });
