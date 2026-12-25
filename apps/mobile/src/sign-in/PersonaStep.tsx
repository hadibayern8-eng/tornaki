import { StyleSheet, View } from 'react-native';
import { t } from '@tornaki/i18n';
import type { Persona } from '../sign-in-flow';
import { Banner, ListRow } from '../ui';
import { space } from '../ui/theme';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';

interface PersonaStepProps extends Pick<
  SignInFrameProps,
  'locale' | 'onSwitchLanguage' | 'error' | 'notice'
> {
  personas: Persona[];
  busy: boolean;
  onPersona: (persona: Persona) => void;
  onBack: () => void;
}

/** Local development only: the synthetic people of the fake provider. No design reference exists. */
export function PersonaStep({ personas, busy, onPersona, onBack, ...frame }: PersonaStepProps) {
  const { locale } = frame;
  return (
    <SignInFrame
      {...frame}
      title={t(locale, 'signIn.local.title')}
      back={{ onPress: onBack, disabled: busy }}
    >
      <Banner tone="info" message={t(locale, 'signIn.local.note')} />
      <View style={styles.rows}>
        {personas.map((persona) => (
          <ListRow
            key={persona.id}
            icon="profile"
            title={persona.displayName}
            disabled={busy}
            onPress={() => onPersona(persona)}
          />
        ))}
      </View>
    </SignInFrame>
  );
}

const styles = StyleSheet.create({ rows: { gap: space[2] } });
