import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Button, Card, ErrorNote, Loading } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { quizApi } from '../api/endpoints';
import { radius, spacing } from '../theme';
import { useColors } from '../context/ThemeContext';
import type { Colors } from '../theme';
import type { Leaderboard, LeaderboardRow, QuizQuestion, QuizToday } from '../api/types';

const PERIODS = [
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'semester', label: 'Semester' },
] as const;
type Period = (typeof PERIODS)[number]['key'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 20261221 -> "21 Dec 2026" */
const dayLabel = (d: number) =>
  `${d % 100} ${MONTHS[(Math.floor(d / 100) % 100) - 1]} ${Math.floor(d / 10000)}`;

export default function QuizScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { user } = useAuth();
  const isStudent = user?.role === 'student';
  const [quiz, setQuiz] = useState<QuizToday | null>(null);
  const [playing, setPlaying] = useState<{ day: number; questions: QuizQuestion[] } | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [period, setPeriod] = useState<Period>('week');
  const [previous, setPrevious] = useState(false);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [today, table] = await Promise.all([
        isStudent ? quizApi.today() : Promise.resolve(null),
        quizApi.leaderboard(period, previous),
      ]);
      setQuiz(today);
      setBoard(table);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the quiz.');
    } finally {
      setLoading(false);
    }
  }, [isStudent, period, previous]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const start = () =>
    run(async () => {
      setAnswers({});
      setPlaying(await quizApi.start());
    });

  const submit = () =>
    run(async () => {
      if (!playing) return;
      await quizApi.submit(
        playing.day,
        playing.questions.map((_, i) => answers[i] ?? -1)
      );
      setPlaying(null);
      await load();
    });

  if (loading) return <Loading text="Loading the quiz…" />;

  const boardRow = (r: LeaderboardRow) => (
    <View key={r.rank} style={[styles.row, r.me && styles.mine]}>
      <Text style={styles.rank}>{r.rank}</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.name}>
          {r.name}
          {r.me ? ' (you)' : ''}
        </Text>
        <Text style={styles.meta}>
          {[r.school, r.matricNumber, r.email].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <Text style={styles.points}>{r.points} pts</Text>
    </View>
  );

  const answered = Object.keys(answers).length;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <ErrorNote message={error} />

        {playing ? (
          <>
            {playing.questions.map((q, i) => (
              <Card key={i}>
                <Text style={styles.name}>
                  {i + 1}. {q.text}
                </Text>
                {q.options.map((o) => (
                  <Pressable
                    key={o.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: answers[i] === o.id }}
                    onPress={() => setAnswers((a) => ({ ...a, [i]: o.id }))}
                    style={[styles.option, answers[i] === o.id && styles.mine]}
                  >
                    <Text style={styles.body}>{o.text}</Text>
                  </Pressable>
                ))}
              </Card>
            ))}
            <Button
              title={`Submit (${answered} of ${playing.questions.length} answered)`}
              onPress={() => void submit()}
              loading={busy}
              disabled={answered === 0}
            />
            <Text style={styles.foot}>One try only. Faster finishes break ties.</Text>
          </>
        ) : (
          <>
            {quiz && (
              <Card>
                <Text style={styles.heading}>
                  Today{quiz.streak > 0 ? ` · 🔥 ${quiz.streak}-day streak` : ''}
                </Text>
                {!quiz.available ? (
                  <Text style={styles.meta}>No quiz today. Check back soon.</Text>
                ) : quiz.done ? (
                  <Text style={styles.body}>
                    You scored {quiz.score} of {quiz.total}. The answers appear here tomorrow.
                  </Text>
                ) : (
                  <>
                    <Text style={styles.meta}>
                      {quiz.total} questions, one try. Your time starts when you press the button.
                    </Text>
                    <Button
                      title={quiz.started ? 'Continue quiz' : 'Start quiz'}
                      onPress={() => void start()}
                      loading={busy}
                      style={{ marginTop: spacing.sm }}
                    />
                  </>
                )}
              </Card>
            )}

            {!isStudent && board?.eligibleQuestions !== undefined && (
              <Card>
                <Text style={styles.body}>
                  {board.eligibleQuestions} past questions can appear in the quiz (at least 5
                  needed). Move questions to Past Questions to add more.
                </Text>
              </Card>
            )}

            <Card>
              <Text style={styles.heading}>Leaderboard</Text>
              <View style={styles.tabs}>
                {PERIODS.map((p) => (
                  <Button
                    key={p.key}
                    title={p.label}
                    size="sm"
                    variant={period === p.key ? 'primary' : 'secondary'}
                    onPress={() => setPeriod(p.key)}
                  />
                ))}
                <Button
                  title={previous ? 'Show current' : 'Show last winners'}
                  size="sm"
                  variant="ghost"
                  onPress={() => setPrevious((v) => !v)}
                />
              </View>
              {board?.startsOn ? (
                <Text style={styles.body}>
                  The competition starts on {dayLabel(board.startsOn)}. You can play the daily quiz
                  now, but scores before then don't count.
                </Text>
              ) : board && (
                <Text style={styles.meta}>
                  {dayLabel(board.from)} – {dayLabel(board.to)} · {board.players} player(s)
                </Text>
              )}
              {board && !board.startsOn && board.rows.length === 0 && <Text style={styles.meta}>No scores yet.</Text>}
              {board?.rows.map(boardRow)}
              {board?.mine && board.mine.rank > 10 && boardRow(board.mine)}
              <Text style={styles.foot}>
                Top student each week, month and semester wins a gift (recharge card, data or
                money). Semesters end 30 June and 31 December. Equal points go to the faster
                player.
              </Text>
            </Card>

            {quiz?.previous && (
              <Card>
                <Text style={styles.heading}>
                  Answers for {dayLabel(quiz.previous.day)} · you got {quiz.previous.score}
                </Text>
                {quiz.previous.questions.map((q, i) => (
                  <View key={i} style={{ marginBottom: spacing.md }}>
                    <Text style={styles.name}>
                      {i + 1}. {q.text}
                    </Text>
                    <Text style={styles.body}>
                      {q.yours === q.correct ? '✅' : '❌'} You: {q.yours ?? 'no answer'}
                    </Text>
                    {q.yours !== q.correct && <Text style={styles.body}>Correct: {q.correct}</Text>}
                    {!!q.explanation && <Text style={styles.meta}>{q.explanation}</Text>}
                  </View>
                ))}
              </Card>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg },
    scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
    heading: { fontSize: 17, fontWeight: '800', color: colors.text, marginBottom: spacing.sm },
    name: { fontSize: 15, fontWeight: '700', color: colors.text },
    body: { fontSize: 14, color: colors.text, marginTop: 2 },
    meta: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
    foot: { fontSize: 12, color: colors.textMuted, textAlign: 'center', marginTop: spacing.md },
    option: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      padding: spacing.md,
      marginTop: spacing.sm,
    },
    tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.sm },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.sm },
    mine: { backgroundColor: colors.primaryLight, borderRadius: radius.md },
    rank: { width: 24, fontSize: 15, fontWeight: '800', color: colors.textMuted },
    points: { fontSize: 14, fontWeight: '800', color: colors.primary },
  });
