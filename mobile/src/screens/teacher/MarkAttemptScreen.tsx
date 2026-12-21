import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, EmptyState, ErrorNote, Field, Loading } from '../../components/ui';
import { useDialog } from '../../components/Dialog';
import { attemptsApi } from '../../api/endpoints';
import { radius, spacing } from '../../theme';
import { useColors } from '../../context/ThemeContext';
import type { Colors } from '../../theme';
import type { MarkingSheet } from '../../api/types';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';

type Props = NativeStackScreenProps<RootStackParamList, 'MarkAttempt'>;

export default function MarkAttemptScreen({ route, navigation }: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const dialog = useDialog();
  const { attemptId } = route.params;
  const [sheet, setSheet] = useState<MarkingSheet | null>(null);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await attemptsApi.marking(attemptId);
      setSheet(res);
      // Unmarked essays start empty so a blank box is never saved as zero.
      setMarks(
        Object.fromEntries(
          res.questions.map((q) => [q.questionId, q.marked ? String(q.pointsEarned) : ''])
        )
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the answers.');
    } finally {
      setLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!sheet) return;
    const grades: { questionId: string; pointsEarned: number }[] = [];
    for (const [i, q] of sheet.questions.entries()) {
      const raw = (marks[q.questionId] ?? '').trim().replace(',', '.');
      if (!raw) continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0 || value > q.maxPoints) {
        setError(`Written answer ${i + 1}: enter a mark from 0 to ${q.maxPoints}.`);
        return;
      }
      // Leave untouched automatic marks alone.
      if (q.marked && value === q.pointsEarned && q.questionType !== 'essay') continue;
      grades.push({ questionId: q.questionId, pointsEarned: value });
    }
    if (grades.length === 0) {
      setError('Enter a mark for at least one answer.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await attemptsApi.grade(attemptId, grades);
      await dialog.notify('Saved', res.message);
      navigation.goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the marks.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Loading text="Loading answers…" />;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {!!sheet && (
          <>
            <Text style={styles.title}>{sheet.studentName}</Text>
            <Text style={styles.sub}>
              {sheet.examTitle} · current score {sheet.score}/{sheet.totalPoints}
            </Text>
          </>
        )}
        {sheet && sheet.questions.length === 0 && (
          <EmptyState icon="✅" title="Nothing to mark" subtitle="This attempt has no written answers." />
        )}
        {sheet?.questions.map((q, i) => (
          <Card key={q.questionId}>
            <Text style={styles.sub}>
              Written answer {i + 1} · {q.questionType.replace('-', ' ')}
              {q.marked ? '' : ' · needs marking'}
            </Text>
            <Text style={styles.question}>{q.questionText}</Text>
            <View style={styles.answer}>
              <Text style={styles.answerText}>{q.textAnswer || '(left blank)'}</Text>
            </View>
            {!!q.modelAnswer && <Text style={styles.sub}>Marking guide: {q.modelAnswer}</Text>}
            <Field
              label={`Mark out of ${q.maxPoints}`}
              value={marks[q.questionId] ?? ''}
              onChangeText={(t) => setMarks((prev) => ({ ...prev, [q.questionId]: t }))}
              keyboardType="decimal-pad"
              accessibilityLabel={`Mark for written answer ${i + 1}`}
            />
          </Card>
        ))}
        <ErrorNote message={error} />
        {!!sheet?.questions.length && <Button title="Save marks" onPress={save} loading={saving} />}
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg },
    scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
    title: { fontSize: 20, fontWeight: '800', color: colors.text },
    sub: { fontSize: 13, color: colors.textMuted, marginBottom: spacing.md },
    question: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: spacing.md },
    answer: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      padding: spacing.md,
      marginBottom: spacing.md,
      backgroundColor: colors.bg,
    },
    answerText: { fontSize: 15, color: colors.text, lineHeight: 22 },
  });
