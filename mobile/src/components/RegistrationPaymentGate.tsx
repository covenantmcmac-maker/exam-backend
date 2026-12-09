import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Button, Card } from './ui';
import { useDialog } from './Dialog';
import {
  confirmPayment,
  formatFee,
  initiateRegistrationPayment,
  openCheckout,
} from '../utils/payments';
import {
  clearPendingRegistrationPayment,
  getReturnedPaymentReference,
  loadPendingRegistrationPayment,
  savePendingRegistrationPayment,
} from '../utils/registration-payments';
import { radius, spacing } from '../theme';
import { useColors } from '../context/ThemeContext';
import type { Colors } from '../theme';

/**
 * The one-time student registration fee, shown after /register or /login
 * answered 402 paymentRequired.
 *
 * Extracted into its own component so the register and login screens only need
 * a few lines each, and so the Paystack round-trip (leave the page, come back
 * with ?reference=…) is handled in exactly one place.
 *
 * Flow:
 *   1. "Pay" opens Paystack (or settles instantly in dev mode).
 *   2. The student returns to the app; this component verifies the reference,
 *      then falls back to a reference-free status lookup.
 *   3. Once settled it calls onPaid, which signs the student in for real.
 */
export default function RegistrationPaymentGate({
  email,
  password,
  mode,
  paymentToken,
  amount,
  onPaid,
}: {
  email: string;
  password: string;
  mode: 'login' | 'register';
  paymentToken: string;
  amount: number;
  /** Called once the fee is confirmed — the parent signs the user in. */
  onPaid: () => void | Promise<void>;
}) {
  const colors = useColors();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  const dialog = useDialog();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const settledRef = useRef(false);

  const finish = useCallback(async () => {
    if (settledRef.current) return;
    settledRef.current = true;
    await clearPendingRegistrationPayment();
    await onPaid();
  }, [onPaid]);

  // Recover state left by an interrupted checkout (page refresh, or a return
  // from Paystack that lost its ?reference).
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const returned = getReturnedPaymentReference();

      const saved = await loadPendingRegistrationPayment();
      if (!cancelled && saved) {
        setReference((prev) => prev ?? saved.reference ?? null);
        setCheckoutUrl((prev) => prev ?? saved.checkoutUrl ?? null);
        setAmountHint(saved.amount);
      }

      const paid = await confirmPayment(
        { purpose: 'registration', paymentToken },
        returned || saved?.reference || null
      );
      if (cancelled) return;

      if (paid) {
        await finish();
      } else if (returned) {
        setError('Payment was not confirmed yet. You can reopen Paystack or confirm again.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [paymentToken, finish]);

  const [displayAmount, setAmountHint] = useState(amount);
  useEffect(() => {
    if (amount > 0) setAmountHint(amount);
  }, [amount]);

  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await initiateRegistrationPayment(paymentToken);
      if (outcome.paid) {
        await finish();
        return;
      }

      await savePendingRegistrationPayment({
        mode,
        email,
        password,
        paymentToken,
        amount: displayAmount,
        reference: outcome.reference,
        checkoutUrl: outcome.authorizationUrl,
      });
      setReference(outcome.reference);
      setCheckoutUrl(outcome.authorizationUrl);
      await openCheckout(outcome.authorizationUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Payment could not be started.');
    } finally {
      setBusy(false);
    }
  };

  const resume = async () => {
    if (!checkoutUrl) return;
    try {
      await openCheckout(checkoutUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reopen Paystack.');
    }
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const paid = await confirmPayment(
        { purpose: 'registration', paymentToken },
        reference || getReturnedPaymentReference()
      );
      if (!paid) {
        await dialog.notify(
          'Not confirmed yet',
          "We couldn't confirm the payment yet. Check Paystack, then try again."
        );
        return;
      }
      await finish();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm the payment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={styles.card}>
      <Text style={styles.title}>One-time registration fee</Text>
      <Text style={styles.body}>
        Your account is created. Pay {formatFee(displayAmount)} once to unlock your account,
        then you will be signed in automatically.
      </Text>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {busy ? (
        <View style={styles.busyRow}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.busyText}>Talking to Paystack…</Text>
        </View>
      ) : (
        <>
          <Button title={`Pay ${formatFee(displayAmount)}`} onPress={pay} />
          {reference ? (
            <View style={styles.secondaryRow}>
              {checkoutUrl ? (
                <Button title="Reopen Paystack" variant="secondary" onPress={resume} />
              ) : null}
              <Button title="I have paid" variant="secondary" onPress={confirm} />
            </View>
          ) : null}
        </>
      )}
    </Card>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: { padding: spacing.xl, borderRadius: radius.md },
    title: { fontSize: 18, fontWeight: '800', color: colors.text },
    body: { fontSize: 14, color: colors.textMuted, marginTop: spacing.sm, marginBottom: spacing.lg },
    error: { color: colors.danger, fontSize: 13, fontWeight: '600', marginBottom: spacing.md },
    busyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    busyText: { color: colors.textMuted, fontSize: 13 },
    secondaryRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  });
