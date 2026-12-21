import React, { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';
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
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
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

  const sendCode = () => {
    if (!identifier.trim()) {
      setError('Enter your email or matric number.');
      return;
    }
    void run(async () => {
      await authApi.forgotPassword(identifier.trim());
      setCodeSent(true);
    });
  };

  const reset = () => {
    if (!code.trim() || password.length < 6) {
      setError('Enter the code and a password of at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The passwords do not match.');
      return;
    }
    void run(async () => {
      const res = await authApi.resetPassword(identifier.trim(), code.trim(), password);
      await dialog.notify('Password changed', res.message);
      navigation.goBack();
    });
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
            {codeSent
              ? 'If that account exists, we emailed it a 6-digit code. Check your spam folder too. The code lasts 15 minutes.'
              : 'We will email a 6-digit code to the address on your account.'}
          </Text>

          <ErrorNote message={error} />

          {!codeSent ? (
            <>
              <Field
                label="Email or matric number"
                value={identifier}
                onChangeText={setIdentifier}
                autoCapitalize="none"
                autoCorrect={false}
                onSubmitEditing={sendCode}
              />
              <Button title="Send code" onPress={sendCode} loading={busy} />
            </>
          ) : (
            <>
              <Field
                label="6-digit code"
                value={code}
                onChangeText={setCode}
                keyboardType="number-pad"
                maxLength={6}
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
              <Button title="Send a new code" variant="ghost" onPress={() => setCodeSent(false)} />
            </>
          )}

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
    title: { fontSize: 26, fontWeight: '800', color: colors.text },
    subtitle: { fontSize: 15, color: colors.textMuted, marginBottom: spacing.lg, lineHeight: 22 },
  });
