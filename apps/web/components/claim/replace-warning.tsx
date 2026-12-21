import type { MessageKey } from '@tornaki/i18n';

const MESSAGES = {
  own: 'claim.replace.text',
  // Said to anyone but its own account, signed in or not: only that something is unfinished.
  otherAccount: 'claim.replace.otherAccount',
  finished: 'claim.replace.finished',
} as const satisfies Record<string, MessageKey>;

/**
 * Asks before a new purchase code replaces an unfinished purchase (owner decision 47, P04-21). The code
 * has not been used: whatever is decided here is decided by the page, not by this panel.
 */
export function ReplaceWarning({
  text,
  kind,
  changed,
  onReturn,
  onContinue,
}: {
  text: (key: MessageKey) => string;
  /** `finished`: the earlier purchase stopped waiting while the shopper was deciding. */
  kind: keyof typeof MESSAGES;
  /** Another tab changed the unfinished purchase since the shopper answered: they are asked again. */
  changed: boolean;
  onReturn: () => void;
  onContinue: () => void;
}) {
  const finished = kind === 'finished';
  return (
    <div className="stack" data-testid="replace-warning">
      <h1>{text(finished ? 'claim.title' : 'claim.replace.title')}</h1>
      {changed && <p className="alert alert-info">{text('claim.replace.changed')}</p>}
      <p className={`alert ${finished ? 'alert-info' : 'alert-warning'}`} role="alert">
        {text(MESSAGES[kind])}
      </p>
      {!finished && (
        <>
          <p className="muted small">{text('claim.replace.unused')}</p>
          <button type="button" className="button button-primary" onClick={onReturn}>
            {text('claim.replace.return')}
          </button>
        </>
      )}
      <button
        type="button"
        className={`button ${finished ? 'button-primary' : 'button-secondary'}`}
        onClick={onContinue}
      >
        {text('claim.replace.continue')}
      </button>
    </div>
  );
}
