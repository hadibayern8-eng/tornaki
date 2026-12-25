import { Text } from 'react-native';
import { CATALOGS, isolateLtr, t } from '@tornaki/i18n';
import type { Challenge } from '../sign-in-flow';
import { Banner, Button, TextField } from '../ui';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';

const CODE_LENGTH = 6;

interface CodeStepProps extends Pick<SignInFrameProps, 'locale' | 'onSwitchLanguage' | 'error' | 'notice'> {
  challenge: Challenge;
  code: string;
  busy: boolean;
  onCode: (code: string) => void;
  onVerify: () => void;
  onChangeNumber: () => void;
}

/** CUS-01-009: the six-digit WhatsApp code. */
export function CodeStep({
  challenge,
  code,
  busy,
  onCode,
  onVerify,
  onChangeNumber,
  ...frame
}: CodeStepProps) {
  const { locale, error } = frame;
  const [before = '', after = ''] = CATALOGS[locale]['signIn.code.label'].split('{phone}');
  return (
    <SignInFrame
      {...frame}
      title={t(locale, 'signIn.code.title')}
      lead={
        <>
          {before}
          <Text style={{ writingDirection: 'ltr' }}>{isolateLtr(challenge.maskedPhone)}</Text>
          {after} {t(locale, 'signIn.code.neverShare')}
        </>
      }
      back={{ onPress: onChangeNumber, disabled: busy }}
      actions={
        <>
          <Button
            label={t(locale, 'signIn.code.submit')}
            disabled={code.length !== CODE_LENGTH}
            busy={busy}
            busyLabel={t(locale, 'signIn.loading')}
            onPress={onVerify}
          />
          <Button
            variant="secondary"
            label={t(locale, 'signIn.code.changeNumber')}
            disabled={busy}
            onPress={onChangeNumber}
          />
        </>
      }
    >
      {challenge.delivery === 'uncertain' && (
        <Banner tone="info" message={t(locale, 'signIn.code.uncertain.app')} />
      )}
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
    </SignInFrame>
  );
}
