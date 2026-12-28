import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { callingCode } from '@tornaki/domain/phone-countries';
import { isolateLtr, t, type Locale } from '@tornaki/i18n';
import { AppText, Button, ListRow, LocaleArea, Screen, TextField } from '../ui';
import { size, space } from '../ui/theme';
import { DEFAULT_COUNTRY, type PhoneCountry } from './countries';
import { countryName, searchCountries } from './country-search';
import { EntryHeader } from './EntryHeader';
import { Flag } from './Flag';

interface CountryStepProps {
  locale: Locale;
  onSwitchLanguage: () => void;
  /** The country in the number field; null while the number there does not settle one. */
  country: PhoneCountry | null;
  onChoose: (country: PhoneCountry) => void;
  onBack: () => void;
}

/**
 * CUS-01-008: whose prefix the number gets, from every country of the phone metadata (owner decision 71A, D1). A tap
 * chooses and returns; Back returns without a change. The search stays in place above the list.
 */
export function CountryStep({ locale, onSwitchLanguage, country, onChoose, onBack }: CountryStepProps) {
  const [query, setQuery] = useState('');
  const found = useMemo(() => searchCountries(locale, query), [locale, query]);
  const searching = query.trim() !== '';
  return (
    <LocaleArea locale={locale}>
      <Screen
        entry
        header={
          <>
            <EntryHeader
              back={{ onPress: onBack }}
              trailing={
                <Button variant="link" label={t(locale, 'signIn.language')} onPress={onSwitchLanguage} />
              }
            />
            <View style={styles.search}>
              <TextField
                label={t(locale, 'signIn.country.search')}
                value={query}
                onChangeText={setQuery}
                autoCorrect={false}
                autoCapitalize="none"
                autoComplete="off"
                returnKeyType="search"
                maxLength={60}
              />
            </View>
          </>
        }
        rows={{
          data: found,
          about: query,
          keyOf: (one) => one,
          render: (one) => (
            <ListRow
              picture={<Flag country={one} />}
              title={countryName(locale, one)}
              supporting={isolateLtr(callingCode(one))}
              selected={one === country}
              onPress={() => onChoose(one)}
            />
          ),
        }}
      >
        {/* While searching, a small screen's room belongs to what was found. */}
        {!searching && (
          <View style={styles.heading}>
            <AppText variant="title" center accessibilityRole="header">
              {t(locale, 'signIn.country.title')}
            </AppText>
            {country && (
              <AppText center>
                {t(locale, 'signIn.country.selected', {
                  country: `${countryName(locale, country)} (${isolateLtr(callingCode(country))})`,
                })}
              </AppText>
            )}
          </View>
        )}
        {found.length === 0 && (
          // Words only: a symbol would push them under the keyboard of a small phone.
          <View style={styles.heading} accessibilityLiveRegion="polite">
            <AppText variant="title" center accessibilityRole="header">
              {t(locale, 'signIn.country.none.title')}
            </AppText>
            <AppText center>
              {t(locale, 'signIn.country.none.body', {
                example: isolateLtr(callingCode(DEFAULT_COUNTRY)),
              })}
            </AppText>
          </View>
        )}
      </Screen>
    </LocaleArea>
  );
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: size.entry.margin - space[1], paddingVertical: space[2] },
  heading: { gap: space[2] },
});
