import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { t, type Locale, type MessageKey } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { StaffScreen } from './AppScreen';
import { createCashierFlow } from './cashier-flow';
import { createCheckoutFlow, type CheckoutCall, type CheckoutFlow, type SentCommand } from './checkout-flow';
import { createCollectionFlow, type CollectionFlow } from './collection-flow';
import { CollectionScreen } from './CollectionScreen';
import { CheckoutScreen } from './CheckoutScreen';
import { tileView } from './cashier-tiles';
import { describeError } from './error-info';
import { startAligned } from './text-direction';
import { AppText, Button, ErrorState, ListRow, LoadingState } from './ui';

/**
 * The cashier's shop and its program tiles (phase 03). Shop choice follows the server's active
 * assignments; starting the shift and reading the tiles are checked by the server on every call.
 * Phase 04: an available tile opens the purchase (checkout-flow.ts, CheckoutScreen.tsx); one
 * checkout flow per shop shown, closed when the shop changes or the panel closes (sign-out).
 *
 * The operational state lives in one flow per mount (cashier-flow.ts); `locale` only selects how
 * it reads. The sign-in screen mounts a new panel for each signed-in session.
 */
export function CashierTiles({ locale, call }: { locale: Locale; call: CheckoutCall }) {
  const [flow] = useState(() => createCashierFlow(call));
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const shopId = state.kind === 'tiles' ? state.data.shop.id : null;
  const tiles = state.kind === 'tiles' ? state.data.tiles : null;
  const [checkout, setCheckout] = useState<CheckoutFlow | null>(null);
  // One for every shop opened in this signed-in panel: a shop change keeps an unanswered payment's identity.
  const [unresolved] = useState(() => new Map<string, SentCommand>());
  useEffect(() => {
    if (!shopId || !tiles) {
      setCheckout(null);
      return;
    }
    const created = createCheckoutFlow({
      call,
      shopId,
      programs: tiles
        .filter((tile) => tile.status === 'available' && tile.input)
        .map((tile) => ({ programId: tile.programId, input: tile.input as NonNullable<typeof tile.input> })),
      locale: () => localeRef.current,
      unresolved,
    });
    setCheckout(created);
    return created.close;
  }, [call, shopId, tiles, unresolved]);
  const checkoutState = useSyncExternalStore(
    checkout?.subscribe ?? noopSubscribe,
    checkout?.getState ?? closedState,
  );
  // Phase 05: reward collection at this shop, one flow per shop shown (closed with the panel).
  const [collection, setCollection] = useState<CollectionFlow | null>(null);
  useEffect(() => {
    if (!shopId) {
      setCollection(null);
      return;
    }
    const created = createCollectionFlow({ call, shopId });
    setCollection(created);
    return created.dispose;
  }, [call, shopId]);
  const collectionState = useSyncExternalStore(
    collection?.subscribe ?? noopSubscribe,
    collection?.getState ?? closedState,
  );
  const align = startAligned(locale);
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);

  useEffect(() => {
    void flow.start();
    return flow.close;
  }, [flow]);

  if (state.kind === 'loading') {
    return (
      <StaffScreen key="loading" locale={locale}>
        <LoadingState label={text('tiles.loading')} />
      </StaffScreen>
    );
  }
  if (state.kind === 'no-shops') {
    return (
      <StaffScreen key="no-shops" locale={locale}>
        <AppText tone="muted">{text('tiles.noShops')}</AppText>
      </StaffScreen>
    );
  }
  if (state.kind === 'error') {
    return (
      <StaffScreen key="error" locale={locale}>
        <ErrorState
          message={describeError(locale, state.error)}
          retryLabel={text('tiles.retry')}
          onRetry={() => void flow.retry()}
        />
      </StaffScreen>
    );
  }
  if (state.kind === 'choose') {
    return (
      <StaffScreen key="choose" locale={locale} title={text('tiles.chooseShop')}>
        {state.shops.map((shop) => (
          <ListRow
            key={shop.id}
            icon="store"
            title={shop.name}
            supporting={shop.retailer}
            onPress={() => void flow.openShop(shop.id, true)}
          />
        ))}
      </StaffScreen>
    );
  }

  const shopName = state.data.shop.name;
  if (collection && collectionState.kind !== 'closed') {
    const open = collectionState.kind === 'entry' ? collectionState.programId : null;
    const zone =
      state.data.tiles.find((tile) => tile.programId === open)?.timeZone ??
      state.data.tiles[0]?.timeZone ??
      'UTC';
    return <CollectionScreen flow={collection} locale={locale} timeZone={zone} shopName={shopName} />;
  }
  if (checkout && checkoutState.kind !== 'closed') {
    return <CheckoutScreen flow={checkout} locale={locale} tiles={state.data.tiles} shopName={shopName} />;
  }
  const views = state.data.tiles.map((tile) => tileView(tile, locale));
  return (
    <StaffScreen
      key="tiles"
      locale={locale}
      title={text('tiles.title', { shop: shopName })}
      actions={
        <>
          {checkout && (
            <Button
              variant="secondary"
              label={text('checkout.parked.title')}
              onPress={() => void checkout.openParked()}
            />
          )}
          {checkout && state.canReconcile && (
            <Button
              variant="secondary"
              label={text('reconcile.title')}
              onPress={() => void checkout.openReconciliation()}
            />
          )}
          {state.canChange && (
            <Button variant="secondary" label={text('tiles.changeShop')} onPress={() => void flow.start()} />
          )}
        </>
      }
    >
      {views.length === 0 ? (
        <AppText tone="muted">{text('tiles.empty')}</AppText>
      ) : (
        views.map((tile) => (
          <View
            key={tile.key}
            accessible
            accessibilityLabel={`${tile.title}. ${tile.status}. ${tile.earning}. ${tile.input ? `${tile.input}. ` : ''}${tile.reward}`}
            accessibilityState={{ disabled: !tile.enabled }}
            style={[styles.tile, !tile.enabled && styles.tileDisabled]}
          >
            <View style={styles.tileHead}>
              <Text style={styles.glyph}>{tile.glyph}</Text>
              <Text style={[styles.tileTitle, align]}>{tile.title}</Text>
            </View>
            <Text
              style={[
                styles.badge,
                tile.tone === 'success'
                  ? styles.success
                  : tile.tone === 'error'
                    ? styles.error
                    : styles.neutral,
                align,
              ]}
            >
              {tile.status}
            </Text>
            <Text style={[styles.body, align]}>{tile.earning}</Text>
            {tile.input && <Text style={[styles.muted, align]}>{tile.input}</Text>}
            <Text style={[styles.body, align]}>{tile.reward}</Text>
            {tile.exclusive && <Text style={[styles.muted, align]}>{tile.exclusive}</Text>}
            <Text style={[styles.muted, align]}>{tile.endsAt}</Text>
            {tile.enabled && checkout && (
              <Button
                label={text('checkout.new')}
                name={`${text('checkout.new')}: ${tile.title}`}
                onPress={() => checkout.open(tile.key)}
              />
            )}
            {/* Collection-only access survives a freeze (I6): frozen tiles still verify reward codes. */}
            {collection && tile.tone !== 'muted' && (
              <Button
                variant="secondary"
                label={text('cashierReward.verify')}
                name={`${text('cashierReward.verify')}: ${tile.title}`}
                onPress={() => collection.open(tile.key)}
              />
            )}
          </View>
        ))
      )}
    </StaffScreen>
  );
}

const noopSubscribe = () => () => undefined;
// One stable snapshot: useSyncExternalStore needs the same object on every read, or it re-renders
// without end (found on the Android emulator, phase 04).
const CLOSED = { kind: 'closed' } as const;
const closedState = () => CLOSED;

const styles = StyleSheet.create({
  body: { fontSize: 15, color: roles['text.primary'] },
  muted: { fontSize: 14, color: roles['text.muted'] },
  tile: {
    borderWidth: 1,
    borderColor: roles['border.decorative'],
    borderRadius: 12,
    padding: 12,
    gap: 6,
    backgroundColor: roles['surface.card'],
  },
  tileDisabled: { backgroundColor: roles['control.disabled'] },
  tileHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  glyph: { fontSize: 22, color: roles['action.primary.background'] },
  tileTitle: { flex: 1, fontSize: 17, fontWeight: '700', color: roles['action.primary.background'] },
  badge: {
    alignSelf: 'flex-start',
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  success: { color: roles['status.success.text'], backgroundColor: roles['status.success.background'] },
  error: { color: roles['status.error.text'], backgroundColor: roles['status.error.background'] },
  neutral: { color: roles['control.disabled.text'], backgroundColor: roles['control.disabled'] },
});
