import { Image, StyleSheet, View } from 'react-native';
import { t } from '@tornaki/i18n';
// The approved standalone symbol of Logo A: no licensed photograph exists (OD-07).
import SYMBOL from '../../assets/brand/splash-icon.png';
import { Button } from '../ui';
import { color, radius, size } from '../ui/theme';
import { SignInFrame, type SignInFrameProps } from './SignInFrame';

interface WelcomeStepProps extends Pick<SignInFrameProps, 'locale' | 'onSwitchLanguage'> {
  onSignIn: () => void;
}

/** CUS-01-002: what Tornaki is, once on each phone. The first sign-in creates the account (OD-04). */
export function WelcomeStep({ onSignIn, ...frame }: WelcomeStepProps) {
  const { locale } = frame;
  return (
    <SignInFrame
      {...frame}
      title={t(locale, 'welcome.title')}
      lead={t(locale, 'welcome.body')}
      actions={<Button round label={t(locale, 'welcome.signIn')} onPress={onSignIn} />}
    >
      <View style={styles.picture} accessible={false} importantForAccessibility="no-hide-descendants">
        <Image source={SYMBOL} resizeMode="contain" style={styles.symbol} />
      </View>
    </SignInFrame>
  );
}

const styles = StyleSheet.create({
  picture: {
    aspectRatio: size.picture.ratio,
    minHeight: size.picture.min,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.medium,
    backgroundColor: color['surface.tint'],
  },
  symbol: { width: '56%', height: '56%' },
});
