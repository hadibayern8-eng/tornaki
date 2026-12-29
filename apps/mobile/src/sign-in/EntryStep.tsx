import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { isolateLtr, t } from '@tornaki/i18n';
import type { AuthConfig, Method } from '../sign-in-flow';
import { AppText, Button, useBack } from '../ui';
import { color, size, space } from '../ui/theme';
import { DEFAULT_COUNTRY, recipient, shownBefore, type CountryOrigin, type PhoneCountry } from './countries';
import { countryName } from './country-search';
import { CountryStep } from './CountryStep';
import { PhoneField } from './PhoneField';
import { ProviderButtons } from './ProviderButtons';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';

interface EntryStepProps extends Pick<SignInFrameProps, 'locale' | 'onSwitchLanguage' | 'error' | 'notice'> {
  config: AuthConfig;
  phone: string;
  country: PhoneCountry;
  countryFrom: CountryOrigin;
  busy: boolean;
  onPhone: (phone: string) => void;
  onCountry: (country: PhoneCountry) => void;
  onSend: () => void;
  onProvider: (method: Method) => void;
  /** Forgets what was entered. */
  onClear: () => void;
  /** Changes the language at once, on the page of the countries. */
  onOtherLanguage: () => void;
}

/**
 * The one page for returning and new customers (revision 02, owner decision 71): the mobile number that gets
 * the WhatsApp code, and the providers. Which of the two a customer is, the server finds out (OD-04).
 */
export function EntryStep({
  config,
  phone,
  country,
  countryFrom,
  busy,
  onPhone,
  onCountry,
  onSend,
  onProvider,
  onClear,
  onOtherLanguage,
  ...frame
}: EntryStepProps) {
  const [choosing, setChoosing] = useState(false);
  const [asked, setAsked] = useState<Method | 'phone' | null>(null);
  const { locale, error } = frame;
  const entered = phone !== '' || country !== DEFAULT_COUNTRY;
  // The phone's Back forgets what was entered first, as it did while the number had a page of its own (owner
  // decision 64B). With nothing entered this is a first screen, and Back is the platform's.
  useBack(!choosing && (entered || busy) ? { onPress: onClear, disabled: busy } : undefined);
  const shown = shownBefore(phone, country, countryFrom);
  if (choosing) {
    return (
      <CountryStep
        locale={locale}
        onSwitchLanguage={onOtherLanguage}
        country={shown.country}
        onChoose={(chosen) => {
          onCountry(chosen);
          setChoosing(false);
        }}
        onBack={() => setChoosing(false)}
      />
    );
  }
  // Real providers are not connected yet; only the local fakes answer (docs/decisions/0005).
  const connected = config.authMode === 'fake';
  // The whole number as the server will read it, so that nobody has to guess who gets the code.
  const to = recipient(phone, country);
  const info = to
    ? t(locale, 'signIn.phone.sendsTo', { phone: isolateLtr(to) })
    : t(locale, 'signIn.phone.body');
  const refused = error?.code === 'invalid_phone';
  return (
    <SignInFrame
      {...frame}
      errorText={
        refused && shown.prefix
          ? t(locale, 'signIn.phone.invalid.country', { country: countryName(locale, country) })
          : undefined
      }
      title={t(locale, 'entry.title')}
    >
      {config.apiPhoneSignIn && (
        <>
          <View style={styles.number}>
            <PhoneField
              value={phone}
              country={country}
              shown={shown}
              hint={info}
              invalid={refused}
              disabled={busy}
              onChange={onPhone}
              onCountry={() => setChoosing(true)}
            />
            <Button
              round
              label={t(locale, 'entry.continue')}
              disabled={phone.trim() === '' || (busy && asked !== 'phone')}
              disabledReason={info}
              busy={busy && asked === 'phone'}
              busyLabel={t(locale, 'signIn.loading')}
              onPress={() => {
                setAsked('phone');
                onSend();
              }}
            />
          </View>
          <AppText variant="supporting" center>
            {info}
          </AppText>
          <View style={styles.or}>
            <View style={styles.line} />
            <AppText variant="supporting">{t(locale, 'signIn.or')}</AppText>
            <View style={styles.line} />
          </View>
        </>
      )}
      <ProviderButtons
        connected={connected}
        busy={busy}
        asking={busy && asked !== 'phone' ? asked : null}
        onProvider={(method) => {
          setAsked(method);
          onProvider(method);
        }}
      />
      {(!connected || !config.apiPhoneSignIn) && (
        <AppText variant="supporting" tone="muted" center>
          {t(locale, 'signIn.providerPending')}
        </AppText>
      )}
    </SignInFrame>
  );
}

const styles = StyleSheet.create({
  number: { gap: space[5] },
  or: { flexDirection: 'row', alignItems: 'center', gap: size.entry.margin, padding: size.entry.margin },
  line: { flex: 1, height: size.border, backgroundColor: color['border.decorative'] },
});
