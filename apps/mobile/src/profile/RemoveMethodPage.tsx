import { CustomerScreen } from '../AppScreen';
import { PROVIDER_NAMES } from '../confirmation/ConfirmChoices';
import { AppText, Banner, Button, DeliberateButton } from '../ui';
import type { MethodsPageProps } from './AccountAccessPages';
import { isUpToDate } from './account-access';
import { Fact } from './Fact';
import { linkedText } from './linked-text';
import { ChangeProblem, OutdatedMethods, ProofProgress, providerName } from './MethodsMessages';
import type { MethodChange } from './methods-flow';

type Removal = Extract<MethodChange, { operation: 'remove' }>;

/**
 * *Remove … ?*: the only page that removes, and only the method it names. Astra has no drawing of it; it follows the
 * question before a sign-out. The red button may stand where the button before it was pressed, so a gesture that began
 * before does nothing.
 */
export function RemoveMethodPage({ change, ...pages }: MethodsPageProps & { change: Removal }) {
  const { ui, flow, state, access, onBack } = pages;
  const { proof, operation, error } = state;
  const provider = providerName(ui, change.method);
  const target = flow.target();
  const methods = access.status === 'ready' ? access.value.methods : [];
  const sending = operation === 'sending';
  const proved = flow.proved();
  const twin = methods.some(({ id, method }) => method === change.method && id !== change.identityId);
  return (
    <CustomerScreen
      locale={ui.locale}
      title={ui.text('methods.question.title', { provider })}
      back={{ onPress: onBack }}
      actions={
        <>
          {(proved || sending) && (
            <DeliberateButton
              key={operation === 'notMade' || error ? 'again' : 'first'}
              variant="danger"
              label={ui.text('methods.question.submit', { provider })}
              disabled={!sending && !(target && flow.allowed() && isUpToDate(access))}
              busy={sending}
              busyLabel={ui.text('signIn.loading')}
              onPress={() => void flow.remove()}
            />
          )}
          {proof.status === 'ready' && !proved && !sending && (
            <DeliberateButton
              label={ui.text('deletion.verifyIdentity')}
              disabled={proof.reading === true}
              onPress={flow.verify}
            />
          )}
          <Button
            variant="secondary"
            label={ui.text('common.cancel')}
            disabled={sending}
            onPress={flow.cancel}
          />
        </>
      }
    >
      <OutdatedMethods {...pages} />
      {!sending && (
        <ChangeProblem {...pages} notMade={ui.text('methods.question.notRemoved', { provider })} />
      )}
      {target && (
        <Fact
          icon="profile"
          title={PROVIDER_NAMES[change.method]}
          details={linkedText(ui, target, methods)}
        />
      )}
      {target?.current && (
        <Banner tone="warning" message={ui.text('methods.question.current', { provider })} />
      )}
      {target?.current === null && (
        <Banner tone="warning" message={ui.text('methods.question.currentUnknown')} />
      )}
      <AppText>{ui.text(twin ? 'methods.question.leadOne' : 'methods.question.lead', { provider })}</AppText>
      <AppText>{ui.text('methods.question.stays')}</AppText>
      <AppText>{ui.text('methods.question.newAccount')}</AppText>
      {!sending && <ProofProgress {...pages} />}
    </CustomerScreen>
  );
}
