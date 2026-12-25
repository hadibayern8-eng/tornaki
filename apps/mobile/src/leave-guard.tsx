import { useRef, useState, type ReactNode } from 'react';
import { t, type Locale } from '@tornaki/i18n';
import { ConfirmDialog } from './ui';

/**
 * Asks before a screen's way out loses what was typed (owner decision 65A, D5; components C05 and C64).
 * The screen says whether it holds `unsaved` input and wraps its exits; whether an exit is allowed at all
 * stays with the flow behind it, which checks again when the answer comes. The question belongs to the
 * screen: it goes away with it, and when there is nothing left to lose.
 */
export function useLeaveGuard(
  locale: Locale,
  unsaved: boolean,
): {
  /** The same exit, asking first when input would be lost. */
  guard: (leave: () => void) => () => void;
  dialog: ReactNode;
} {
  const [asking, setAsking] = useState(false);
  /** The exit asked about; taken once, however often the answer is pressed. */
  const exit = useRef<(() => void) | null>(null);
  if (asking && !unsaved) setAsking(false);

  function answer(discard: boolean) {
    const leave = exit.current;
    exit.current = null;
    setAsking(false);
    if (discard) leave?.();
  }

  return {
    guard: (leave) => () => {
      if (!unsaved) return leave();
      exit.current = leave;
      setAsking(true);
    },
    dialog: asking && unsaved && (
      <ConfirmDialog
        locale={locale}
        title={t(locale, 'discard.title')}
        message={t(locale, 'discard.message')}
        keepLabel={t(locale, 'discard.keep')}
        onKeep={() => answer(false)}
        confirmLabel={t(locale, 'discard.confirm')}
        onConfirm={() => answer(true)}
      />
    ),
  };
}
