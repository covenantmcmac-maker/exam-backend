import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { Button, Card } from './ui';
import { quizApi } from '../api/endpoints';
import { spacing } from '../theme';
import { useColors } from '../context/ThemeContext';
import type { Colors } from '../theme';
import type { QuizToday } from '../api/types';

/** Home screen entry to the daily quiz, with the current streak. */
export default function DailyQuizCard() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const navigation = useNavigation<any>();
  const [quiz, setQuiz] = useState<QuizToday | null>(null);

  useFocusEffect(
    useCallback(() => {
      quizApi
        .today()
        .then(setQuiz)
        .catch(() => setQuiz(null));
    }, [])
  );

  if (!quiz) return null;
  const status = !quiz.available
    ? 'No quiz today. Check back soon.'
    : quiz.done
      ? `Done: ${quiz.score} of ${quiz.total}. Come back tomorrow.`
      : `${quiz.total} questions. Play every day and climb the leaderboard.`;

  return (
    <Card>
      <Text style={styles.title}>Daily quiz{quiz.streak > 0 ? ` · 🔥 ${quiz.streak}-day streak` : ''}</Text>
      <Text style={styles.text}>{status}</Text>
      <Button
        title={quiz.available && !quiz.done ? 'Play now' : 'Leaderboard and answers'}
        onPress={() => navigation.navigate('Quiz')}
      />
    </Card>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    title: { fontSize: 17, fontWeight: '800', color: colors.text },
    text: { fontSize: 14, color: colors.textMuted, marginVertical: spacing.sm },
  });
