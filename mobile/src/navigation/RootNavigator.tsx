import React, { useEffect, useMemo, useRef } from 'react';
import { Text } from 'react-native';
import {
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';

import { useAuth } from '../context/AuthContext';
import { useColors } from '../context/ThemeContext';
import type { Colors } from '../theme';
import { Loading } from '../components/ui';

import LoginScreen from '../screens/auth/LoginScreen';
import RegisterScreen from '../screens/auth/RegisterScreen';
import AboutScreen from '../screens/AboutScreen';
import BusinessesScreen from '../screens/BusinessesScreen';
import QuizScreen from '../screens/QuizScreen';
import LiveScreen from '../screens/LiveScreen';
import ForgotPasswordScreen from '../screens/auth/ForgotPasswordScreen';
import MarkAttemptScreen from '../screens/teacher/MarkAttemptScreen';
import MustChangePasswordScreen from '../screens/auth/MustChangePasswordScreen';
import CompleteProfileScreen from '../screens/auth/CompleteProfileScreen';

import StudentHomeScreen from '../screens/student/StudentHomeScreen';
import PastExamPapersScreen from '../screens/student/PastQuestionsScreen';
import ResultsScreen from '../screens/student/ResultsScreen';
import ProfileScreen from '../screens/ProfileScreen';

import TeacherDashboardScreen from '../screens/teacher/TeacherDashboardScreen';
import TeacherExamsScreen from '../screens/teacher/TeacherExamsScreen';
import TeacherPastQuestionsScreen from '../screens/teacher/TeacherPastQuestionsScreen';
import QuestionBankScreen from '../screens/teacher/QuestionBankScreen';
import ExamBuilderScreen from '../screens/teacher/ExamBuilderScreen';
import ExamStatsScreen from '../screens/teacher/ExamStatsScreen';
import QuestionEditorScreen from '../screens/teacher/QuestionEditorScreen';

import ExamTakingScreen from '../screens/exam/ExamTakingScreen';
import ExamResultScreen from '../screens/exam/ExamResultScreen';
import ExamReviewScreen from '../screens/exam/ExamReviewScreen';
import BulkImportScreen from '../screens/teacher/BulkImportScreen';
import AdminPanelScreen from '../screens/admin/AdminPanelScreen';

import { paymentsApi } from '../api/endpoints';
import { useDialog } from '../components/Dialog';
import {
  clearReturnedPaymentReference,
  getReturnedPaymentReference,
} from '../utils/registration-payments';

import type {
  AuthStackParamList,
  RootStackParamList,
  StudentTabParamList,
  TeacherTabParamList,
} from './types';

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

const RootStack = createNativeStackNavigator<RootStackParamList>();
const AuthStack = createNativeStackNavigator<AuthStackParamList>();
const StudentTabs = createBottomTabNavigator<StudentTabParamList>();
const TeacherTabs = createBottomTabNavigator<TeacherTabParamList>();

function icon(glyph: string) {
  return ({ color }: { color: string }) => (
    <Text style={{ fontSize: 20, color }}>{glyph}</Text>
  );
}

const makeTabOptions = (colors: Colors) => ({
  headerShown: false,
  tabBarActiveTintColor: colors.primary,
  tabBarInactiveTintColor: colors.textLight,
  tabBarStyle: { borderTopColor: colors.border, backgroundColor: colors.card },
  tabBarLabelStyle: { fontSize: 11, fontWeight: '600' as const },
});

function AuthFlow() {
  return (
    <AuthStack.Navigator screenOptions={{ headerShown: false }}>
      <AuthStack.Screen name="Login" component={LoginScreen} />
      <AuthStack.Screen name="Register" component={RegisterScreen} />
      <AuthStack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
      <AuthStack.Screen
        name="About"
        component={AboutScreen}
        options={{ headerShown: true, title: 'About' }}
      />
    </AuthStack.Navigator>
  );
}

function StudentFlow() {
  const colors = useColors();
  const tabOptions = useMemo(() => makeTabOptions(colors), [colors]);
  return (
    <StudentTabs.Navigator screenOptions={tabOptions}>
      <StudentTabs.Screen
        name="Home"
        component={StudentHomeScreen}
        options={{ tabBarIcon: icon('🏠') }}
      />
      <StudentTabs.Screen
        name="PastQuestions"
        component={PastExamPapersScreen}
        options={{ title: 'Past Qs', tabBarIcon: icon('📚'), tabBarLabel: 'Past Qs' }}
      />
      <StudentTabs.Screen
        name="Results"
        component={ResultsScreen}
        options={{ tabBarIcon: icon('📊') }}
      />
      <StudentTabs.Screen
        name="Profile"
        component={ProfileScreen}
        options={{ tabBarIcon: icon('👤') }}
      />
    </StudentTabs.Navigator>
  );
}

function TeacherFlow() {
  const colors = useColors();
  const tabOptions = useMemo(() => makeTabOptions(colors), [colors]);
  return (
    <TeacherTabs.Navigator screenOptions={tabOptions}>
      <TeacherTabs.Screen
        name="Dashboard"
        component={TeacherDashboardScreen}
        options={{ tabBarIcon: icon('📈') }}
      />
      <TeacherTabs.Screen
        name="Exams"
        component={TeacherExamsScreen}
        options={{ tabBarIcon: icon('📝') }}
      />
      <TeacherTabs.Screen
        name="Questions"
        component={QuestionBankScreen}
        options={{ tabBarIcon: icon('❓') }}
      />
      <TeacherTabs.Screen
        name="Profile"
        component={ProfileScreen}
        options={{ tabBarIcon: icon('👤') }}
      />
    </TeacherTabs.Navigator>
  );
}

/**
 * On web, Paystack redirects the browser back to the app after payment with
 * ?reference=… in the URL. Verify it once so the user sees confirmation.
 *
 * This is the SIGNED-IN safety net only — the entry/review/registration
 * screens each run their own, more specific recovery, because they know which
 * item was being bought and can unlock the UI. This handler exists for the
 * case where the redirect lands somewhere else entirely.
 *
 * Two details matter:
 *
 *   • It reads the reference through getReturnedPaymentReference(), which
 *     caches it for the page load. The screens mount at the same time and
 *     also need it; whichever component stripped the URL first used to leave
 *     the others with nothing.
 *
 *   • It runs once per reference. Re-notifying on every re-render (or after
 *     the screen already handled it) produced duplicate dialogs.
 */
function PaymentRedirectHandler() {
  const dialog = useDialog();
  const { user } = useAuth();
  const handledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user) return;

    const reference = getReturnedPaymentReference();
    if (!reference || handledRef.current === reference) return;
    handledRef.current = reference;

    clearReturnedPaymentReference();

    (async () => {
      try {
        const { paid } = await paymentsApi.verify(reference);
        if (paid) {
          await dialog.notify(
            'Payment successful 🎉',
            'Your payment was confirmed. You can now continue with the exam.'
          );
        }
        // Not-yet-confirmed is deliberately silent here: the screen that owns
        // the purchase re-checks on focus and shows the accurate state. A
        // global "not confirmed" toast fires spuriously while the more
        // specific recovery is still in flight.
      } catch {
        /* Non-fatal */
      }
    })();
  }, [dialog, user]);

  return null;
}

