import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Card, EmptyState } from '../../components/ui';
import { radius, spacing } from '../../theme';
import { useColors } from '../../context/ThemeContext';
import type { Colors } from '../../theme';
import type { QuestionStat } from '../../api/types';

/** Questions ordered by how many students missed them, worst first. */
export default function QuestionAnalysis({ items }: { items: QuestionStat[] }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const ranked = [...items].sort((a, b) => b.missedPercent - a.missedPercent || a.number - b.number);

  if (!ranked.some((q) => q.total > 0 || q.unmarked > 0)) {
    return (
      <EmptyState
        icon="📊"
        title="Nothing to analyse yet"
        subtitle="Question results appear after students submit."
      />
    );
  }

  return (
    <>
      <Text style={styles.note}>
        Hardest first. "Missed" means the student got less than half the marks or left it blank.
      </Text>
      {ranked.map((q) => {
        const bad = q.missedPercent >= 50;
        const tint = bad ? colors.danger : colors.success;
        return (
          <Card key={q.questionId}>
            <Text style={styles.question}>
              Q{q.number}. {q.questionText}
            </Text>
            {q.total > 0 ? (
              <>
                <Text style={[styles.headline, { color: tint }]}>
                  {q.missedPercent}% missed ({q.missed} of {q.total})
                </Text>
                <View style={styles.bar}>
                  <View style={[styles.fill, { width: `${q.missedPercent}%`, backgroundColor: tint }]} />
                </View>
                <Text style={styles.meta}>
                  Average mark {q.averagePercent}% · {q.skipped} left blank
                </Text>
              </>
            ) : null}
            {q.unmarked > 0 && <Text style={styles.meta}>{q.unmarked} answer(s) still to mark</Text>}
            {q.total > 0 &&
              q.options.map((o, i) => (
                <Text key={i} style={[styles.option, o.isCorrect && styles.correct]}>
                  {String.fromCharCode(65 + i)}. {o.text} — {o.count}
                  {o.isCorrect ? ' ✓' : ''}
                </Text>
              ))}
          </Card>
        );
      })}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    note: { fontSize: 13, color: colors.textMuted, marginBottom: spacing.md },
    question: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
    headline: { fontSize: 15, fontWeight: '800' },
    bar: {
      height: 6,
      borderRadius: radius.pill,
      backgroundColor: colors.border,
      marginVertical: spacing.sm,
      overflow: 'hidden',
    },
    fill: { height: 6 },
    meta: { fontSize: 13, color: colors.textMuted },
    option: { fontSize: 13, color: colors.textMuted, marginTop: 4 },
    correct: { color: colors.success, fontWeight: '700' },
  });
