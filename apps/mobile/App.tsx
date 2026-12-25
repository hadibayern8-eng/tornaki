import { StatusBar } from 'expo-status-bar';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { SignInScreen } from './src/SignInScreen';
import { BackProvider, FontProvider } from './src/ui';

/**
 * Customer and cashier app. Phase 01 adds sign-in in English and Arabic; phase 03 adds the
 * cashier's shop choice and program tiles; phase 04 checkout; phase 05 reward collection for cashiers
 * and the customer area (wallet, rewards, reports, history, deletion request). The server enforces every role.
 */
export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <FontProvider>
        <BackProvider>
          <SignInScreen />
        </BackProvider>
      </FontProvider>
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}
