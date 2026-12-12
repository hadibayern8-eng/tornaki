import { StatusBar } from 'expo-status-bar';
import { SignInScreen } from './src/SignInScreen';

/**
 * Customer and cashier app. Phase 01 adds sign-in in English and Arabic; phase 03 adds the
 * cashier's shop choice and program tiles; wallet and scanner arrive in later phases. The server
 * enforces every role.
 */
export default function App() {
  return (
    <>
      <SignInScreen />
      <StatusBar style="dark" />
    </>
  );
}
