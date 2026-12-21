import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { Button, Card, ErrorNote, Field } from './ui';
import { useDialog } from './Dialog';
import { authApi } from '../api/endpoints';
import { radius, spacing } from '../theme';
import { useColors } from '../context/ThemeContext';
import type { Colors } from '../theme';

/** undefined while loading or if the server cannot say. */
function useSecurityQuestion() {
  const [data, setData] = useState<{ question: string | null; options: string[] }>();
  const load = useCallback(() => {
    authApi
      .securityQuestion()
      .then(setData)
      .catch(() => setData(undefined));
  }, []);
  useFocusEffect(load);
  return { data, load };
}

/** Home screen nudge, shown until a question has been set. */
export function SecurityQuestionReminder() {
  const { data } = useSecurityQuestion();
  const navigation = useNavigation<any>();
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (!data || data.question) return null;
  return (
    <Card>
      <Text style={styles.title}>Set a security question</Text>
      <Text style={styles.hint}>It lets you reset your password yourself if you forget it.</Text>
      <Button title="Set it in Profile" size="sm" onPress={() => navigation.navigate('Profile')} />
    </Card>
  );
}

export function SecurityQuestionCard() {
  const { data, load } = useSecurityQuestion();
  const dialog = useDialog();
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [choice, setChoice] = useState('');
  const [answer, setAnswer] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!data) return null;
  const selected = choice || data.question || '';

  const save = async () => {
    if (!selected || answer.trim().length < 3 || !password) {
      setError('Choose a question, then enter an answer (3 characters or more) and your password.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await authApi.saveSecurityQuestion(selected, answer, password);
      setAnswer('');
      setPassword('');
      load();
      await dialog.notify('Saved', 'You can now use your answer if you forget your password.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <Text style={styles.title}>Security question</Text>
      <Text style={styles.hint}>
        {data.question
          ? 'A question is set. Saving again replaces it.'
          : 'Not set yet. Pick an answer that friends and classmates cannot guess.'}
      </Text>
      {data.options.map((option) => (
        <Pressable
          key={option}
          accessibilityRole="radio"
          accessibilityState={{ checked: selected === option }}
          onPress={() => setChoice(option)}
          style={[styles.option, selected === option && styles.chosen]}
        >
          <Text style={styles.optionText}>{option}</Text>
        </Pressable>
      ))}
      <ErrorNote message={error} />
      <Field
        label="Answer to security question"
        value={answer}
        onChangeText={setAnswer}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Security answer"
      />
      <Field
        label="Your password, to confirm"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        accessibilityLabel="Password to confirm security question"
      />
      <Button title="Save security question" onPress={save} loading={saving} />
    </Card>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    title: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: spacing.xs },
    hint: { fontSize: 13, color: colors.textMuted, lineHeight: 19, marginBottom: spacing.md },
    option: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      padding: spacing.md,
      marginBottom: spacing.sm,
    },
    chosen: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
    optionText: { fontSize: 14, color: colors.text },
  });
