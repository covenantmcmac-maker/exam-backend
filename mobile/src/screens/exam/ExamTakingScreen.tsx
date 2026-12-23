import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ScreenCapture from 'expo-screen-capture';
import {
  allowScreenCaptureAsync,
  enableAppSwitcherProtectionAsync,
  preventScreenCaptureAsync,
} from 'expo-screen-capture';
import { Button, Card, ErrorNote, Loading } from '../../components/ui';
import { useDialog } from '../../components/Dialog';
import { attemptsApi, configApi, examsApi } from '../../api/endpoints';
import { ApiError, getToken } from '../../api/client';
import { API_BASE_URL } from '../../config';
import {
  confirmPayment,
  formatFee,
  initiatePayment,
  openCheckout,
  recoverPaymentState,
} from '../../utils/payments';
import {
  clearReturnedPaymentReference,
  getReturnedPaymentReference,
} from '../../utils/registration-payments';
import { radius, spacing } from '../../theme';
import { useColors } from '../../context/ThemeContext';
import type { Colors } from '../../theme';
import type { AppConfig, Exam, Question, SubmitResult } from '../../api/types';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/types';

type Props = NativeStackScreenProps<RootStackParamList, 'ExamTaking'>;

interface Slot {
  question: Question;
  points: number;
}

const TEXT_TYPES = ['short-answer', 'essay', 'fill-blank'];
const MAX_SECURITY_WARNINGS = 3;

