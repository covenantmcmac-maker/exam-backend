import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Badge, Button, Card, Field, Loading, StatTile } from '../../components/ui';
import { adminApi } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { useDialog } from '../../components/Dialog';
import { radius, spacing } from '../../theme';
import { useColors } from '../../context/ThemeContext';
import type { Colors } from '../../theme';
import type {
  AccessType,
  AdminPaymentsResult,
  AdminPlatformConfig,
  AdminStats,
  Exam,
  ExamAttempt,
  Payment,
  Role,
  User,
} from '../../api/types';

type Tab = 'overview' | 'users' | 'exams' | 'attempts' | 'payments' | 'settings';

const TABS: { key: Tab; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'users', label: 'Users' },
  { key: 'exams', label: 'Exams' },
  { key: 'attempts', label: 'Attempts' },
  { key: 'payments', label: 'Payments' },
  { key: 'settings', label: 'Settings' },
];

const makeRoleTint = (colors: Colors): Record<string, { fg: string; bg: string }> => ({
  admin: { fg: colors.danger, bg: colors.dangerLight },
  teacher: { fg: colors.primary, bg: colors.primaryLight },
  student: { fg: colors.success, bg: colors.successLight },
});

export default function AdminPanelScreen() {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const roleTint = useMemo(() => makeRoleTint(colors), [colors]);
  const { user: me } = useAuth();
  const dialog = useDialog();
  const [tab, setTab] = useState<Tab>('overview');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [search, setSearch] = useState('');
  const [payments, setPayments] = useState<AdminPaymentsResult | null>(null);
  const [platformConfig, setPlatformConfig] = useState<AdminPlatformConfig | null>(null);
  const [configBusy, setConfigBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, u, e, a, p, c] = await Promise.all([
        adminApi.stats(),
        adminApi.users(),
        adminApi.exams(),
        adminApi.attempts(),
        adminApi.payments(),
        adminApi.getConfig(),
      ]);
      setStats(s);
      setUsers(u.users);
      setExams(e);
      setAttempts(a);
      setPayments(p);
      setPlatformConfig(c);
    } catch (err) {
      void dialog.notify('Error', err instanceof Error ? err.message : 'Could not load admin data.');
    } finally {
      setLoading(false);
    }
  }, [dialog]);

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const updatePlatformConfig = async (updates: Partial<AdminPlatformConfig>) => {
    setConfigBusy(true);
    try {
      const res = await adminApi.updateConfig(updates);
      setPlatformConfig(res.config);
      await dialog.notify('Saved', 'Registration settings updated.');
    } catch (err) {
      await dialog.notify('Error', err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setConfigBusy(false);
    }
  };

  const toggleRegistrationFee = async () => {
    const current = platformConfig?.studentRegistrationFee ?? 0;
    const choice = await dialog.choose<number>(
      'Registration fee',
      current > 0
        ? `Currently ₦${current.toLocaleString()} per new student. Choose a new amount, or turn it off.`
        : 'Registration is currently free. Choose an amount to charge new students once.',
      [
        { label: 'Free — no fee', value: 0 },
        { label: '₦500 once', value: 500 },
        { label: '₦1,000 once', value: 1000 },
        { label: '₦2,000 once', value: 2000 },
        { label: '₦5,000 once', value: 5000 },
      ]
    );
    if (choice === null) return;
    await updatePlatformConfig({ studentRegistrationFee: choice });
  };

  const myId = me?.id || me?._id;

  const changeRole = async (u: User) => {
    const id = u._id || u.id;
    if (!id) return;
    const roles: Role[] = ['student', 'teacher', 'admin'];
    const next = await dialog.choose<Role>(
      'Change role',
      `Set a new role for ${u.name}.`,
      roles
        .filter((r) => r !== u.role)
        .map((r) => ({ label: r.charAt(0).toUpperCase() + r.slice(1), value: r }))
    );
    if (!next) return;
    try {
      await adminApi.changeRole(id, next);
      setUsers((prev) => prev.map((x) => ((x._id || x.id) === id ? { ...x, role: next } : x)));
    } catch (e) {
      void dialog.notify('Error', e instanceof Error ? e.message : 'Update failed.');
    }
  };

  const toggleAccess = async (u: User) => {
    const id = u._id || u.id;
    if (!id) return;
    const isFree = u.accessType === 'free';
    const next: AccessType = isFree ? 'paid' : 'free';
    const ok = await dialog.confirm(
      isFree ? 'Make access paid?' : 'Make access free?',
      isFree
        ? `${u.name} will go back to paid access.`
        : `${u.name} will get free access to the site.`,
      { confirmLabel: isFree ? 'Make paid' : 'Make free' }
    );
    if (!ok) return;
    try {
      await adminApi.setAccess(id, next);
      setUsers((prev) =>
        prev.map((x) => ((x._id || x.id) === id ? { ...x, accessType: next } : x))
      );
    } catch (e) {
      void dialog.notify('Error', e instanceof Error ? e.message : 'Update failed.');
    }
  };

  const deleteUser = async (u: User) => {
    const id = u._id || u.id;
    if (!id) return;
    const ok = await dialog.confirm('Delete user?', `${u.name} will be permanently removed.`, {
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    try {
      await adminApi.removeUser(id);
      setUsers((prev) => prev.filter((x) => (x._id || x.id) !== id));
    } catch (e) {
      void dialog.notify('Error', e instanceof Error ? e.message : 'Delete failed.');
    }
  };

  const deleteExam = async (exam: Exam) => {
    const ok = await dialog.confirm(
      'Delete exam?',
      `“${exam.title}” and all attempts will be removed.`,
      { confirmLabel: 'Delete', destructive: true }
    );
    if (!ok) return;
    try {
      await adminApi.removeExam(exam._id);
      setExams((prev) => prev.filter((e) => e._id !== exam._id));
    } catch (e) {
      void dialog.notify('Error', e instanceof Error ? e.message : 'Delete failed.');
    }
  };

  const deleteAttempt = async (a: ExamAttempt) => {
    const ok = await dialog.confirm(
      'Delete attempt?',
      'The student will be able to retake this exam.',
      { confirmLabel: 'Delete', destructive: true }
    );
    if (!ok) return;
    try {
      await adminApi.removeAttempt(a._id);
      setAttempts((prev) => prev.filter((x) => x._id !== a._id));
    } catch (e) {
      void dialog.notify('Error', e instanceof Error ? e.message : 'Delete failed.');
    }
  };

  if (loading) return <Loading text="Loading admin data…" />;

  const term = search.trim().toLowerCase();
  const visibleUsers = term
    ? users.filter(
        (u) =>
          u.name.toLowerCase().includes(term) || u.email.toLowerCase().includes(term)
      )
    : users;

  return (
    <SafeAreaView style={styles.safe} edges={['bottom']}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.tabStrip}
        contentContainerStyle={styles.tabStripInner}
      >
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              style={[styles.tab, active && styles.tabActive]}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        keyboardShouldPersistTaps="handled"
      >
        {tab === 'overview' && (
          <>
            <View style={styles.statRow}>
              <StatTile label="Users" value={stats?.totalUsers ?? 0} />
              <StatTile label="Students" value={stats?.totalStudents ?? 0} tint={colors.success} />
              <StatTile label="Teachers" value={stats?.totalTeachers ?? 0} tint={colors.accent} />
            </View>
            <View style={[styles.statRow, { marginTop: spacing.md }]}>
              <StatTile label="Admins" value={stats?.totalAdmins ?? 0} tint={colors.danger} />
              <StatTile label="Exams" value={stats?.totalExams ?? 0} />
              <StatTile label="Questions" value={stats?.totalQuestions ?? 0} tint={colors.warning} />
            </View>
            <View style={[styles.statRow, { marginTop: spacing.md }]}>
              <StatTile label="Attempts" value={stats?.totalAttempts ?? 0} />
              <StatTile
                label="Completed"
                value={stats?.completedAttempts ?? 0}
                tint={colors.success}
              />
            </View>
          </>
        )}

        {tab === 'users' && (
          <>
            <Field value={search} onChangeText={setSearch} placeholder="Search users…" />
            {visibleUsers.map((u) => {
              const id = u._id || u.id;
              const tint = roleTint[u.role] || roleTint.student;
              const isMe = id === myId;
              const isFree = u.accessType === 'free';
              return (
                <Card key={id}>
                  <View style={styles.rowTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.name}>
                        {u.name} {isMe ? '(you)' : ''}
                      </Text>
                      <Text style={styles.sub}>{u.email}</Text>
                    </View>
                    <View style={styles.badges}>
                      <Badge text={u.role.toUpperCase()} color={tint.fg} bg={tint.bg} />
                      <Badge
                        text={isFree ? 'FREE' : 'PAID'}
                        color={isFree ? colors.success : colors.warning}
                        bg={isFree ? colors.successLight : colors.warningLight}
                      />
                    </View>
                  </View>
                  {!isMe && (
                    <View style={styles.actions}>
                      <Button
                        title="Change role"
                        variant="ghost"
                        size="sm"
                        style={{ flex: 1, minWidth: 130 }}
                        onPress={() => changeRole(u)}
                      />
                      <Button
                        title={isFree ? 'Make paid' : 'Make free'}
                        variant={isFree ? 'ghost' : 'secondary'}
                        size="sm"
                        style={{ flex: 1, minWidth: 130 }}
                        onPress={() => toggleAccess(u)}
                      />
                      <Button
                        title="Delete"
                        variant="danger"
                        size="sm"
                        style={{ flex: 1, minWidth: 130 }}
                        onPress={() => deleteUser(u)}
                      />
                    </View>
                  )}
                </Card>
              );
            })}
          </>
        )}

        {tab === 'exams' &&
          exams.map((e) => {
            const creator = typeof e.creator === 'object' ? e.creator : null;
            return (
              <Card key={e._id}>
                <View style={styles.rowTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{e.title}</Text>
                    <Text style={styles.sub}>
                      by {creator?.name || 'Unknown'} · {e.questions?.length ?? 0} questions
                    </Text>
                  </View>
                  <Badge
                    text={e.settings?.isPublished ? 'LIVE' : 'DRAFT'}
                    color={e.settings?.isPublished ? colors.success : colors.warning}
                    bg={e.settings?.isPublished ? colors.successLight : colors.warningLight}
                  />
                </View>
                <Button
                  title="Delete exam"
                  variant="danger"
                  size="sm"
                  style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
                  onPress={() => deleteExam(e)}
                />
              </Card>
            );
          })}

        {tab === 'attempts' &&
          attempts.map((a) => {
            const student = typeof a.student === 'object' ? a.student : null;
            const exam = typeof a.exam === 'object' ? a.exam : null;
            return (
              <Card key={a._id}>
                <View style={styles.rowTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{student?.name || 'Student'}</Text>
                    <Text style={styles.sub}>{exam?.title || 'Exam'}</Text>
                  </View>
                  <Text style={styles.score}>{Math.round(a.percentage || 0)}%</Text>
                </View>
                <Button
                  title="Delete attempt"
                  variant="danger"
                  size="sm"
                  style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
                  onPress={() => deleteAttempt(a)}
                />
              </Card>
            );
          })}

        {tab === 'payments' && (
          <>
            {payments ? (
              <Card>
                <Text style={styles.name}>Revenue</Text>
                <View style={[styles.statRow, { marginTop: spacing.md }]}>
                  <StatTile
                    label="Total"
                    value={`₦${(payments.totals.totalRevenue || 0).toLocaleString()}`}
                    tint={colors.success}
                  />
                </View>
                <View style={[styles.statRow, { marginTop: spacing.md }]}>
                  <StatTile label="Entry fees" value={payments.totals.entryCount} />
                  <StatTile label="Registrations" value={payments.totals.registrationCount} />
                </View>
              </Card>
            ) : null}

            {payments && payments.payments.length === 0 ? (
              <Card>
                <Text style={styles.sub}>No payments recorded yet.</Text>
              </Card>
            ) : null}

            {(payments?.payments || []).map((p) => (
              <PaymentRow key={p._id || p.reference || Math.random()} payment={p} />
            ))}
          </>
        )}

        {tab === 'settings' && (
          <>
            <Card>
              <Text style={styles.name}>Student registration fee</Text>
              <Text style={styles.sub}>
                A one-time charge before a new student can sign in. Set it to free to let
                anyone register without paying.
              </Text>
              <View style={[styles.rowTop, { marginTop: spacing.md }]}>
                <Badge
                  text={
                    (platformConfig?.studentRegistrationFee ?? 0) > 0
                      ? `₦${(platformConfig?.studentRegistrationFee ?? 0).toLocaleString()}`
                      : 'FREE'
                  }
                  color={
                    (platformConfig?.studentRegistrationFee ?? 0) > 0
                      ? colors.warning
                      : colors.success
                  }
                  bg={
                    (platformConfig?.studentRegistrationFee ?? 0) > 0
                      ? colors.warningLight
                      : colors.successLight
                  }
                />
                <Button
                  title={
                    (platformConfig?.studentRegistrationFee ?? 0) > 0
                      ? 'Change fee'
                      : 'Set a fee'
                  }
                  variant="secondary"
                  size="sm"
                  loading={configBusy}
                  onPress={toggleRegistrationFee}
                />
              </View>
            </Card>

            <Card>
              <Text style={styles.name}>Individual free access</Text>
              <Text style={styles.sub}>
                Free access is granted per student from the Users tab (“Make free”). It
                waives the one-time registration fee for that student only — exam entry and
                answer review are still charged normally.
              </Text>
            </Card>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function PaymentRow({ payment }: { payment: Payment }) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const student = typeof payment.student === 'object' ? payment.student : null;
  const exam = typeof payment.exam === 'object' ? payment.exam : null;

  const statusColor =
    payment.status === 'paid'
      ? { color: colors.success, bg: colors.successLight }
      : payment.status === 'pending'
        ? { color: colors.warning, bg: colors.warningLight }
        : { color: colors.danger, bg: colors.dangerLight };

  return (
    <Card>
      <View style={styles.rowTop}>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{student?.name || 'Student'}</Text>
          <Text style={styles.sub}>
            {payment.purpose === 'registration'
              ? 'Registration fee'
              : exam?.title || 'Exam'}{' '}
            · ₦{(payment.amount || 0).toLocaleString()}
          </Text>
          {payment.createdAt ? (
            <Text style={styles.sub}>{new Date(payment.createdAt).toLocaleString()}</Text>
          ) : null}
        </View>
        <Badge text={payment.status.toUpperCase()} color={statusColor.color} bg={statusColor.bg} />
      </View>
    </Card>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  tabStrip: { maxHeight: 56, backgroundColor: colors.card },
  tabStripInner: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
    alignItems: 'center',
  },
  tab: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.bg,
  },
  tabActive: { backgroundColor: colors.primary },
  tabText: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
  tabTextActive: { color: colors.white },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
  statRow: { flexDirection: 'row', gap: spacing.md, flexWrap: 'wrap' },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  sub: { fontSize: 13, color: colors.textMuted, marginTop: 2 },
  score: { fontSize: 16, fontWeight: '800', color: colors.primary },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.md },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, justifyContent: 'flex-end' },
});
