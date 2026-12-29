import { t } from '@tornaki/i18n';
import { Banner, Button } from '../ui';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';

interface RetryStepProps extends Pick<
  SignInFrameProps,
  'locale' | 'onSwitchLanguage' | 'title' | 'error' | 'notice'
> {
  /** Why sign-in, or sign-out, cannot continue. */
  message: string;
  /** What the button does, where "Try again" would not say it. */
  action?: string;
  busy?: boolean;
  onRetry: () => void;
}

/** Something must succeed before anything else is offered; the only way on is to try again. */
export function RetryStep({ message, action, busy, onRetry, ...frame }: RetryStepProps) {
  const { locale } = frame;
  return (
    <SignInFrame
      {...frame}
      actions={
        <Button
          round
          label={action ?? t(locale, 'signIn.retry')}
          busy={busy}
          busyLabel={t(locale, 'signIn.loading')}
          onPress={onRetry}
        />
      }
    >
      <Banner tone="error" message={message} />
    </SignInFrame>
  );
}
