import { StyleSheet, View } from 'react-native';
import { CustomerScreen } from '../AppScreen';
import type { Ui } from '../customer-page';
import type { BrandRow, PreferencesState } from '../preferences-flow';
import { AppText, Banner, Button, ErrorState, ListRow, LoadingRows } from '../ui';
import { space } from '../ui/theme';
import {
  ChangeMessage,
  OutdatedPreferences,
  preferenceError,
  type PreferencesPageProps,
} from './PreferenceMessages';

/** What is saved for the brand, or that a change of it is still open. */
function brandState(ui: Ui, brand: BrandRow, pending: PreferencesState['pending']) {
  if (pending?.command.brandId === brand.brandId)
    return ui.text(pending.status === 'sending' ? 'prefs.saving' : 'messages.row.unconfirmed');
  const marketing = brand.brandMuted
    ? ui.text(brand.consented ? 'messages.row.mutedOn' : 'messages.row.mutedOff')
    : ui.text(brand.consented ? 'prefs.consent.on' : 'prefs.consent.off');
  const count = brand.programs.filter(({ muted }) => muted).length;
  return count === 0 ? marketing : `${marketing} · ${ui.text('messages.row.programs', { count })}`;
}

/**
 * CUS-06-080, *Messages from shops* (decision 80, C5-D02): each brand with its state, and the way to its page. Nothing
 * is changed here, because there is no consent for all shops (R29).
 */
export function BrandListScreen({
  front,
  onBack,
  ...page
}: PreferencesPageProps & { front: boolean; onBack: () => void }) {
  const { ui, flow, state } = page;
  const { brands, status, pending, moreError } = state;
  return (
    <CustomerScreen
      locale={ui.locale}
      title={ui.text('profile.messages')}
      back={{ onPress: onBack }}
      rows={{
        data: brands,
        keyOf: (brand) => brand.brandId,
        render: (brand) => (
          <ListRow
            icon="store"
            title={ui.name(brand.brandName)}
            supporting={brandState(ui, brand, pending)}
            attention={pending?.command.brandId === brand.brandId}
            onPress={() => flow.openBrand(brand.brandId)}
          />
        ),
        footer: (
          <View style={styles.footer}>
            {moreError && (
              <Banner
                tone="error"
                message={ui.text('messages.more.failed', { reason: preferenceError(ui, moreError) })}
              />
            )}
            {state.nextCursor && (
              <Button
                variant="secondary"
                label={ui.text(moreError ? 'signIn.retry' : 'prefs.more')}
                name={moreError ? `${ui.text('signIn.retry')}, ${ui.text('prefs.more')}` : undefined}
                busy={state.loadingMore}
                busyLabel={ui.text('list.loading')}
                disabled={status === 'loading'}
                onPress={() => void flow.more()}
              />
            )}
            <ListRow icon="bell" title={ui.text('messages.device.row')} onPress={flow.openDevice} />
          </View>
        ),
      }}
    >
      <AppText tone="muted">{ui.text('messages.lead')}</AppText>
      {/* Under another page nothing is announced, and nothing moves the place where the list was left. */}
      {front && <OutdatedPreferences {...page} />}
      {front && <ChangeMessage {...page} />}
      {brands.length === 0 && status === 'loading' && (
        <LoadingRows label={ui.text('prefs.loading')} rows={3} />
      )}
      {brands.length === 0 && status === 'failed' && (
        <ErrorState
          message={preferenceError(ui, state.error ?? {})}
          retryLabel={ui.text('signIn.retry')}
          onRetry={() => void flow.load()}
        />
      )}
      {brands.length === 0 && status === 'ready' && <AppText>{ui.text('prefs.empty')}</AppText>}
    </CustomerScreen>
  );
}

const styles = StyleSheet.create({ footer: { gap: space[4] } });
