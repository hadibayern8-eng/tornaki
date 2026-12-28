import { StyleSheet, Text, View } from 'react-native';
import { CATALOGS, countForm, isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { AppText, Button } from '../ui';
import { touchTarget } from '../ui/theme';
import type { Challenge, CodeStanding } from './challenge';
import { CODE_LENGTH, CodeField } from './CodeField';
import { RESEND_WAIT_MS, waitText, type Wait } from './resend-wait';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';
import { useWaitLeft } from './use-wait';

/** The page of a code in each state: its title, and its sentence with the masked number in it. */
const PAGES: Record<CodeStanding, { title: MessageKey; body: MessageKey }> = {
  open: { title: 'verify.title', body: 'verify.body' },
  expired: { title: 'signIn.code.expired.title', body: 'signIn.code.ended.body' },
  locked: { title: 'signIn.code.locked.title', body: 'signIn.code.ended.body' },
  unconfirmed: { title: 'signIn.code.unconfirmed.title', body: 'signIn.code.unconfirmed.body' },
  notSent: { title: 'signIn.code.notSent.title', body: 'signIn.code.notSent.body' },
};

/** Seconds for the usual wait, a clock for the longer ones of the hourly and daily limits. */
function waitingText(locale: Locale, ms: number): string {
  if (ms > RESEND_WAIT_MS) return t(locale, 'signIn.code.resendAfter', { time: isolateLtr(waitText(ms)) });
  const seconds = Math.ceil(ms / 1000);
  return t(locale, `verify.resendIn.${countForm(locale, seconds)}`, { seconds });
}

interface CodeStepProps extends Pick<SignInFrameProps, 'locale' | 'onSwitchLanguage' | 'error' | 'notice'> {
  challenge: Challenge;
  standing: CodeStanding;
  wait: Wait | null;
  code: string;
  busy: boolean;
  /** Another code is being asked for. */
  resending: boolean;
  onCode: (code: string) => void;
  onVerify: () => void;
  onResend: () => void;
  onChangeNumber: () => void;
}

/**
 * CUS-01-009, drawn as in revision 02: the six-digit WhatsApp code. A code that cannot be used any more is not
 * asked for: sending another is then the main action (owner decision 70, D7).
 */
export function CodeStep({
  challenge,
  standing,
  wait,
  code,
  busy,
  resending,
  onCode,
  onVerify,
  onResend,
  onChangeNumber,
  ...frame
}: CodeStepProps) {
  const { locale, error } = frame;
  const left = useWaitLeft(wait);
  const open = standing === 'open';
  const page = PAGES[standing];
  const [before = '', after = ''] = CATALOGS[locale][page.body].split('{phone}');
  const waiting = left > 0 && waitingText(locale, left);
  const countdown = waiting && (
    <View style={styles.resend}>
      <AppText variant="supporting" center>
        {waiting}
      </AppText>
    </View>
  );
  const resend = (
    <Button
      round={!open}
      variant={open ? 'link' : 'primary'}
      label={t(locale, 'signIn.code.resend')}
      disabled={left > 0 || (busy && !resending)}
      disabledReason={waiting || undefined}
      busy={resending}
      busyLabel={t(locale, 'signIn.loading')}
      onPress={onResend}
    />
  );
  const changeNumber = (
    <Button
      round
      variant="secondary"
      label={t(locale, 'signIn.code.changeNumber')}
      disabled={busy}
      onPress={onChangeNumber}
    />
  );
  return (
    <SignInFrame
      {...frame}
      title={t(locale, page.title)}
      lead={
        <>
          {before}
          <Text style={styles.phone}>{isolateLtr(challenge.maskedPhone)}</Text>
          {after}
        </>
      }
      information={
        open && challenge.delivery === 'uncertain' ? t(locale, 'signIn.code.uncertain') : undefined
      }
      back={{ onPress: onChangeNumber, disabled: busy }}
      actions={
        open ? (
          <Button
            round
            label={t(locale, 'verify.submit')}
            disabled={code.length !== CODE_LENGTH || resending}
            busy={busy && !resending}
            busyLabel={t(locale, 'signIn.loading')}
            onPress={onVerify}
          />
        ) : (
          <>
            {resend}
            {changeNumber}
            {countdown}
          </>
        )
      }
    >
      {open && (
        <>
          {/* A new field for each code sent: it takes the keyboard again. */}
          <CodeField
            key={challenge.challengeId}
            value={code}
            invalid={error?.code === 'invalid_code'}
            disabled={busy}
            onChange={onCode}
          />
          {countdown || <View style={styles.resend}>{resend}</View>}
          <AppText variant="supporting" tone="muted" center>
            {t(locale, 'signIn.code.neverShare')}
          </AppText>
        </>
      )}
    </SignInFrame>
  );
}

const styles = StyleSheet.create({
  phone: { writingDirection: 'ltr', fontWeight: '700' },
  // The wait and the button that follows it take the same room, so nothing moves when the wait is over.
  // A row, because a link stands at the start of a column.
  resend: { minHeight: touchTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
});
