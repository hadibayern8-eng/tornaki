import { useState } from 'react';
import { Page, type ViewProps } from '../customer-page';
import { AppText, Banner, Button, ListRow, ScreenMessage } from '../ui';

interface PrivacyScreenProps extends ViewProps {
  /** Opens this app's page in the phone's settings. It changes no choice about messages. */
  openSettings: () => Promise<void>;
}

/**
 * CUS-01-071, *Privacy & permissions*, with the two entries that work (owner decision 73): the phone's settings and
 * the way to the deletion request. It asks for no permission and sends nothing.
 */
export function PrivacyScreen({ openSettings, ...view }: PrivacyScreenProps) {
  const { flow, ui } = view;
  const [failed, setFailed] = useState(false);

  function open() {
    setFailed(false);
    openSettings().catch(() => setFailed(true));
  }

  return (
    <Page
      {...view}
      title={ui.text('profile.privacy')}
      actions={
        <Button
          variant="secondary"
          label={ui.text('privacy.delete')}
          onPress={() => flow.selectTab('deletion')}
        />
      }
    >
      <AppText tone="muted">{ui.text('privacy.lead')}</AppText>
      {failed && (
        <ScreenMessage>
          <Banner tone="error" message={ui.text('privacy.settingsFailed')} />
        </ScreenMessage>
      )}
      <ListRow icon="bell" title={ui.text('privacy.notifications')} onPress={open} />
    </Page>
  );
}
