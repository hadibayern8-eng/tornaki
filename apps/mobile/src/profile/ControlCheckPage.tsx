import { StyleSheet, View } from 'react-native';
import { CustomerScreen } from '../AppScreen';
import { CodePage } from '../confirmation/CodePage';
import { ConfirmButtons, LocalPeople } from '../confirmation/ConfirmChoices';
import { failureText } from '../failure-text';
import { AppText, Banner, Button, DeliberateButton, ScreenMessage } from '../ui';
import { space } from '../ui/theme';
import type { MethodsPageProps } from './AccountAccessPages';
import { isUpToDate } from './account-access';
import { Fact } from './Fact';
import { ChangeProblem, CheckAgain, OutdatedMethods, ProofProgress, providerName } from './MethodsMessages';
import type { MethodChange } from './methods-flow';

/**
 * CUS-01-012, *Control check*: what the server has confirmed of the two, the account and the method to be added. The
 * account is confirmed first, for this one change. A removal comes here only to confirm the account, and returns to
 * its question.
 */
export function ControlCheckPage({ change, ...pages }: MethodsPageProps & { change: MethodChange }) {
  const { ui, flow, state, access, onBack } = pages;
  const { view, code, people, busy, error, proof, operation } = state;
  const provider = providerName(ui, change.method);

  if (view === 'code' && code)
    return (
      <CodePage
        ui={ui}
        code={code}
        progress={state}
        confirmation={flow}
        note={ui.text(flow.doubted() ? 'methods.control.doubt' : 'methods.control.nothing')}
        onBack={onBack}
        onCancel={flow.cancel}
      />
    );
  if (view === 'people')
    return (
      <CustomerScreen
        locale={ui.locale}
        title={ui.text('signIn.local.title')}
        back={{ onPress: onBack }}
        actions={<Button variant="secondary" label={ui.text('common.cancel')} onPress={onBack} />}
      >
        {error && (
          <ScreenMessage about={error}>
            <Banner tone="error" message={failureText(ui.locale, error)} />
          </ScreenMessage>
        )}
        <LocalPeople
          ui={ui}
          people={people}
          busy={busy !== null}
          onPick={(person) => void flow.pick(person)}
        />
      </CustomerScreen>
    );

  const adding = change.operation === 'add';
  const sending = operation === 'sending';
  const proved = flow.proved();
  const methods = proof.status === 'ready' && !proved ? proof.value.methods : [];
  return (
    <CustomerScreen
      locale={ui.locale}
      title={ui.text('methods.control.title')}
      back={{ onPress: onBack }}
      actions={
        <>
          {adding && (proved || sending) && (
            <DeliberateButton
              // Sending it again is asked for anew: a press meant for the last question does not answer this one.
              key={operation === 'retry' ? 'again' : 'first'}
              label={
                operation === 'retry'
                  ? ui.text('signIn.retry')
                  : ui.text('deletion.verify.provider', { provider })
              }
              disabled={!sending && !(flow.allowed() && isUpToDate(access))}
              busy={sending || busy !== null}
              busyLabel={ui.text('signIn.loading')}
              onPress={() => void (operation === 'retry' ? flow.sendAgain() : flow.confirmNew())}
            />
          )}
          {!sending && (
            <ConfirmButtons
              ui={ui}
              methods={methods}
              busy={busy}
              onChoose={(...chosen) => flow.choose(...chosen)}
            />
          )}
          <CheckAgain {...pages} />
          <Button
            variant="secondary"
            label={ui.text('common.cancel')}
            disabled={sending}
            onPress={flow.cancel}
          />
        </>
      }
    >
      <AppText tone="muted">
        {ui.text(adding ? 'methods.control.lead' : 'methods.control.leadRemove')}
      </AppText>
      <OutdatedMethods {...pages} />
      {!sending && (
        <ChangeProblem {...pages} unconfirmed={ui.text('methods.control.unconfirmed', { provider })} />
      )}
      {proof.status === 'ready' || sending ? (
        <View style={styles.rows}>
          <Fact
            icon={proved || sending ? 'check' : 'clock'}
            title={ui.text(proved || sending ? 'methods.control.account' : 'methods.control.accountPending')}
          />
          {adding && <Fact icon="clock" title={ui.text('methods.control.pending', { provider })} />}
        </View>
      ) : (
        <ProofProgress {...pages} />
      )}
      {proof.status === 'ready' && !proved && methods.length === 0 && (
        <Banner tone="warning" message={ui.text('methods.control.none')} />
      )}
    </CustomerScreen>
  );
}

const styles = StyleSheet.create({ rows: { gap: space[2] } });
