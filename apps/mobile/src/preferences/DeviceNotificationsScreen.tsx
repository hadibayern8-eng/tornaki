import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { CustomerScreen } from '../AppScreen';
import type { Ui } from '../customer-page';
import type { NotificationAdapter, OsPermission } from '../notifications';
import { AppText, Banner, Button, LoadingState, ScreenMessage } from '../ui';

/** What this build can tell. `unread` is the app's own: the phone gave no answer, which is not "never asked". */
type Known = OsPermission | 'unread';

/**
 * CUS-06-086, *Notification access* (decision 80, C5-D07): what the phone allows, as far as this build can tell, and the
 * way to its settings. It asks for nothing and changes no choice about messages; read again after a return to the app.
 */
export function DeviceNotificationsScreen({
  ui,
  notifications,
  onBack,
}: {
  ui: Ui;
  notifications: NotificationAdapter;
  onBack: () => void;
}) {
  const [known, setKnown] = useState<Known | null>(null);
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    let latest = 0;
    const read = () => {
      const at = (latest += 1);
      const tell = (value: Known) => at === latest && setKnown(value);
      notifications.permission().then(tell, () => tell('unread'));
    };
    read();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status !== 'active') return;
      setFailed(0);
      read();
    });
    return () => {
      latest = -1;
      subscription.remove();
    };
  }, [notifications]);

  const denied = known === 'denied';
  return (
    <CustomerScreen
      locale={ui.locale}
      title={ui.text(denied ? 'messages.device.deniedTitle' : 'privacy.notifications')}
      back={{ onPress: onBack }}
      actions={
        <Button
          label={ui.text('messages.device.settings')}
          onPress={() =>
            void notifications.openSettings().then(
              () => setFailed(0),
              () => setFailed((times) => times + 1),
            )
          }
        />
      }
    >
      {known === null ? (
        <LoadingState label={ui.text('signIn.loading')} />
      ) : (
        <Banner
          tone={denied ? 'error' : known === 'granted' ? 'success' : known === 'unread' ? 'warning' : 'info'}
          icon={known === 'granted' ? undefined : 'bell'}
          alert={false}
          message={ui.text(
            denied || known === 'unread' ? `messages.device.${known}` : `prefs.device.${known}`,
          )}
        />
      )}
      {failed > 0 && (
        <ScreenMessage about={failed}>
          <Banner tone="error" message={ui.text('privacy.settingsFailed')} />
        </ScreenMessage>
      )}
      <AppText tone="muted">{ui.text('prefs.device.note')}</AppText>
      <AppText tone="muted">{ui.text('prefs.channels')}</AppText>
    </CustomerScreen>
  );
}
