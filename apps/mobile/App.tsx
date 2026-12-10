import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';
import { TOKENS_STATUS, roles } from '@tornaki/tokens';

/**
 * Phase 00 shell for the customer and cashier app. Screens, sign-in and the scanner
 * arrive in later phases; the server enforces every role.
 */
export default function App() {
  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Tornaki</Text>
      <Text style={styles.body}>Local development shell. No product screens are implemented yet.</Text>
      <Text style={styles.note}>Color tokens: {TOKENS_STATUS}</Text>
      <StatusBar style="dark" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: roles['surface.public'],
  },
  title: { fontSize: 32, fontWeight: '700', color: roles['action.primary.background'] },
  body: { marginTop: 8, fontSize: 16, textAlign: 'center', color: roles['text.muted'] },
  note: { marginTop: 16, fontSize: 13, color: roles['text.muted'] },
});
