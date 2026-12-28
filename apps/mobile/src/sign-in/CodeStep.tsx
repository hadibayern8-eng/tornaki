import { StyleSheet, Text, View } from 'react-native';
import { CATALOGS, isolateLtr, t, type MessageKey } from '@tornaki/i18n';
import { AppText, Button, TextField } from '../ui';
import { touchTarget } from '../ui/theme';
import type { Challenge, CodeStanding } from './challenge';
import { waitText, type Wait } from './resend-wait';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';
import { useWaitLeft } from './use-wait';

const CODE_LENGTH = 6;

/** The page of a code in each state: its title, and its sentence with the masked number in it. */
const PAGES: Record<CodeStanding, { title: MessageKey; body: MessageKey }> = {
  open: { title: 'signIn.code.title', body: 'signIn.code.label' },
  expired: { title: 'signIn.code.expired.title', body: 'signIn.code.ended.body' },
  locked: { title: 'signIn.code.locked.title', body: 'signIn.code.ended.body' },
  unconfirmed: { title: 'signIn.code.unconfirmed.title', body: 'signIn.code.unconfirmed.body' },
  notSent: { title: 'signIn.code.notSent.title', body: 'signIn.code.notSent.body' },
};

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
 * CUS-01-009: the six-digit WhatsApp code. A code that cannot be used any more is not asked for: sending
 * another is then the main action (owner decision 70, D7).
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
  const waiting = left > 0 && t(locale, 'signIn.code.resendAfter', { time: isolateLtr(waitText(left)) });
  const countdown = waiting && (
    <View style={styles.resend}>
      <AppText variant="supporting" tone="muted" center>
        {waiting}
      </AppText>
    </View>
  );
  const resend = (
    <Button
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
          <Text style={{ writingDirection: 'ltr' }}>{isolateLtr(challenge.maskedPhone)}</Text>
          {after}
          {open && ` ${t(locale, 'signIn.code.neverShare')}`}
        </>
      }
      information={
        open && challenge.delivery === 'uncertain' ? t(locale, 'signIn.code.uncertain') : undefined
      }
      back={{ onPress: onChangeNumber, disabled: busy }}
      actions={
        open ? (
          <>
            <Button
              label={t(locale, 'signIn.code.submit')}
              disabled={code.length !== CODE_LENGTH || resending}
              busy={busy && !resending}
              busyLabel={t(locale, 'signIn.loading')}
              onPress={onVerify}
            />
            {changeNumber}
            {countdown || <View style={styles.resend}>{resend}</View>}
          </>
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
        <TextField
          label={t(locale, 'signIn.code.field')}
          invalid={error?.code === 'invalid_code'}
          value={code}
          disabled={busy}
          onChangeText={onCode}
          leftToRight
          spaced
          keyboardType="number-pad"
          autoComplete="sms-otp"
          textContentType="oneTimeCode"
          maxLength={CODE_LENGTH}
        />
      )}
    </SignInFrame>
  );
}

const styles = StyleSheet.create({
  // The wait and the button that follows it take the same room, so nothing moves when the wait is over.
  // A row, because a link stands at the start of a column.
  resend: { minHeight: touchTarget, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
});
