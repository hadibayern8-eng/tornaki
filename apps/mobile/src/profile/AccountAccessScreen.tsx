import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { CustomerScreen } from '../AppScreen';
import type { CheckoutCall } from '../checkout-flow';
import type { Ui } from '../customer-page';
import { describeError } from '../error-info';
import { AppText, Banner, Button, ErrorState, Icon, LoadingRows, ScreenMessage } from '../ui';
import type { IconName } from '../ui/icon-paths';
import { color, radius, size, space } from '../ui/theme';
import { createAccountAccess, type AccessMethod, type AccountAccessView } from './account-access';

/** Names, the same in both languages. WhatsApp follows the spelling of the sign-in pages. */
const NAMES: Record<Exclude<AccessMethod, 'phone'>, string> = {
  google: 'Google',
  apple: 'Apple',
  facebook: 'Facebook',
};

interface AccountAccessScreenProps {
  ui: Ui;
  call: CheckoutCall;
  onBack: () => void;
}

/**
 * CUS-01-070, *Account access*, for reading only (owner decision 73, C4-D02): the linked sign-in methods and the
 * masked number. Astra's *Link a method* and *Recover access* are left out, since neither can be done here yet.
 * Read each time it is opened and after a return from the background, where a method may have been changed.
 */
export function AccountAccessScreen({ ui, call, onBack }: AccountAccessScreenProps) {
  const [access] = useState(() => createAccountAccess(call));
  const state = useSyncExternalStore(access.subscribe, access.getState);
  useEffect(() => {
    void access.read();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void access.read();
    });
    return () => {
      subscription.remove();
      access.close();
    };
  }, [access]);
  const retry = () => void access.read();

  return (
    <CustomerScreen locale={ui.locale} title={ui.text('profile.access')} back={{ onPress: onBack }}>
      <AppText tone="muted">{ui.text('access.lead')}</AppText>
      {state.status === 'loading' && <LoadingRows label={ui.text('access.loading')} rows={2} />}
      {state.status === 'failed' && (
        <ErrorState
          message={describeError(ui.locale, state.error)}
          retryLabel={ui.text('signIn.retry')}
          onRetry={retry}
        />
      )}
      {state.status === 'ready' && (
        <>
          {state.stale && (
            <ScreenMessage about={state.stale}>
              <View style={styles.stale}>
                <Banner
                  alert
                  tone="warning"
                  message={ui.text('access.stale', { reason: describeError(ui.locale, state.stale) })}
                />
                <Button variant="secondary" label={ui.text('signIn.retry')} onPress={retry} />
              </View>
            </ScreenMessage>
          )}
          <Methods methods={state.value.methods} ui={ui} />
          <Number phone={state.value.phone} ui={ui} />
        </>
      )}
    </CustomerScreen>
  );
}

function Methods({ methods, ui }: { methods: AccountAccessView['methods']; ui: Ui }) {
  if (methods.length === 0) return <AppText>{ui.text('access.empty')}</AppText>;
  return (
    <View style={styles.facts}>
      {methods.map(({ method, linkedAt }, index) => (
        <Fact
          // Two of the same kind are possible, and nothing else in the answer tells them apart on screen.
          key={`${method}-${index}`}
          icon="profile"
          title={method === 'phone' ? ui.text('access.method.whatsapp') : NAMES[method]}
          details={[ui.text('access.linked', { date: ui.day(linkedAt) })]}
        />
      ))}
    </View>
  );
}

function Number({ phone, ui }: { phone: AccountAccessView['phone']; ui: Ui }) {
  return (
    <View style={styles.facts}>
      <AppText variant="section" accessibilityRole="header">
        {ui.text('access.phone.title')}
      </AppText>
      {phone ? (
        <Fact
          icon="check"
          title={ui.ltr(phone.masked)}
          details={[
            ui.text('access.phone.verified', { date: ui.day(phone.verifiedAt) }),
            ui.text(phone.signsIn ? 'access.phone.signIn' : 'access.phone.contact'),
          ]}
        />
      ) : (
        <AppText>{ui.text('access.phone.none')}</AppText>
      )}
    </View>
  );
}

/** A row of the design that only informs: no arrow, and nothing happens on a tap. */
function Fact({ icon, title, details }: { icon: IconName; title: string; details: string[] }) {
  return (
    <View accessible accessibilityLabel={[title, ...details].join(', ')} style={styles.fact}>
      <Icon name={icon} />
      <View style={styles.words}>
        <AppText variant="row">{title}</AppText>
        {details.map((detail) => (
          <AppText key={detail} variant="supporting" tone="muted">
            {detail}
          </AppText>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stale: { gap: space[2] },
  facts: { gap: space[2] },
  fact: {
    minHeight: size.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    // As ListRow: the icon 30 from the row's edge, the words 56.
    paddingStart: space[4] + size.border + 1,
    paddingEnd: space[3] + size.border + 1,
    paddingVertical: space[2],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  words: { flex: 1 },
});
