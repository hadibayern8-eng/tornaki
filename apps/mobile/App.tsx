import { StatusBar } from 'expo-status-bar';
import { SignInScreen } from './src/SignInScreen';

/**
 * Customer and cashier app. Phase 01 adds sign-in in English and Arabic; wallet, scanner
 * and cashier tiles arrive in later phases. The server enforces every role.
 */
export default function App() {
  return (
    <>
      <SignInScreen />
      <StatusBar style="dark" />
    </>
  );
}
