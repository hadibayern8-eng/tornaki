import type { Locale } from '@tornaki/i18n';
import { useSession } from '../AppScreen';
import { LanguageScreen } from '../LanguageScreen';

/** CUS-01-003 opened from Profile: the page of Stage C3, with the language in use marked. */
export function ProfileLanguageScreen({ locale, onBack }: { locale: Locale; onBack: () => void }) {
  const session = useSession();
  return (
    <LanguageScreen
      suggested={locale}
      onSave={(chosen) => {
        session?.onLanguage(chosen);
        onBack();
      }}
      onBack={onBack}
    />
  );
}