export default function RootNavigator() {
  const { user, loading, isTeacher } = useAuth();
  const colors = useColors();

  if (loading) return <Loading text="Starting up…" />;

  return (
    <NavigationContainer ref={navigationRef}>
      <PaymentRedirectHandler />
      <RootStack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: colors.card },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        {!user ? (
          <RootStack.Screen name="Auth" component={AuthFlow} options={{ headerShown: false }} />
        ) : user.profileComplete === false ? (
          <RootStack.Screen
            name="CompleteProfile"
            component={CompleteProfileScreen}
            options={{ headerShown: false, gestureEnabled: false }}
          />
        ) : user.mustChangePassword ? (
          <RootStack.Screen
            name="MustChangePassword"
            component={MustChangePasswordScreen}
            options={{ headerShown: false, gestureEnabled: false }}
          />
        ) : (
          <>
            {isTeacher ? (
              <RootStack.Screen
                name="TeacherTabs"
                component={TeacherFlow}
                options={{ headerShown: false }}
              />
            ) : (
              <RootStack.Screen
                name="StudentTabs"
                component={StudentFlow}
                options={{ headerShown: false }}
              />
            )}

            <RootStack.Screen
              name="ExamTaking"
              component={ExamTakingScreen}
              options={{ headerShown: false, gestureEnabled: false }}
            />
            <RootStack.Screen
              name="ExamResult"
              component={ExamResultScreen}
              options={{ headerShown: false, gestureEnabled: false }}
            />
            <RootStack.Screen
              name="ExamReview"
              component={ExamReviewScreen}
              options={{ title: 'Exam review' }}
            />
            <RootStack.Screen name="ExamBuilder" component={ExamBuilderScreen} />
            <RootStack.Screen name="ExamStats" component={ExamStatsScreen} />
            <RootStack.Screen
              name="About"
              component={AboutScreen}
              options={{ title: 'About' }}
            />
            <RootStack.Screen
              name="Businesses"
              component={BusinessesScreen}
              options={{ title: 'Student Businesses' }}
            />
            <RootStack.Screen name="Quiz" component={QuizScreen} options={{ title: 'Daily quiz' }} />
            <RootStack.Screen
              name="Live"
              component={LiveScreen}
              options={{ title: 'Live monitor' }}
            />
            <RootStack.Screen
              name="MarkAttempt"
              component={MarkAttemptScreen}
              options={{ title: 'Mark answers' }}
            />
            <RootStack.Screen name="QuestionEditor" component={QuestionEditorScreen} />
            <RootStack.Screen
              name="BulkImport"
              component={BulkImportScreen}
              options={{ title: 'Import questions' }}
            />
            <RootStack.Screen
              name="AdminPanel"
              component={AdminPanelScreen}
              options={{ title: 'Admin panel' }}
            />
            <RootStack.Screen
              name="TeacherPastQuestions"
              component={TeacherPastQuestionsScreen}
              options={{ title: 'My Past Questions' }}
            />
          </>
        )}
      </RootStack.Navigator>
    </NavigationContainer>
  );
}
