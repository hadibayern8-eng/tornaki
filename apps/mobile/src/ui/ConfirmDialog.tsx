import { useEffect } from 'react';
import { Keyboard, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Locale } from '@tornaki/i18n';
import { AppText } from './AppText';
import { useBack } from './back';
import { Button } from './Button';
import { LocaleArea } from './locale';
import { color, radius, size, space } from './theme';

interface ConfirmDialogProps {
  locale: Locale;
  title: string;
  message: string;
  /** The safe answer: also what Back, and Escape on a keyboard, mean. */
  keepLabel: string;
  onKeep: () => void;
  /** The answer that loses something. */
  confirmLabel: string;
  onConfirm: () => void;
}

/**
 * A question over the screen, asked before something is lost (component C64). It only asks: what each
 * answer does belongs to the caller, which removes the dialog. It closes the keyboard, so nothing hides
 * the answers, and scrolls when the text is large.
 */
export function ConfirmDialog({
  locale,
  title,
  message,
  keepLabel,
  onKeep,
  confirmLabel,
  onConfirm,
}: ConfirmDialogProps) {
  const insets = useSafeAreaInsets();
  // Android gives Back to the window in front. It takes the app's one way back, so a press repeated by
  // the hand that opened the question does not also answer it.
  const back = useBack({ onPress: onKeep });
  useEffect(() => Keyboard.dismiss(), []);
  return (
    <Modal
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onRequestClose={back}
    >
      {/* A window of its own: the language and direction are set again inside it. */}
      <LocaleArea locale={locale}>
        <View style={[StyleSheet.absoluteFill, styles.scrim]} />
        <View
          accessibilityViewIsModal
          style={[
            styles.window,
            {
              paddingTop: insets.top + space[4],
              paddingBottom: insets.bottom + space[4],
              paddingStart: insets.left + space[4],
              paddingEnd: insets.right + space[4],
            },
          ]}
        >
          <ScrollView style={styles.card} contentContainerStyle={styles.content}>
            <AppText variant="section" accessibilityRole="header">
              {title}
            </AppText>
            <AppText>{message}</AppText>
            <View style={styles.actions}>
              <Button variant="danger" label={confirmLabel} onPress={onConfirm} />
              <Button variant="secondary" label={keepLabel} onPress={onKeep} />
            </View>
          </ScrollView>
        </View>
      </LocaleArea>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: color['text.primary'], opacity: 0.6 },
  window: { flex: 1, justifyContent: 'center' },
  card: {
    flexGrow: 0,
    width: '100%',
    maxWidth: size.maxContent,
    alignSelf: 'center',
    borderRadius: radius.medium,
    backgroundColor: color['surface.card'],
  },
  content: { padding: space[5], gap: space[3] },
  actions: { gap: space[2], marginTop: space[2] },
});
