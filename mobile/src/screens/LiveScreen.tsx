import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Button, Card, ErrorNote, Field, Loading } from '../components/ui';
import { useDialog } from '../components/Dialog';
import { useAuth } from '../context/AuthContext';
import { monitorApi } from '../api/endpoints';
import { spacing } from '../theme';
import { useColors } from '../context/ThemeContext';
import type { Colors } from '../theme';
import type { LiveAttempt, OnlineUser } from '../api/types';

const REFRESH_MS = 15000;
const time = (value: string) =>
  new Date(value).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export default function LiveScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { isAdmin } = useAuth();
  const dialog = useDialog();
  const [attempts, setAttempts] = useState<LiveAttempt[] | null>(null);
  const [online, setOnline] = useState<{ count: number; users: OnlineUser[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [exams, users] = await Promise.all([
        monitorApi.exams(),
        isAdmin ? monitorApi.online() : Promise.resolve(null),
      ]);
      setAttempts(exams.attempts);
      setOnline(users);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load.');
    }
  }, [isAdmin]);

  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), REFRESH_MS);
      return () => clearInterval(timer);
    }, [load])
  );

  const stop = async (a: LiveAttempt) => {
    setBusy(true);
    try {
      const res = await monitorApi.stop(a.attemptId, reason);
      setStopping(null);
      setReason('');
      await load();
      await dialog.notify('Exam stopped', res.message);
    } catch (e) {
      await dialog.notify('Error', e instanceof Error ? e.message : 'Could not stop the exam.');
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (!attempts && !error) return <Loading text="Loading live activity…" />;

  const writing = (attempts || []).filter((a) => !a.overdue);
  const overdue = (attempts || []).filter((a) => a.overdue);

  const row = (a: LiveAttempt) => (
    <Card key={a.attemptId}>
      <Text style={styles.name}>
        {a.studentName}
        {a.matricNumber ? ` · ${a.matricNumber}` : ''}
      </Text>
      <Text style={styles.meta}>{a.examTitle}</Text>
      <Text style={styles.meta}>
        Started {time(a.startedAt)} · {a.overdue ? 'time ran out' : 'ends'} {time(a.endsAt)}
      </Text>
      <Text style={styles.meta}>
        Answered {a.answered} of {a.total} · {a.warnings} warning(s) ·{' '}
        {a.online ? '🟢 Connected' : '⚪ Not connected'}
      </Text>
      {stopping === a.attemptId ? (
        <View style={{ marginTop: spacing.md }}>
          <Text style={styles.meta}>
            This submits and marks their saved answers. They cannot restart unless you delete the
            attempt.
          </Text>
          <Field
            label="Reason (optional)"
            value={reason}
            onChangeText={setReason}
            maxLength={200}
            accessibilityLabel="Reason for stopping"
          />
          <Button title="Confirm stop" variant="danger" size="sm" loading={busy} onPress={() => void stop(a)} />
          <Button title="Cancel" variant="ghost" size="sm" onPress={() => setStopping(null)} />
        </View>
      ) : (
        <Button
          title="Stop exam"
          variant="secondary"
          size="sm"
          style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
          onPress={() => {
            setReason('');
            setStopping(a.attemptId);
          }}
        />
      )}
    </Card>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <ErrorNote message={error} />

        <Text style={styles.heading}>Writing now ({writing.length})</Text>
        {writing.length === 0 && <Text style={styles.meta}>Nobody is writing an exam.</Text>}
        {writing.map(row)}

        {overdue.length > 0 && (
          <>
            <Text style={styles.heading}>Time ran out, not submitted ({overdue.length})</Text>
            {overdue.map(row)}
          </>
        )}

        {online && (
          <>
            <Text style={styles.heading}>Users online ({online.count})</Text>
            <Card>
              {online.users.map((u) => (
                <View key={u._id} style={styles.user}>
                  <Text style={styles.name}>{u.name}</Text>
                  <Text style={styles.meta}>
                    {[u.role, u.matricNumber, u.school].filter(Boolean).join(' · ')}
                  </Text>
                </View>
              ))}
            </Card>
          </>
        )}
        <Text style={styles.foot}>Updates every 15 seconds.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg },
    scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
    heading: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.text,
      marginTop: spacing.md,
      marginBottom: spacing.sm,
    },
    name: { fontSize: 15, fontWeight: '700', color: colors.text },
    meta: { fontSize: 13, color: colors.textMuted, marginTop: 2 },
    user: { paddingVertical: spacing.xs },
    foot: { fontSize: 12, color: colors.textMuted, textAlign: 'center', marginTop: spacing.lg },
  });
