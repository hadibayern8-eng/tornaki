import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t, type Locale } from '@tornaki/i18n';
import { describeError } from '../error-info';
import type { SignInState } from '../sign-in-flow';
import { AppText, Banner, Button, LocaleArea, Screen, ScreenHeader, ScreenMessage } from '../ui';
import { space } from '../ui/theme';

export interface SignInFrameProps {
  locale: Locale;
  /** The language control of the header. Absent on the language page itself. */
  onSwitchLanguage?: () => void;
  title: string;
  /** The sentence under the title. */
  lead?: ReactNode;
  /** The last action's failure and what the last sign-out left to say. */
  error?: SignInState['error'];
  /** Said instead of the usual message for `error`, where this step can say it better. */
  errorText?: string;
  notice?: SignInState['notice'];
  /** What the customer should know about this step; shown before a failure, which stays beside the field. */
  information?: string;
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
  errorText,
  notice,
  information,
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
              onSwitchLanguage && (
                <Button variant="link" label={t(locale, 'signIn.language')} onPress={onSwitchLanguage} />
              )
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
          <ScreenMessage>
            <Banner
              alert
              tone="info"
              message={t(
                locale,
                notice === 'signInAgain' ? 'signIn.signInAgain' : 'signIn.signedOut.unconfirmed',
              )}
            />
          </ScreenMessage>
        )}
        {information !== undefined && (
          <ScreenMessage>
            <Banner tone="info" message={information} />
          </ScreenMessage>
        )}
        {error && (
          <ScreenMessage>
            <Banner tone="error" message={errorText ?? describeError(locale, error)} />
          </ScreenMessage>
        )}
        {children}
      </Screen>
    </LocaleArea>
  );
}

const styles = StyleSheet.create({ heading: { gap: space[3] } });
