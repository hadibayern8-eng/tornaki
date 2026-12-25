import { StyleSheet, View } from 'react-native';
import { t } from '@tornaki/i18n';
import type { AuthConfig, Method } from '../sign-in-flow';
import { AppText, Button, ListRow } from '../ui';
import { space } from '../ui/theme';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';

/** In the order of the approved design (CUS-01-004). */
const PROVIDERS = ['apple', 'google', 'facebook'] as const satisfies readonly Method[];

interface ProviderStepProps extends Pick<
  SignInFrameProps,
  'locale' | 'onSwitchLanguage' | 'error' | 'notice'
> {
  config: AuthConfig;
  busy: boolean;
  onProvider: (method: Method) => void;
  onPhone: () => void;
}

/** CUS-01-004: the providers, and the mobile number as the main action. */
export function ProviderStep({ config, busy, onProvider, onPhone, ...frame }: ProviderStepProps) {
  const { locale } = frame;
  // Real providers are not connected yet; only the local fakes answer (docs/decisions/0005).
  const connected = config.authMode === 'fake';
  return (
    <SignInFrame
      {...frame}
      title={t(locale, 'signIn.title')}
      lead={t(locale, 'signIn.subtitle')}
      actions={
        config.apiPhoneSignIn && (
          <Button label={t(locale, 'signIn.phone.label')} disabled={busy} onPress={onPhone} />
        )
      }
    >
      <View style={styles.rows}>
        {PROVIDERS.map((method) => (
          <ListRow
            key={method}
            icon="profile"
            title={t(locale, `signIn.continue.${method}`)}
            disabled={busy || !connected}
            onPress={() => onProvider(method)}
          />
        ))}
      </View>
      {(!connected || !config.apiPhoneSignIn) && (
        <AppText variant="supporting" tone="muted">
          {t(locale, 'signIn.providerPending')}
        </AppText>
      )}
    </SignInFrame>
  );
}

const styles = StyleSheet.create({ rows: { gap: space[2] } });
