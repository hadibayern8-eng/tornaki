import { StyleSheet, View } from 'react-native';
import { CustomerScreen } from '../AppScreen';
import { PROVIDER_NAMES } from '../confirmation/ConfirmChoices';
import type { Ui } from '../customer-page';
import { describeError } from '../error-info';
import { failureText } from '../failure-text';
import { AppText, Banner, Button, ErrorState, LoadingRows, ScreenMessage } from '../ui';
import { space } from '../ui/theme';
import type { MethodsPageProps } from './AccountAccessPages';
import { isUpToDate, keptBecause, type AccountAccessView, type LinkedMethodView } from './account-access';
import { Fact } from './Fact';
import { linkedDate, linkedText } from './linked-text';
import { OutdatedMethods, providerName } from './MethodsMessages';
import type { Outcome } from './methods-flow';

const KEPT = { whatsapp: 'methods.whatsappStays', only: 'methods.only', alike: 'methods.alike' } as const;

/**
 * CUS-01-070, *Account access* (owner decisions 73, C4-D02, and 78): the linked sign-in methods, which of them this
 * session uses, and the masked number. *Link a method* leads to the pages that add one, *Remove* to the question. A
 * method that has to stay says why. Astra's *Recover access* is left out: nothing can be recovered here yet.
 */
export function AccountAccessScreen(pages: MethodsPageProps) {
  const { ui, flow, state, access, onBack } = pages;
  const { outcome } = state;
  return (
    <CustomerScreen
      locale={ui.locale}
      title={ui.text('profile.access')}
      back={{ onPress: onBack }}
      actions={
        access.status === 'ready' && (
          <Button label={ui.text('methods.link')} disabled={!isUpToDate(access)} onPress={flow.link} />
        )
      }
    >
      {outcome && (
        <ScreenMessage about={outcome}>
          <OutcomeBanner ui={ui} outcome={outcome} />
        </ScreenMessage>
      )}
      <AppText tone="muted">{ui.text('access.lead')}</AppText>
      {access.status === 'loading' && <LoadingRows label={ui.text('access.loading')} rows={2} />}
      {access.status === 'failed' && (
        <ErrorState
          message={describeError(ui.locale, access.error)}
          retryLabel={ui.text('signIn.retry')}
          onRetry={() => void flow.refresh()}
        />
      )}
      {access.status === 'ready' && (
        <>
          <OutdatedMethods {...pages} />
          <Methods {...pages} value={access.value} />
          <Number phone={access.value.phone} ui={ui} />
        </>
      )}
    </CustomerScreen>
  );
}

function OutcomeBanner({ ui, outcome }: { ui: Ui; outcome: Outcome }) {
  if (outcome.kind === 'refused')
    return <Banner tone="error" message={failureText(ui.locale, outcome.error)} />;
  const open = outcome.kind === 'unconfirmed' || outcome.kind === 'kept';
  if (!('method' in outcome))
    return <Banner alert tone={open ? 'warning' : 'info'} message={ui.text(`methods.${outcome.kind}`)} />;
  const provider = providerName(ui, outcome.method);
  const done = outcome.kind === 'added' || outcome.kind === 'removed';
  return (
    <Banner
      alert
      tone={done ? 'success' : open ? 'warning' : 'info'}
      message={ui.text(`methods.${outcome.kind}`, { provider })}
    />
  );
}

function Methods({ ui, flow, access, value }: MethodsPageProps & { value: AccountAccessView }) {
  const { methods } = value;
  if (methods.length === 0) return <AppText>{ui.text('access.empty')}</AppText>;
  return (
    <View style={styles.facts}>
      {methods.map((entry) => (
        <Method key={entry.id} ui={ui} entry={entry} value={value}>
          {(provider) => (
            <Button
              variant="link"
              label={ui.text('methods.remove')}
              name={ui.text('methods.remove.name', { provider, date: linkedDate(ui, entry, methods) })}
              disabled={!isUpToDate(access)}
              onPress={() => flow.askToRemove(entry.id)}
            />
          )}
        </Method>
      ))}
      {methods.every(({ current }) => !current) && (
        <AppText variant="supporting" tone="muted">
          {ui.text('methods.currentUnknown')}
        </AppText>
      )}
    </View>
  );
}

/** One linked method: with its removal, or with the reason why there is none. */
function Method({
  ui,
  entry,
  value,
  children,
}: {
  ui: Ui;
  entry: LinkedMethodView;
  value: AccountAccessView;
  children: (provider: string) => React.ReactNode;
}) {
  const kept = keptBecause(value, entry);
  const title = entry.method === 'phone' ? ui.text('access.method.whatsapp') : PROVIDER_NAMES[entry.method];
  const details = linkedText(ui, entry, value.methods);
  return (
    <Fact icon="profile" title={title} details={kept ? [...details, ui.text(KEPT[kept])] : details}>
      {!kept && children(ui.name(title))}
    </Fact>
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

const styles = StyleSheet.create({ facts: { gap: space[2] } });
