import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t, type Locale } from '@tornaki/i18n';
import { describeError } from '../error-info';
import type { SignInState } from '../sign-in-flow';
import { AppText, Banner, Button, LocaleArea, Screen, ScreenMessage } from '../ui';
import { size, space } from '../ui/theme';
import { EntryHeader } from './EntryHeader';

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

/** What every page before the signed-in area shares (revision 02): header, title, messages, bottom actions. */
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
        entry
        header={
          <EntryHeader
            back={back}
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
          <AppText variant="title" center accessibilityRole="header">
            {title}
          </AppText>
          {lead !== undefined && <AppText center>{lead}</AppText>}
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

const styles = StyleSheet.create({
  heading: { gap: size.entry.margin, paddingTop: space[2], paddingBottom: space[3] },
});
