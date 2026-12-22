import React, { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ErrorNote, Field } from '../../components/ui';
import { useDialog } from '../../components/Dialog';
import { authApi } from '../../api/endpoints';
import { spacing } from '../../theme';
import { useColors } from '../../context/ThemeContext';
import type { Colors } from '../../theme';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { AuthStackParamList } from '../../navigation/types';

type Props = NativeStackScreenProps<AuthStackParamList, 'ForgotPassword'>;

export default function ForgotPasswordScreen({ navigation }: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const dialog = useDialog();
  const [identifier, setIdentifier] = useState('');
  const [account, setAccount] = useState<{ name: string | null; question: string | null } | null>(
    null
  );
  const [answer, setAnswer] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  const search = () => {
    if (!identifier.trim()) {
      setError('Enter your email or matric number.');
      return;
    }
    void run(async () => {
      setAccount(await authApi.recoveryQuestion(identifier.trim()));
    });
  };

  const reset = () => {
    if (!answer.trim() || password.length < 6) {
      setError('Enter your answer and a password of at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The passwords do not match.');
      return;
    }
    void run(async () => {
      const res = await authApi.resetPassword(identifier.trim(), answer, password);
      await dialog.notify('Password changed', res.message);
      navigation.goBack();
    });
  };

  const startAgain = () => {
    setAccount(null);
    setAnswer('');
    setError(null);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>Reset your password</Text>
          <Text style={styles.subtitle}>
            {account
              ? 'Not your account? Search again with the correct details.'
              : 'Search for your account with your email or matric number.'}
          </Text>

          <ErrorNote message={error} />

          {!account ? (
            <>
              <Field
                label="Email or matric number"
                value={identifier}
                onChangeText={setIdentifier}
                autoCapitalize="none"
                autoCorrect={false}
                onSubmitEditing={search}
              />
              <Button title="Search account" onPress={search} loading={busy} />
            </>
          ) : !account.question ? (
            <>
              <Text style={styles.question}>
                {account.name
                  ? `Account found: ${account.name}`
                  : 'This account can only be reset by the admin.'}
              </Text>
              {!!account.name && (
                <Text style={styles.subtitle}>
                  No security question is set. Contact the admin below.
                </Text>
              )}
              <Button title="Search again" variant="ghost" onPress={startAgain} />
            </>
          ) : (
            <>
              <Text style={styles.subtitle}>Account found: {account.name}</Text>
              <Text style={styles.question}>{account.question}</Text>
              <Field
                label="Your answer"
                value={answer}
                onChangeText={setAnswer}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Field
                label="New password"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
              />
              <Field
                label="Confirm new password"
                value={confirm}
                onChangeText={setConfirm}
                secureTextEntry
                autoCapitalize="none"
                onSubmitEditing={reset}
              />
              <Button title="Change password" onPress={reset} loading={busy} />
              <Button title="Search again" variant="ghost" onPress={startAgain} />
            </>
          )}

          <Text style={[styles.subtitle, styles.help]}>
            Forgot the answer? The admin can give you a temporary password.
          </Text>
          <Button
            title="WhatsApp admin"
            variant="secondary"
            onPress={() => void Linking.openURL('https://wa.me/2348106318820')}
          />
          <Button
            title="Email admin"
            variant="secondary"
            onPress={() => void Linking.openURL('mailto:covenantmcmac@gmail.com')}
          />
          <Button title="Back to login" variant="ghost" onPress={() => navigation.goBack()} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg },
    scroll: { padding: spacing.xl, flexGrow: 1, justifyContent: 'center', gap: spacing.sm },
    question: { fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
    help: { marginTop: spacing.lg, marginBottom: 0 },
    title: { fontSize: 26, fontWeight: '800', color: colors.text },
    subtitle: { fontSize: 15, color: colors.textMuted, marginBottom: spacing.lg, lineHeight: 22 },
  });
