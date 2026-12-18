import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, ErrorNote, Field, Loading } from '../../components/ui';
import SchoolPicker from '../../components/SchoolPicker';
import { schoolsApi } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { spacing } from '../../theme';
import { useColors } from '../../context/ThemeContext';
import type { Colors } from '../../theme';
import type { School } from '../../api/types';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';

type Props = NativeStackScreenProps<RootStackParamList, 'CompleteProfile'>;

export default function CompleteProfileScreen(_props: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { user, completeProfile } = useAuth();
  const [schools, setSchools] = useState<School[]>([]);
  const [schoolId, setSchoolId] = useState('');
  const [schoolsLoading, setSchoolsLoading] = useState(false);
  const [schoolLoadError, setSchoolLoadError] = useState<string | null>(null);
  const [matricNumber, setMatricNumber] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const needsSchool = !user?.school;
  const needsMatricNumber = user?.role === 'student' && !user.matricNumber?.trim();

  useEffect(() => {
    if (!needsSchool) return;
    let mounted = true;
    setSchoolsLoading(true);
    schoolsApi
      .list()
      .then(({ schools: availableSchools }) => {
        if (mounted) setSchools(availableSchools);
      })
      .catch((e: unknown) => {
        if (mounted) {
          setSchoolLoadError(e instanceof Error ? e.message : 'Could not load schools.');
        }
      })
      .finally(() => {
        if (mounted) setSchoolsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [needsSchool]);

  const onSubmit = async () => {
    if (needsSchool && !schoolId) {
      setError('Please select your school.');
      return;
    }
    if (needsMatricNumber && !matricNumber.trim()) {
      setError('Matric number is required for student accounts.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await completeProfile({
        ...(needsSchool ? { schoolId } : {}),
        ...(needsMatricNumber ? { matricNumber } : {}),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update your account.');
    } finally {
      setBusy(false);
    }
  };

  if (!user) return <Loading text="Loading account…" />;

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>Complete your account</Text>
          <Text style={styles.subtitle}>
            We’ve updated the registration requirements. Add the missing details to continue. Your
            existing account will be kept; you do not need to register again.
          </Text>

          <View style={styles.accountCard}>
            <Text style={styles.accountName}>{user.name}</Text>
            <Text style={styles.accountEmail}>{user.email}</Text>
          </View>

          <ErrorNote message={error} />

          {needsSchool ? (
            <>
              <SchoolPicker
                schools={schools}
                value={schoolId}
                onChange={setSchoolId}
                loading={schoolsLoading}
              />
              {schoolLoadError ? (
                <Text style={styles.schoolHelp}>{schoolLoadError}</Text>
              ) : schools.length === 0 && !schoolsLoading ? (
                <Text style={styles.schoolHelp}>
                  No schools are available yet. Please contact an administrator.
                </Text>
              ) : null}
            </>
          ) : (
            <Text style={styles.existingSchool}>
              School: {typeof user.school === 'object' ? user.school.name : 'already on file'}
            </Text>
          )}

          {needsMatricNumber && (
            <Field
              label="Matric number"
              value={matricNumber}
              onChangeText={setMatricNumber}
              placeholder="e.g. MAC/2026/001"
              autoCapitalize="characters"
              autoCorrect={false}
            />
          )}

          <Button
            title="Save and continue"
            onPress={onSubmit}
            loading={busy}
            disabled={schoolsLoading || (needsSchool && schools.length === 0)}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.bg },
    scroll: { flexGrow: 1, justifyContent: 'center', padding: spacing.xl, paddingBottom: spacing.xxl },
    title: { fontSize: 26, fontWeight: '800', color: colors.text },
    subtitle: { fontSize: 15, color: colors.textMuted, lineHeight: 22, marginTop: spacing.sm, marginBottom: spacing.xl },
    accountCard: {
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: spacing.lg,
      marginBottom: spacing.xl,
    },
    accountName: { color: colors.text, fontSize: 16, fontWeight: '700' },
    accountEmail: { color: colors.textMuted, fontSize: 14, marginTop: spacing.xs },
    schoolHelp: { color: colors.textMuted, fontSize: 12, marginTop: -spacing.md, marginBottom: spacing.lg },
    existingSchool: { color: colors.textMuted, fontSize: 14, marginBottom: spacing.lg },
  });