function fmt(totalSeconds: number) {
  const s = Math.max(0, totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

/** Browsers reject keepalive requests over 64 KB, which would lose the flag too. */
function keepAliveAnswers<T>(answers: T[]): T[] | undefined {
  return JSON.stringify(answers).length < 30000 ? answers : undefined;
}

export default function ExamTakingScreen({ route, navigation }: Props) {
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { examId } = route.params;
  const dialog = useDialog();

  const [exam, setExam] = useState<Exam | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, { option?: number; text?: string }>>({});
  const [remaining, setRemaining] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [securityWarnings, setSecurityWarnings] = useState(0);
  // Set when the exam carries an entry fee that has not been paid yet.
  const [paywall, setPaywall] = useState<{ amount: number } | null>(null);
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [pendingRef, setPendingRef] = useState<string | null>(null);
  // The Paystack URL for the current pending payment. Keeping it lets us offer
  // a "Reopen Paystack" button when a popup blocker swallowed the original
  // window instead of leaving the student stuck on the pending screen.
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [appConfig, setAppConfig] = useState<AppConfig | null>(null);

  const submittedRef = useRef(false);
  const leavingRef = useRef(false);
  const attemptIdRef = useRef<string | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const tokenRef = useRef<string | null>(null);
  const securityWarningsRef = useRef(0);
  const lastSecurityFlagAtRef = useRef(0);
  const securityFlaggingRef = useRef(false);
  const answersRef = useRef<Record<string, { option?: number; text?: string }>>({});
  const collectAnswers = useCallback(
    () =>
      Object.entries(answersRef.current).map(([questionId, a]) => ({
        questionId,
        selectedOption: a.option,
        textAnswer: a.text,
      })),
    []
  );

  /* ------------------------------------------------------------- bootstrap */
  // Lets bootstrap re-enter itself after recovering a payment, without making
  // the callback depend on its own identity.
  const bootstrapRef = useRef<(() => Promise<void>) | null>(null);

  const bootstrap = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setPaywall(null);
    setPayError(null);
    setPendingRef(null);
    setCheckoutUrl(null);
    try {
      tokenRef.current = await getToken();
      const examData = await examsApi.take(examId);
      const startRes = await attemptsApi.start(examId);
      setAppConfig(await configApi.get());

      const attempt = startRes.attempt;
      attemptIdRef.current = attempt._id;
      setAttemptId(attempt._id);
      setExam(examData);

      const initialWarnings = attempt.securityViolations?.count || 0;
      securityWarningsRef.current = initialWarnings;
      setSecurityWarnings(initialWarnings);

      const nextSlots: Slot[] = (examData.questions || [])
        .filter((q) => q.question && typeof q.question === 'object')
        .map((q) => ({ question: q.question as Question, points: q.points || 1 }));
      setSlots(nextSlots);

      // Restore any answers already saved on a resumed attempt.
      const restored: Record<string, { option?: number; text?: string }> = {};
      (attempt.answers || []).forEach((a) => {
        const qid = typeof a.question === 'string' ? a.question : String(a.question);
        if (a.selectedOption !== undefined && a.selectedOption !== null) {
          restored[qid] = { ...restored[qid], option: a.selectedOption };
        }
        if (a.textAnswer) {
          restored[qid] = { ...restored[qid], text: a.textAnswer };
        }
      });
      answersRef.current = restored;
      setAnswers(restored);

      // Timer continues from when the attempt actually started.
      const durationSec = (examData.settings?.duration || 60) * 60;
      const startedAt = new Date(attempt.startedAt).getTime();
      const elapsed = Number.isNaN(startedAt)
        ? 0
        : Math.floor((Date.now() - startedAt) / 1000);
      const left = Math.max(0, durationSec - Math.max(0, elapsed));
      deadlineRef.current = Date.now() + left * 1000;
      setRemaining(left);
    } catch (e) {
      if (e instanceof ApiError && e.status === 402) {
        // Paid paper — but the student may in fact have paid already and just
        // lost the confirmation (refresh, or a redirect back from Paystack
        // that dropped ?reference). Before showing the paywall, try to
        // recover the real state; if it comes back paid we reload straight
        // into the exam instead of asking for money a second time.
        const data = e.data as {
          amount?: unknown;
          pendingReference?: unknown;
          pendingAuthorizationUrl?: unknown;
        };

        const returned = getReturnedPaymentReference();
        if (returned) clearReturnedPaymentReference();

        const settled = await confirmPayment({ purpose: 'entry', examId }, returned);
        if (settled) {
          void bootstrapRef.current?.();
          return;
        }

        const amount = Number(data?.amount);
        setPaywall({ amount: Number.isFinite(amount) ? amount : 0 });
        // Resume the interrupted checkout rather than opening a second one.
        const pendingReference =
          typeof data?.pendingReference === 'string' ? data.pendingReference : null;
        if (pendingReference) {
          setPendingRef(pendingReference);
          setCheckoutUrl(
            typeof data?.pendingAuthorizationUrl === 'string'
              ? data.pendingAuthorizationUrl
              : null
          );
        }
      } else {
        setLoadError(e instanceof Error ? e.message : 'Could not load exam.');
      }
    } finally {
      setLoading(false);
    }
  }, [examId]);


  bootstrapRef.current = bootstrap;

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  /* ------------------------------------------------------- pay to unlock */
  const payToUnlock = async () => {
    if (!paywall) return;
    setPayBusy(true);
    setPayError(null);
    try {
      const outcome = await initiatePayment(examId, 'entry');
      if (outcome.paid) {
        await dialog.notify('Payment successful 🎉', 'Entry unlocked — starting the exam.');
        void bootstrap();
        return;
      }
      setPendingRef(outcome.reference);
      setCheckoutUrl(outcome.authorizationUrl);
      await openCheckout(outcome.authorizationUrl);
    } catch (e) {
      setPayError(e instanceof Error ? e.message : 'Payment could not be started.');
      setPendingRef(null);
      setCheckoutUrl(null);
    } finally {
      setPayBusy(false);
    }
  };

  /** "I've paid — confirm": reference first, then the reference-free lookup. */
  const confirmEntryPayment = useCallback(async () => {
    setPayBusy(true);
    try {
      const paid = await confirmPayment({ purpose: 'entry', examId }, pendingRef);
      if (paid) {
        setPendingRef(null);
        setCheckoutUrl(null);
        await dialog.notify('Payment successful 🎉', 'Entry unlocked.');
        void bootstrap();
        return;
      }
      await dialog.notify(
        'Not confirmed yet',
        "We couldn't find the payment yet. Check the Paystack page, then try again."
      );
    } finally {
      setPayBusy(false);
    }
  }, [bootstrap, dialog, examId, pendingRef]);

  // While a checkout is open, re-check on every focus/foreground. Coming back
  // from Paystack (tab switch, app resume, or the redirect itself) settles the
  // paywall without the student having to press anything.
  useEffect(() => {
    if (!paywall) return;

    let cancelled = false;
    const recheck = async () => {
      const recovered = await recoverPaymentState({ purpose: 'entry', examId });
      if (cancelled) return;
      if (recovered.paid) {
        setPendingRef(null);
        setCheckoutUrl(null);
        void bootstrap();
        return;
      }
      // Adopt a pending checkout started on another device/tab so "Reopen
      // Paystack" keeps working instead of starting a second charge.
      if (recovered.pendingReference) {
        setPendingRef((prev) => prev ?? recovered.pendingReference);
        setCheckoutUrl((prev) => prev ?? recovered.pendingCheckoutUrl);
      }
    };

    void recheck();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void recheck();
    });
    const unsubscribeFocus = navigation.addListener('focus', () => {
      void recheck();
    });

    return () => {
      cancelled = true;
      sub.remove();
      unsubscribeFocus();
    };
  }, [bootstrap, examId, navigation, paywall]);

  /* ----------------------------------------------------------------- submit */
  const openResult = useCallback(
    (res: SubmitResult) => {
      navigation.replace('ExamResult', {
        showResults: res.showResults,
        score: res.score,
        totalPoints: res.totalPoints,
        percentage: res.percentage,
        passed: res.passed,
        timeSpent: res.timeSpent,
        allowReview: res.allowReview,
        pendingReview: res.pendingReview,
        attemptId: res.attemptId || attemptIdRef.current || undefined,
        examTitle: exam?.title,
      });
    },
    [exam?.title, navigation]
  );

  const doSubmit = useCallback(
    async (auto: boolean) => {
      const id = attemptIdRef.current;
      if (!id || submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);

      try {
        const res = await attemptsApi.submit(id, collectAnswers());
        openResult(res);
      } catch (e) {
        submittedRef.current = false;
        setSubmitting(false);
        void dialog.notify(
          auto ? 'Auto-submit failed' : 'Submit failed',
          e instanceof Error ? e.message : 'Please try again.'
        );
      }
    },
    [dialog, openResult]
  );

  /* ------------------------------------------------ stopped by the teacher */
  useEffect(() => {
    if (!attemptId) return;
    const check = setInterval(async () => {
      if (submittedRef.current) return;
      try {
        const state = await attemptsApi.status(attemptId);
        if (!state.stopped || submittedRef.current) return;
        submittedRef.current = true;
        setSubmitting(true);
        // Already submitted by the server; this fetches the result.
        const res = await attemptsApi.submit(attemptId);
        await dialog.notify(
          'Exam stopped',
          `Your exam was ended and your saved answers were submitted.${
            state.reason ? ` Reason: ${state.reason}` : ''
          }`
        );
        openResult(res);
      } catch {
        // Offline for now; the next check tries again.
        submittedRef.current = false;
        setSubmitting(false);
      }
    }, 15000);
    return () => clearInterval(check);
  }, [attemptId, dialog, openResult]);

  const sendSecurityFlagKeepAlive = useCallback((reason: string) => {
    const id = attemptIdRef.current;
    const token = tokenRef.current;
    if (!id || !token || typeof fetch === 'undefined') return;

    try {
      void fetch(`${API_BASE_URL}/api/attempts/${id}/security-flag`, {
        method: 'POST',
        keepalive: true,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason, answers: keepAliveAnswers(collectAnswers()) }),
      });
    } catch {
      /* best-effort during page unload */
    }
  }, []);

  const recordSecurityViolation = useCallback(
    async (reason: string, silent = false) => {
      const id = attemptIdRef.current;
      if (!id || submittedRef.current || securityFlaggingRef.current) return;

      const now = Date.now();
      if (now - lastSecurityFlagAtRef.current < 1500) return;
      lastSecurityFlagAtRef.current = now;
      securityFlaggingRef.current = true;

      try {
        const res = await attemptsApi.flagSecurity(id, reason, collectAnswers());
        securityWarningsRef.current = res.warningCount;
        setSecurityWarnings(res.warningCount);

        if (res.autoSubmitted && res.result) {
          submittedRef.current = true;
          setSubmitting(false);
          if (!silent) {
            await dialog.notify(
              'Exam submitted',
              'You reached the safe exam mode warning limit, so your exam was submitted automatically.'
            );
          }
          openResult(res.result);
          return;
        }

        if (!silent) {
          await dialog.notify(
            `Safe exam mode warning ${res.warningCount}/${MAX_SECURITY_WARNINGS}`,
            res.warningsRemaining > 0
              ? `Do not leave the exam page, switch tabs, or minimize the app. After ${MAX_SECURITY_WARNINGS} warnings, the exam submits automatically.`
              : 'Warning limit reached. Your exam is being submitted.'
          );
        }
      } catch {
        // If the warning could not be recorded online, still enforce the
        // local rule so students cannot bypass safe mode by going offline.
        const next = securityWarningsRef.current + 1;
        securityWarningsRef.current = next;
        setSecurityWarnings(next);
        if (next >= MAX_SECURITY_WARNINGS) {
          if (!silent) {
            await dialog.notify(
              'Warning limit reached',
              'Your exam is being submitted automatically.'
            );
          }
          await doSubmit(true);
        } else if (!silent) {
          await dialog.notify(
            `Safe exam mode warning ${next}/${MAX_SECURITY_WARNINGS}`,
            `Do not leave the exam page, switch tabs, or minimize the app. After ${MAX_SECURITY_WARNINGS} warnings, the exam submits automatically.`
          );
        }
      } finally {
        securityFlaggingRef.current = false;
      }
    },
    [dialog, doSubmit, openResult]
  );

  /* ---------------------------------------------------------- answer saving */
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // Saves the server has not confirmed yet, retried until they get through.
  const unsavedRef = useRef(new Map<string, { selectedOption?: number; textAnswer?: string }>());

  const persistAnswer = useCallback(
    (questionId: string, payload: { selectedOption?: number; textAnswer?: string }) => {
      const id = attemptIdRef.current;
      if (!id) return;
      unsavedRef.current.set(questionId, payload);
      attemptsApi
        .saveAnswer(id, { questionId, ...payload })
        .then(() => {
          // A newer change may have replaced this one while it was in flight.
          if (unsavedRef.current.get(questionId) === payload) {
            unsavedRef.current.delete(questionId);
          }
        })
        .catch(() => {
          /* Stays in unsavedRef; retried below and sent again with submit. */
        });
    },
    []
  );

  useEffect(() => {
    const retry = setInterval(() => {
      if (submittedRef.current) return;
      unsavedRef.current.forEach((payload, questionId) => persistAnswer(questionId, payload));
    }, 10000);
    return () => clearInterval(retry);
  }, [persistAnswer]);

  /* ------------------------------------------------------------ safe mode */
  const safeMode = !!exam?.settings?.safeMode;

  const reportViolation = useCallback(async (
    type: 'copy' | 'paste' | 'screenshot' | 'app-background' | 'print-screen'
  ) => {
    const id = attemptIdRef.current;
    if (!id || submittedRef.current) return;
    try {
      const report = await attemptsApi.reportViolation(id, type, collectAnswers());
      if (report.submitted && report.result) {
        submittedRef.current = true;
        setSubmitting(true);
        openResult(report.result);
        return;
      }
      await dialog.notify(
        'Safe-mode warning',
        `${report.message} Your exam will be submitted automatically after the third violation.`
      );
    } catch {
      // Do not interrupt a student if a transient network error prevents reporting.
    }
  }, [dialog, openResult]);

  useEffect(() => {
    if (!exam?.settings?.safeMode || !attemptId) return;
    const captureKey = 'safe-exam';
    // Native builds prevent capture. The listener also records any screenshot the OS reports.
    if (Platform.OS !== 'web') {
      void ScreenCapture.preventScreenCaptureAsync(captureKey).catch(() => undefined);
      const screenshotSub = ScreenCapture.addScreenshotListener(() => { void reportViolation('screenshot'); });
      // iOS can emit both `inactive` and `background` for one minimise action.
      // Count that transition once, then re-arm when the exam becomes active again.
      let backgroundViolationRecorded = false;
      const appStateSub = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          backgroundViolationRecorded = false;
        } else if (!backgroundViolationRecorded) {
          backgroundViolationRecorded = true;
          void reportViolation('app-background');
        }
      });
      return () => {
        screenshotSub.remove();
        appStateSub.remove();
        void ScreenCapture.allowScreenCaptureAsync(captureKey).catch(() => undefined);
      };
    }

    // Browsers cannot reliably observe OS screenshots. Block copying and known capture keys,
    // and flag tab/app changes; native apps additionally use OS capture protection above.
    const blockClipboard = (event: Event) => {
      event.preventDefault();
      void reportViolation(event.type === 'paste' ? 'paste' : 'copy');
    };
    const blockKey = (event: KeyboardEvent) => {
      const shortcut = (event.ctrlKey || event.metaKey) && ['c', 'x', 'v', 'p'].includes(event.key.toLowerCase());
      if (shortcut || event.key === 'PrintScreen') {
        event.preventDefault();
        void reportViolation(event.key === 'PrintScreen' ? 'print-screen' : event.key.toLowerCase() === 'v' ? 'paste' : 'copy');
      }
    };
    const hidden = () => { if (document.hidden) void reportViolation('app-background'); };
    document.addEventListener('copy', blockClipboard as EventListener);
    document.addEventListener('cut', blockClipboard as EventListener);
    document.addEventListener('paste', blockClipboard as EventListener);
    document.addEventListener('keydown', blockKey);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('copy', blockClipboard as EventListener);
      document.removeEventListener('cut', blockClipboard as EventListener);
      document.removeEventListener('paste', blockClipboard as EventListener);
      document.removeEventListener('keydown', blockKey);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [attemptId, exam?.settings?.safeMode, reportViolation]);

  /* ------------------------------------------------------------------ timer */
  useEffect(() => {
    if (remaining === null || submittedRef.current) return;

    const tick = setInterval(() => {
      const deadline = deadlineRef.current;
      if (!deadline) return;
      const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) {
        clearInterval(tick);
        if (!submittedRef.current) {
          void dialog.notify("Time's up", 'Your exam is being submitted automatically.');
          void doSubmit(true);
        }
      }
    }, 1000);

    return () => clearInterval(tick);
    // Only needs to start once the initial remaining value is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining === null, doSubmit]);

  /* ------------------------------------------------------------ safe mode */
  // Without safe mode: still ask before leaving, but never record a strike.
  useEffect(() => {
    if (!attemptId || safeMode) return;

    const confirmExit = () => {
      if (submittedRef.current || leavingRef.current) return false;
      void (async () => {
        const leave = await dialog.confirm(
          'Leave the exam?',
          'Your answers are saved, but the timer keeps running.',
          { confirmLabel: 'Leave', cancelLabel: 'Stay', destructive: true }
        );
        if (leave) {
          leavingRef.current = true; // lets the navigation through
          // Last chance to send anything the server has not confirmed.
          unsavedRef.current.forEach((payload, questionId) => persistAnswer(questionId, payload));
          navigation.goBack();
        }
      })();
      return true;
    };
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (submittedRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };

    const sub = BackHandler.addEventListener('hardwareBackPress', confirmExit);
    const unsub = navigation.addListener('beforeRemove', (e) => {
      if (submittedRef.current || leavingRef.current || e.data.action.type === 'REPLACE') return;
      e.preventDefault();
      confirmExit();
    });
    if (typeof window !== 'undefined') window.addEventListener?.('beforeunload', warnBeforeUnload);

    return () => {
      sub.remove();
      unsub();
      if (typeof window !== 'undefined') window.removeEventListener?.('beforeunload', warnBeforeUnload);
    };
  }, [attemptId, dialog, navigation, persistAnswer, safeMode]);

  useEffect(() => {
    if (!attemptId || !safeMode) return;

    const flagExitAttempt = () => {
      if (submittedRef.current) return false;
      void recordSecurityViolation('Tried to leave the exam page');
      return true;
    };

    const sub = BackHandler.addEventListener('hardwareBackPress', flagExitAttempt);
    const unsub = navigation.addListener('beforeRemove', (e) => {
      if (submittedRef.current || e.data.action.type === 'REPLACE') return;
      e.preventDefault();
      flagExitAttempt();
    });

    return () => {
      sub.remove();
      unsub();
    };
  }, [attemptId, navigation, recordSecurityViolation, safeMode]);

  useEffect(() => {
    if (!attemptId || !safeMode) return;

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'inactive' || state === 'background') {
        void recordSecurityViolation('App was minimized or sent to the background');
      }
    });

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        void recordSecurityViolation('Browser tab was hidden');
      }
    };

    const onWindowBlur = () => {
      void recordSecurityViolation('Browser window lost focus');
    };

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (submittedRef.current) return;

      const now = Date.now();
      if (now - lastSecurityFlagAtRef.current >= 1500) {
        lastSecurityFlagAtRef.current = now;
        const next = securityWarningsRef.current + 1;
        securityWarningsRef.current = next;
        setSecurityWarnings(next);
        sendSecurityFlagKeepAlive('Page reload or close attempted');
        if (next >= MAX_SECURITY_WARNINGS) {
          setTimeout(() => void doSubmit(true), 0);
        }
      }

      event.preventDefault();
      event.returnValue = '';
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', onWindowBlur);
      window.addEventListener('beforeunload', onBeforeUnload);
    }

    return () => {
      appStateSub.remove();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', onWindowBlur);
        window.removeEventListener('beforeunload', onBeforeUnload);
      }
    };
  }, [attemptId, doSubmit, recordSecurityViolation, safeMode, sendSecurityFlagKeepAlive]);

  // Prevent native screenshots/recording while the exam screen is open and
  // block browser copy/paste, contextual menus, and common capture shortcuts.
  useEffect(() => {
    if (!safeMode) return;
    if (Platform.OS !== 'web') {
      void preventScreenCaptureAsync('safe-exam').catch(() => undefined);
      void enableAppSwitcherProtectionAsync(1).catch(() => undefined);
      return () => { void allowScreenCaptureAsync('safe-exam').catch(() => undefined); };
    }

    const restricted = (event: Event) => {
      event.preventDefault();
      void recordSecurityViolation('Copying, pasting, or selecting exam content is not allowed');
    };
    const keydown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (event.key === 'PrintScreen' || ((event.ctrlKey || event.metaKey) && ['c', 'x', 'v', 'p', 's', 'u'].includes(key))) {
        event.preventDefault();
        void recordSecurityViolation('A restricted keyboard shortcut was used');
      }
    };
    document.addEventListener('copy', restricted);
    document.addEventListener('cut', restricted);
    document.addEventListener('paste', restricted);
    document.addEventListener('contextmenu', restricted);
    document.addEventListener('dragstart', restricted);
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('copy', restricted);
      document.removeEventListener('cut', restricted);
      document.removeEventListener('paste', restricted);
      document.removeEventListener('contextmenu', restricted);
      document.removeEventListener('dragstart', restricted);
      document.removeEventListener('keydown', keydown);
    };
  }, [recordSecurityViolation, safeMode]);

  const updateAnswer = (questionId: string, patch: { option?: number; text?: string }) => {
    const next = {
      ...answersRef.current,
      [questionId]: { ...answersRef.current[questionId], ...patch },
    };
    answersRef.current = next;
    setAnswers(next);
  };

  const chooseOption = (questionId: string, optionIndex: number) => {
    updateAnswer(questionId, { option: optionIndex });
    persistAnswer(questionId, { selectedOption: optionIndex });
  };

  const writeText = (questionId: string, text: string) => {
    updateAnswer(questionId, { text });
    clearTimeout(saveTimers.current[questionId]);
    saveTimers.current[questionId] = setTimeout(() => {
      persistAnswer(questionId, { textAnswer: text });
    }, 700);
  };

  useEffect(
    () => () => {
      Object.values(saveTimers.current).forEach(clearTimeout);
    },
    []
  );

  /* ------------------------------------------------------------------- view */
  const answeredCount = useMemo(
    () =>
      slots.filter((s) => {
        const a = answers[s.question._id];
        return a && (a.option !== undefined || (a.text && a.text.trim() !== ''));
      }).length,
    [slots, answers]
  );

  if (loading) return <Loading text="Preparing your exam…" />;

  // Paid paper, entry fee not paid — the exam stays locked.
  if (paywall) {
    const symbol = appConfig?.currencySymbol || '₦';
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <Text style={styles.errorIcon}>🔒</Text>
          <Text style={styles.errorTitle}>This exam requires payment</Text>
          <Text style={styles.paywallText}>
            Pay {formatFee(paywall.amount, symbol)} to unlock and take this paper. The Start
            button stays locked until your entry fee is paid.
          </Text>

          {!!payError && <ErrorNote message={payError} />}

          {pendingRef ? (
            <>
              <Text style={styles.paywallText}>
                Payment pending… if the Paystack page did not open automatically, use the button
                below to reopen it. After paying, return here and confirm.
              </Text>
              <Button
                title="Reopen Paystack"
                variant="ghost"
                style={{ marginTop: spacing.md, alignSelf: 'stretch' }}
                onPress={() => {
                  if (checkoutUrl) void openCheckout(checkoutUrl).catch(() => {});
                }}
              />
              <Button
                title="I've paid — confirm"
                loading={payBusy}
                style={{ marginTop: spacing.sm, alignSelf: 'stretch' }}
                onPress={() => void confirmEntryPayment()}
              />
            </>
          ) : (
            <Button
              title={`Pay ${formatFee(paywall.amount, symbol)} & unlock`}
              style={{ marginTop: spacing.md, alignSelf: 'stretch' }}
              loading={payBusy}
              onPress={() => void payToUnlock()}
            />
          )}

          <Button
            title="Go back"
            variant="ghost"
            style={{ marginTop: spacing.md }}
            onPress={() => navigation.goBack()}
          />
        </View>
      </SafeAreaView>
    );
  }

  if (loadError || slots.length === 0) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <Text style={styles.errorIcon}>⚠️</Text>
          <Text style={styles.errorTitle}>
            {loadError || 'This exam has no questions yet.'}
          </Text>
          <Button
            title="Go back"
            variant="secondary"
            style={{ marginTop: spacing.lg }}
            onPress={() => navigation.goBack()}
          />
        </View>
      </SafeAreaView>
    );
  }

  const slot = slots[index];
  const q = slot.question;
  const current = answers[q._id] || {};
  const isText = TEXT_TYPES.includes(q.questionType);
  const isLast = index === slots.length - 1;
  const lowTime = remaining !== null && remaining <= 60;

  const confirmSubmit = async () => {
    const unanswered = slots.length - answeredCount;
    const ok = await dialog.confirm(
      'Submit exam?',
      unanswered > 0
        ? `You have ${unanswered} unanswered question${unanswered === 1 ? '' : 's'}. Submit anyway?`
        : 'All questions answered. Submit your exam?',
      { confirmLabel: 'Submit', cancelLabel: 'Keep working', destructive: true }
    );
    if (ok) await doSubmit(false);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* Header: timer + progress */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.examTitle} numberOfLines={1}>
            {exam?.title}
          </Text>
          <Text style={styles.progressText}>
            Question {index + 1} of {slots.length} · {answeredCount} answered
          </Text>
        </View>
        <View style={[styles.timer, lowTime && styles.timerLow]}>
          <Text style={[styles.timerText, lowTime && styles.timerTextLow]}>
            {remaining === null ? '--:--' : fmt(remaining)}
          </Text>
        </View>
      </View>

      <View style={styles.progressBar}>
        <View
          style={[styles.progressFill, { width: `${((index + 1) / slots.length) * 100}%` }]}
        />
      </View>

      {exam?.settings?.safeMode && (
        <View style={[styles.safeModeBanner, securityWarnings > 0 && styles.safeModeBannerWarn]}>
          <Text style={[styles.safeModeText, securityWarnings > 0 && styles.safeModeTextWarn]}>
            🔒 Safe exam mode · Copying, screenshots, or leaving the exam are recorded · Warnings {securityWarnings}/{MAX_SECURITY_WARNINGS}
          </Text>
        </View>
      )}

      {/* Question navigator */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.navStrip}
        contentContainerStyle={styles.navStripInner}
      >
        {slots.map((s, i) => {
          const a = answers[s.question._id];
          const done = a && (a.option !== undefined || (a.text && a.text.trim() !== ''));
          const active = i === index;
          return (
            <Pressable
              key={s.question._id}
              onPress={() => setIndex(i)}
              style={[styles.navDot, done && styles.navDotDone, active && styles.navDotActive]}
            >
              <Text
                style={[
                  styles.navDotText,
                  done && styles.navDotTextDone,
                  active && styles.navDotTextActive,
                ]}
              >
                {i + 1}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Question body */}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.pointsRow}>
          <Text style={styles.points}>
            {slot.points} {slot.points === 1 ? 'mark' : 'marks'}
          </Text>
          <Text style={styles.qType}>{q.questionType.replace('-', ' ')}</Text>
        </View>

        <Text style={styles.questionText}>{q.questionText}</Text>

        {isText ? (
          <TextInput
            value={current.text || ''}
            onChangeText={(t) => writeText(q._id, t)}
            placeholder="Type your answer…"
            placeholderTextColor={colors.textLight}
            multiline={q.questionType === 'essay'}
            style={[styles.textAnswer, q.questionType === 'essay' && styles.essayAnswer]}
            textAlignVertical={q.questionType === 'essay' ? 'top' : 'center'}
          />
        ) : (
          (q.options || []).map((opt, i) => {
            const selected = current.option === i;
            return (
              <Pressable
                key={opt._id || `${q._id}-${i}`}
                onPress={() => chooseOption(q._id, i)}
                style={[styles.option, selected && styles.optionSelected]}
              >
                <View style={[styles.optionLetter, selected && styles.optionLetterSelected]}>
                  <Text
                    style={[
                      styles.optionLetterText,
                      selected && styles.optionLetterTextSelected,
                    ]}
                  >
                    {String.fromCharCode(65 + i)}
                  </Text>
                </View>
                <Text style={[styles.optionText, selected && styles.optionTextSelected]}>
                  {opt.text}
                </Text>
              </Pressable>
            );
          })
        )}
      </ScrollView>

      {/* Footer controls */}
      <View style={styles.footer}>
        <Button
          title="Previous"
          variant="ghost"
          style={{ flex: 1 }}
          disabled={index === 0}
          onPress={() => setIndex((i) => Math.max(0, i - 1))}
        />
        {isLast ? (
          <Button
            title="Submit"
            variant="danger"
            style={{ flex: 1 }}
            loading={submitting}
            onPress={confirmSubmit}
          />
        ) : (
          <Button
            title="Next"
            style={{ flex: 1 }}
            onPress={() => setIndex((i) => Math.min(slots.length - 1, i + 1))}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  errorIcon: { fontSize: 44 },
  errorTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
    marginTop: spacing.md,
  },
  paywallText: {
    fontSize: 14,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 21,
    marginTop: spacing.md,
  },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.card,
  },
  examTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  progressText: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  timer: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.primaryLight,
    minWidth: 74,
    alignItems: 'center',
  },
  timerLow: { backgroundColor: colors.dangerLight },
  timerText: { fontSize: 16, fontWeight: '800', color: colors.primary, fontVariant: ['tabular-nums'] },
  timerTextLow: { color: colors.danger },

  progressBar: { height: 3, backgroundColor: colors.border },
  progressFill: { height: 3, backgroundColor: colors.primary },
  safeModeBanner: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.successLight,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  safeModeBannerWarn: { backgroundColor: colors.warningLight },
  safeModeText: { fontSize: 12, fontWeight: '700', color: colors.success, textAlign: 'center' },
  safeModeTextWarn: { color: colors.warning },

  navStrip: { maxHeight: 56, backgroundColor: colors.card },
  navStripInner: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
    alignItems: 'center',
  },
  navDot: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  navDotDone: { backgroundColor: colors.successLight, borderColor: colors.success },
  navDotActive: { borderColor: colors.primary, borderWidth: 2 },
  navDotText: { fontSize: 13, fontWeight: '700', color: colors.textMuted },
  navDotTextDone: { color: colors.success },
  navDotTextActive: { color: colors.primary },

  body: { padding: spacing.lg, paddingBottom: spacing.xxl },
  pointsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  points: { fontSize: 12, fontWeight: '700', color: colors.primary },
  qType: { fontSize: 12, color: colors.textLight, textTransform: 'capitalize' },
  questionText: {
    fontSize: 19,
    fontWeight: '600',
    color: colors.text,
    lineHeight: 27,
    marginTop: spacing.sm,
    marginBottom: spacing.xl,
  },

  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.card,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  optionLetter: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionLetterSelected: { backgroundColor: colors.primary },
  optionLetterText: { fontSize: 14, fontWeight: '800', color: colors.textMuted },
  optionLetterTextSelected: { color: colors.white },
  optionText: { flex: 1, fontSize: 16, color: colors.text, lineHeight: 22 },
  optionTextSelected: { color: colors.primaryDark, fontWeight: '600' },

  textAnswer: {
    backgroundColor: colors.card,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.lg,
    fontSize: 16,
    color: colors.text,
  },
  essayAnswer: { minHeight: 180 },

  footer: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});
