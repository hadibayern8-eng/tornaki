import { isolateLtr, t } from '@tornaki/i18n';
import { Button, TextField } from '../ui';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';

/** The same example as the website's sign-in. */
const EXAMPLE_PHONE = '+961 3 123 456';

interface PhoneStepProps extends Pick<SignInFrameProps, 'locale' | 'onSwitchLanguage' | 'error' | 'notice'> {
  phone: string;
  busy: boolean;
  onPhone: (phone: string) => void;
  onSend: () => void;
  onBack: () => void;
}

/** CUS-01-007: the mobile number that receives the WhatsApp code. */
export function PhoneStep({ phone, busy, onPhone, onSend, onBack, ...frame }: PhoneStepProps) {
  const { locale, error } = frame;
  const empty = phone.trim().length === 0;
  const hint = t(locale, 'signIn.phone.hint', { example: isolateLtr(EXAMPLE_PHONE) });
  return (
    <SignInFrame
      {...frame}
      title={t(locale, 'signIn.phone.label')}
      lead={t(locale, 'signIn.phone.body')}
      back={{ onPress: onBack, disabled: busy }}
      actions={
        <Button
          label={t(locale, 'signIn.phone.submit')}
          disabled={empty}
          disabledReason={hint}
          busy={busy}
          busyLabel={t(locale, 'signIn.loading')}
          onPress={onSend}
        />
      }
    >
      <TextField
        label={t(locale, 'signIn.phone.label')}
        hint={hint}
        invalid={error?.code === 'invalid_phone'}
        value={phone}
        disabled={busy}
        onChangeText={onPhone}
        leftToRight
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
      />
    </SignInFrame>
  );
}
