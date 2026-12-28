import { useState } from 'react';
import { isolateLtr, t } from '@tornaki/i18n';
import { Button, SelectField, TextField } from '../ui';
import { countryOf, recipient, type PhoneCountry } from './countries';
import { CountryStep } from './CountryStep';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';

interface PhoneStepProps extends Pick<SignInFrameProps, 'locale' | 'onSwitchLanguage' | 'error' | 'notice'> {
  phone: string;
  country: PhoneCountry;
  busy: boolean;
  onPhone: (phone: string) => void;
  onCountry: (country: PhoneCountry) => void;
  onSend: () => void;
  onBack: () => void;
}

/** CUS-01-007: the mobile number that receives the WhatsApp code, and its country (CUS-01-008). */
export function PhoneStep({
  phone,
  country,
  busy,
  onPhone,
  onCountry,
  onSend,
  onBack,
  ...frame
}: PhoneStepProps) {
  const [choosing, setChoosing] = useState(false);
  const { locale, onSwitchLanguage, error } = frame;
  if (choosing) {
    return (
      <CountryStep
        locale={locale}
        onSwitchLanguage={onSwitchLanguage}
        country={country}
        onUse={(chosen) => {
          onCountry(chosen);
          setChoosing(false);
        }}
        onBack={() => setChoosing(false)}
      />
    );
  }
  const empty = phone.trim().length === 0;
  const { prefix, example } = countryOf(country);
  const name = t(locale, `signIn.country.${country}`);
  // The whole number as the server will read it, so that nobody has to guess who gets the code.
  const to = recipient(phone, country);
  const hint = to
    ? t(locale, 'signIn.phone.sendsTo', { phone: isolateLtr(to) })
    : t(locale, prefix ? 'signIn.phone.hint.country' : 'signIn.phone.hint', { example: isolateLtr(example) });
  const refused = error?.code === 'invalid_phone';
  return (
    <SignInFrame
      {...frame}
      errorText={refused && prefix ? t(locale, 'signIn.phone.invalid.country', { country: name }) : undefined}
      title={t(locale, 'signIn.phone.label')}
      lead={t(locale, 'signIn.phone.body')}
      back={{ onPress: onBack, disabled: busy }}
      actions={
        <>
          <Button
            label={t(locale, 'signIn.phone.submit')}
            disabled={empty}
            disabledReason={hint}
            busy={busy}
            busyLabel={t(locale, 'signIn.loading')}
            onPress={onSend}
          />
          <Button
            variant="secondary"
            label={t(locale, 'signIn.country.change')}
            disabled={busy}
            onPress={() => setChoosing(true)}
          />
        </>
      }
    >
      <SelectField
        label={prefix ? `${t(locale, 'signIn.country.field')} · ${name}` : t(locale, 'signIn.country.field')}
        value={prefix ?? name}
        leftToRight={prefix !== null}
        disabled={busy}
        onPress={() => setChoosing(true)}
      />
      <TextField
        label={t(locale, 'signIn.phone.label')}
        hint={hint}
        invalid={refused}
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
