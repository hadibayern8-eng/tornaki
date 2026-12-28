import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { isolateLtr, t, type Locale } from '@tornaki/i18n';
import { Button, ListRow } from '../ui';
import { space } from '../ui/theme';
import { COUNTRIES, countryOf, type PhoneCountry } from './countries';
import { Flag } from './Flag';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';

interface CountryStepProps extends Pick<SignInFrameProps, 'locale' | 'onSwitchLanguage'> {
  country: PhoneCountry;
  onUse: (country: PhoneCountry) => void;
  onBack: () => void;
}

/** "Lebanon (+961)", or the name alone where there is no prefix. */
function named(locale: Locale, id: PhoneCountry): string {
  const { prefix } = countryOf(id);
  const name = t(locale, `signIn.country.${id}`);
  return prefix ? `${name} (${isolateLtr(prefix)})` : name;
}

/** CUS-01-008: whose prefix the number gets. Nothing changes before the button is pressed. */
export function CountryStep({ country, onUse, onBack, ...frame }: CountryStepProps) {
  const { locale } = frame;
  const [marked, setMarked] = useState(country);
  return (
    <SignInFrame
      {...frame}
      title={t(locale, 'signIn.country.title')}
      lead={t(locale, 'signIn.country.body')}
      back={{ onPress: onBack, disabled: false }}
      actions={
        <Button
          round
          label={t(locale, 'signIn.country.use', { country: named(locale, marked) })}
          onPress={() => onUse(marked)}
        />
      }
    >
      <View style={styles.rows}>
        {COUNTRIES.map(({ id, prefix }) => (
          <ListRow
            key={id}
            picture={<Flag country={id} />}
            title={t(locale, `signIn.country.${id}`)}
            supporting={prefix ? isolateLtr(prefix) : t(locale, 'signIn.country.other.body')}
            selected={id === marked}
            onPress={() => setMarked(id)}
          />
        ))}
      </View>
    </SignInFrame>
  );
}

const styles = StyleSheet.create({ rows: { gap: space[2] } });
