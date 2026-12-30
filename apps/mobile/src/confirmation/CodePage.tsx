import { StyleSheet, View } from 'react-native';
import { CustomerScreen } from '../AppScreen';
import type { Ui } from '../customer-page';
import { failureText } from '../failure-text';
import { CODE_PAGES, CodeSentence, waitingText } from '../sign-in/code-text';
import { CODE_LENGTH, CodeField } from '../sign-in/CodeField';
import { useWaitLeft } from '../sign-in/use-wait';
import { AppText, Banner, Button, ScreenMessage } from '../ui';
import { touchTarget } from '../ui/theme';
import type { Confirmation, ConfirmationState, OpenCode } from './confirmation-flow';

interface CodePageProps {
  ui: Ui;
  code: OpenCode;
  progress: Pick<ConfirmationState, 'busy' | 'error'>;
  confirmation: Pick<Confirmation, 'setDigits' | 'checkCode' | 'resend'>;
  /** What has not happened yet, so that nobody takes the code for the act itself. */
  note: string;
  onBack: () => void;
  onCancel: () => void;
}

/**
 * *Verify it's you* with the WhatsApp code, in the six boxes of revision 02. A code that cannot be used any more is not
 * asked for: sending another is then the main action, as on the sign-in page (owner decision 70, D7).
 */
export function CodePage({ ui, code, progress, confirmation, note, onBack, onCancel }: CodePageProps) {
  const { locale } = ui;
  const { busy, error } = progress;
  const { standing, challenge } = code;
  const left = useWaitLeft(code.wait);
  const open = standing === 'open';
  const waiting = left > 0 ? waitingText(locale, left) : undefined;
  const resend = (
    <Button
      variant={open ? 'link' : 'primary'}
      label={ui.text('signIn.code.resend')}
      disabled={left > 0 || busy === 'check'}
      disabledReason={waiting}
      busy={busy === 'resend'}
      busyLabel={ui.text('signIn.loading')}
      onPress={() => void confirmation.resend(locale)}
    />
  );
  const countdown = waiting && <AppText variant="supporting">{waiting}</AppText>;
  return (
    <CustomerScreen
      locale={locale}
      title={ui.text(open ? 'deletion.verify.title' : CODE_PAGES[standing].title)}
      back={{ onPress: onBack }}
      actions={
        <>
          {open ? (
            <Button
              label={ui.text('deletion.verify.submit')}
              disabled={code.digits.length !== CODE_LENGTH || busy === 'resend'}
              busy={busy === 'check'}
              busyLabel={ui.text('signIn.loading')}
              onPress={() => void confirmation.checkCode()}
            />
          ) : (
            <>
              {countdown}
              {resend}
            </>
          )}
          <Button variant="secondary" label={ui.text('common.cancel')} onPress={onCancel} />
        </>
      }
    >
      <AppText tone="muted">
        <CodeSentence locale={locale} standing={standing} phone={challenge.maskedPhone} /> {note}
      </AppText>
      {open && challenge.delivery === 'uncertain' && (
        <ScreenMessage>
          <Banner tone="info" message={ui.text('signIn.code.uncertain')} />
        </ScreenMessage>
      )}
      {error && (
        <ScreenMessage about={error}>
          <Banner tone="error" message={failureText(locale, error)} />
        </ScreenMessage>
      )}
      {open && (
        <>
          {/* A new field for each code sent: it takes the keyboard again. */}
          <CodeField
            key={challenge.challengeId}
            value={code.digits}
            invalid={error?.code === 'invalid_code'}
            disabled={busy !== null}
            onChange={confirmation.setDigits}
          />
          <View style={styles.resend}>{countdown ?? resend}</View>
          <AppText variant="supporting" tone="muted">
            {ui.text('signIn.code.neverShare')}
          </AppText>
        </>
      )}
    </CustomerScreen>
  );
}

const styles = StyleSheet.create({
  // The wait and the button that follows it take the same room, so nothing moves when the wait is over.
  resend: { minHeight: touchTarget, justifyContent: 'center' },
});
