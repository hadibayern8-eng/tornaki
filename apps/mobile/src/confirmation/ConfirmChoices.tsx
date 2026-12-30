import type { EligibleMethod } from '@tornaki/domain/rewards';
import { isolateLtr } from '@tornaki/i18n';
import type { Ui } from '../customer-page';
import { Banner, DeliberateButton, ListRow } from '../ui';
import type { Confirmation, ConfirmationState } from './confirmation-flow';
import type { Person, Provider } from './providers';

/** Names, the same in both languages. */
export const PROVIDER_NAMES: Record<Provider, string> = {
  google: 'Google',
  apple: 'Apple',
  facebook: 'Facebook',
};

/** The sign-in methods the server named, that of this session first. */
export function ConfirmButtons({
  ui,
  methods,
  busy,
  onChoose,
}: {
  ui: Ui;
  methods: readonly EligibleMethod[];
  busy: ConfirmationState['busy'];
  onChoose: Confirmation['choose'];
}) {
  const label = (entry: EligibleMethod) =>
    entry.method === 'phone'
      ? ui.text('deletion.verify.phone', { number: isolateLtr(entry.maskedPhone) })
      : ui.text('deletion.verify.provider', { provider: ui.name(PROVIDER_NAMES[entry.method]) });
  return methods.map((entry, index) => (
    // It may stand where the button before it was pressed, and a code costs a message.
    <DeliberateButton
      key={entry.method}
      variant={index === 0 ? 'primary' : 'secondary'}
      label={label(entry)}
      busy={busy === entry.method}
      busyLabel={ui.text('signIn.loading')}
      disabled={busy !== null && busy !== entry.method}
      onPress={() => void onChoose(entry.method, ui.locale)}
    />
  ));
}

/** Local development only: the synthetic people of a provider, where a real one shows its own page. */
export function LocalPeople({
  ui,
  people,
  busy,
  onPick,
}: {
  ui: Ui;
  people: readonly Person[];
  busy: boolean;
  onPick: (person: Person) => void;
}) {
  return (
    <>
      <Banner tone="info" message={ui.text('signIn.local.note')} />
      {people.map((person) => (
        <ListRow
          key={person.id}
          icon="profile"
          title={person.displayName}
          disabled={busy}
          onPress={() => onPick(person)}
        />
      ))}
    </>
  );
}
