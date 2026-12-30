import { CustomerScreen } from '../AppScreen';
import { failureText } from '../failure-text';
import { AppText, Banner, Button, DeliberateButton, ErrorState, LoadingRows } from '../ui';
import type { MethodsPageProps } from './AccountAccessPages';
import { isUpToDate } from './account-access';
import { OutdatedMethods, providerName } from './MethodsMessages';

/**
 * CUS-01-011, *Link a sign-in method*: the providers this account has no sign-in with yet, and only where they can be
 * asked. Choosing one begins the control check and adds nothing.
 */
export function LinkMethodPage(pages: MethodsPageProps) {
  const { ui, flow, state, access, onBack } = pages;
  const { offer } = state;
  const choices = flow.choices();
  return (
    <CustomerScreen
      locale={ui.locale}
      title={ui.text('methods.add.title')}
      back={{ onPress: onBack }}
      actions={
        <>
          {offer === 'open' &&
            choices.map((method, index) => (
              // The first stands where *Link a method* was pressed.
              <DeliberateButton
                key={method}
                variant={index === 0 ? 'primary' : 'secondary'}
                label={ui.text('methods.add.provider', { provider: providerName(ui, method) })}
                disabled={!isUpToDate(access)}
                onPress={() => flow.add(method)}
              />
            ))}
          <Button variant="secondary" label={ui.text('common.cancel')} onPress={flow.cancel} />
        </>
      }
    >
      <AppText tone="muted">{ui.text('methods.add.lead')}</AppText>
      <OutdatedMethods {...pages} />
      {choices.length === 0 ? (
        <Banner tone="info" message={ui.text('methods.add.none')} />
      ) : (
        <>
          {offer === 'loading' && <LoadingRows label={ui.text('signIn.loading')} rows={2} />}
          {offer === 'unavailable' && <Banner tone="info" message={ui.text('methods.add.unavailable')} />}
          {typeof offer === 'object' && (
            <ErrorState
              message={failureText(ui.locale, offer)}
              retryLabel={ui.text('signIn.retry')}
              onRetry={() => void flow.readOffer()}
            />
          )}
        </>
      )}
    </CustomerScreen>
  );
}
