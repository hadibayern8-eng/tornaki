import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t, type Locale } from '@tornaki/i18n';
import { describeError } from '../error-info';
import type { SignInState } from '../sign-in-flow';
import { AppText, Banner, Button, LocaleArea, Screen, ScreenHeader } from '../ui';
import { space } from '../ui/theme';

export interface SignInFrameProps {
  locale: Locale;
  onSwitchLanguage: () => void;
  title: string;
  /** The sentence under the title. */
  lead?: ReactNode;
  /** The last action's failure and what the last sign-out left to say. */
  error?: SignInState['error'];
  notice?: SignInState['notice'];
  back?: { onPress: () => void; disabled: boolean };
  actions?: ReactNode;
  children?: ReactNode;
}

/** What every step before the signed-in area shares: header, title, messages and bottom actions. */
export function SignInFrame({
  locale,
  onSwitchLanguage,
  title,
  lead,
  error,
  notice,
  back,
  actions,
  children,
}: SignInFrameProps) {
  return (
    <LocaleArea locale={locale}>
      <Screen
        header={
          <ScreenHeader
            logoLabel={t(locale, 'brand.name')}
            back={back && { ...back, label: t(locale, 'signIn.cancel') }}
            trailing={
              <Button variant="link" label={t(locale, 'signIn.language')} onPress={onSwitchLanguage} />
            }
          />
        }
        actions={actions}
      >
        <View style={styles.heading}>
          <AppText variant="title" accessibilityRole="header">
            {title}
          </AppText>
          {lead !== undefined && <AppText tone="muted">{lead}</AppText>}
        </View>
        {notice && (
          <Banner
            alert
            tone="info"
            message={t(
              locale,
              notice === 'signInAgain' ? 'signIn.signInAgain' : 'signIn.signedOut.unconfirmed',
            )}
          />
        )}
        {error && <Banner tone="error" message={describeError(locale, error)} />}
        {children}
      </Screen>
    </LocaleArea>
  );
}

const styles = StyleSheet.create({ heading: { gap: space[3] } });
