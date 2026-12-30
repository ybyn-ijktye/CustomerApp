import { useEffect, useEffectEvent, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';

import { useDeleteAccount } from '@/api/customer';
import { errorMessage } from '@/api/errors';
import { AppText } from '@/components/ui/app-text';
import { PrimaryButton } from '@/components/ui/primary-button';
import { TextField } from '@/components/ui/text-field';
import { radii, space } from '@/constants/tokens';
import { useNow } from '@/hooks/use-now';
import { otpErrorMessage, phoneOtpAvailable, sendOtp, toE164, type OtpChallenge } from '@/lib/phone-auth';
import { makeStyles } from '@/theme/theme-provider';

const BODY =
  'Your profile, addresses and sign-in are deleted for good. Past orders are kept for our records without your address. This cannot be undone.';

/** How long after a code is sent before another can be asked for (as on the sign-in screen). */
const RESEND_AFTER_MS = 60_000;

/** 27 → "0:27". */
const formatWait = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

const fromFirebase = (e: unknown) =>
  typeof e === 'object' && e !== null && 'code' in e && String((e as { code: unknown }).code).startsWith('auth/');

/**
 * Customers have no password, so deleting the account asks for a fresh text-message code to the account's
 * own number; the server checks the sign-in is that customer's and only minutes old. `onDeleted` runs once
 * the server has deleted the account (sign the device out there).
 */
export function DeleteAccountDialog({
  visible,
  phoneNumber,
  onClose,
  onDeleted,
}: {
  visible: boolean;
  /** The signed-in customer's number, as the server stores it. */
  phoneNumber: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const styles = useStyles();
  const deleteAccount = useDeleteAccount();
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  /** Firebase's token once the OTP is accepted. A code works only once, so a retry after a server error reuses it. */
  const [idToken, setIdToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const now = useNow(1000);
  const resendIn = Math.max(0, Math.ceil((sentAt + RESEND_AFTER_MS - now) / 1000));
  const e164 = toE164(phoneNumber);

  // Android read the OTP SMS: fill the code in. Deleting still waits for the button, as it can't be undone.
  const fillReadCode = useEffectEvent((read: string) => {
    if (busy) return;
    setCode(read);
    setIdToken(null);
  });
  useEffect(() => challenge?.onCodeRead?.((read) => fillReadCode(read)), [challenge]);

  function close() {
    if (busy) return;
    setChallenge(null);
    setIdToken(null);
    setCode('');
    setError(null);
    onClose();
  }

  async function requestCode() {
    setError(null);
    setBusy(true);
    try {
      setChallenge(await sendOtp(e164));
      setIdToken(null);
      setCode('');
      setSentAt(Date.now());
    } catch (e) {
      setError(otpErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function verifyAndDelete() {
    if (!challenge) return;
    setError(null);
    setBusy(true);
    try {
      let token = idToken;
      if (!token) {
        token = await challenge.confirm(code);
        setIdToken(token);
      }
      await deleteAccount.mutateAsync({ idToken: token });
      onDeleted();
    } catch (e) {
      // The server rejects with an ApiError, Firebase with an Error that has an `auth/...` code.
      setError(fromFirebase(e) ? otpErrorMessage(e) : errorMessage(e, 'Could not delete your account. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <ScrollView contentContainerStyle={styles.center} keyboardShouldPersistTaps="handled">
          <View style={styles.sheet} accessibilityViewIsModal>
            <AppText variant="cardTitle" accessibilityRole="header">
              Delete your account?
            </AppText>
            <AppText variant="body" color="textMuted">
              {BODY}
            </AppText>

            {!phoneOtpAvailable ? (
              <AppText variant="caption" color="textMuted">
                This version of the app can&apos;t confirm your sign-in. Contact Local Mart support to delete your account.
              </AppText>
            ) : challenge ? (
              <>
                <TextField
                  label="One-time password (OTP)"
                  value={code}
                  onChangeText={(text) => {
                    setCode(text.replace(/\D/g, '').slice(0, 6));
                    setIdToken(null);
                  }}
                  keyboardType="number-pad"
                  autoComplete="sms-otp"
                  textContentType="oneTimeCode"
                  maxLength={6}
                  editable={!busy}
                />
                <AppText variant="caption" color="textMuted">
                  {code.length === 6 ? `Sent to ${e164}.` : `Enter the 6-digit OTP sent to ${e164} (${code.length}/6).`}
                </AppText>
                <PrimaryButton
                  label={idToken ? 'Try again' : 'Verify and delete account'}
                  onPress={verifyAndDelete}
                  loading={busy}
                  disabled={code.length !== 6}
                />
                <PrimaryButton
                  variant="outline"
                  label={resendIn > 0 ? `Resend OTP in ${formatWait(resendIn)}` : 'Resend OTP'}
                  onPress={requestCode}
                  disabled={busy || resendIn > 0}
                />
              </>
            ) : (
              <>
                <AppText variant="caption" color="textMuted">
                  To confirm it&apos;s you, we&apos;ll send a one-time password (OTP) to {e164} by SMS.
                </AppText>
                <PrimaryButton label="Send OTP" onPress={requestCode} loading={busy} />
              </>
            )}

            {error ? (
              <AppText variant="caption" color="badge" accessibilityRole="alert">
                {error}
              </AppText>
            ) : null}
            <PrimaryButton variant="outline" label="Cancel" onPress={close} disabled={busy} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = makeStyles((palette) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: palette.scrim },
    center: { flexGrow: 1, justifyContent: 'center', padding: space.gutter },
    sheet: {
      gap: space.md,
      width: '100%',
      maxWidth: 420,
      alignSelf: 'center',
      padding: space.lg,
      borderRadius: radii.card,
      backgroundColor: palette.surface,
    },
  })
);
