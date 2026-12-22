import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { t, type Locale, type MessageKey } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { createCashierFlow } from './cashier-flow';
import { createCheckoutFlow, type CheckoutCall, type CheckoutFlow } from './checkout-flow';
import { createCollectionFlow, type CollectionFlow } from './collection-flow';
import { CollectionScreen } from './CollectionScreen';
import { CheckoutScreen } from './CheckoutScreen';
import { tileView } from './cashier-tiles';
import { describeError } from './error-info';
import { startAligned } from './text-direction';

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
    });
    setCheckout(created);
    return created.close;
  }, [call, shopId, tiles]);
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
  // The sign-in column sets the layout direction; rows and text follow it (text-direction.ts).
  const align = startAligned(locale);
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);

  useEffect(() => {
    void flow.start();
    return flow.close;
  }, [flow]);

  if (state.kind === 'loading') {
    return (
      <View style={styles.panel} accessibilityLiveRegion="polite">
        <ActivityIndicator color={roles['action.primary.background']} />
        <Text style={[styles.muted, align]}>{text('tiles.loading')}</Text>
      </View>
    );
  }
  if (state.kind === 'no-shops') {
    return (
      <View style={styles.panel}>
        <Text style={[styles.muted, align]}>{text('tiles.noShops')}</Text>
      </View>
    );
  }
  if (state.kind === 'error') {
    return (
      <View style={styles.panel}>
        <Text accessibilityRole="alert" style={[styles.alert, align]}>
          {describeError(locale, state.error)}
        </Text>
        <Pressable accessibilityRole="button" onPress={() => void flow.retry()} style={styles.secondary}>
          <Text style={styles.secondaryText}>{text('tiles.retry')}</Text>
        </Pressable>
      </View>
    );
  }
  if (state.kind === 'choose') {
    return (
      <View style={styles.panel}>
        <Text accessibilityRole="header" style={[styles.title, align]}>
          {text('tiles.chooseShop')}
        </Text>
        {state.shops.map((shop) => (
          <Pressable
            key={shop.id}
            accessibilityRole="button"
            onPress={() => void flow.openShop(shop.id, true)}
            style={styles.choice}
          >
            <Text style={[styles.label, align]}>{shop.name}</Text>
            <Text style={[styles.muted, align]}>{shop.retailer}</Text>
          </Pressable>
        ))}
      </View>
    );
  }

  if (collection && collectionState.kind !== 'closed') {
    const open = collectionState.kind === 'entry' ? collectionState.programId : null;
    const zone =
      state.data.tiles.find((tile) => tile.programId === open)?.timeZone ??
      state.data.tiles[0]?.timeZone ??
      'UTC';
    return <CollectionScreen flow={collection} locale={locale} timeZone={zone} />;
  }
  if (checkout && checkoutState.kind !== 'closed') {
    return <CheckoutScreen flow={checkout} locale={locale} tiles={state.data.tiles} />;
  }
  const views = state.data.tiles.map((tile) => tileView(tile, locale));
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={[styles.title, align]}>
        {text('tiles.title', { shop: state.data.shop.name })}
      </Text>
      {views.length === 0 ? (
        <Text style={[styles.muted, align]}>{text('tiles.empty')}</Text>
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
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${text('checkout.new')}: ${tile.title}`}
                onPress={() => checkout.open(tile.key)}
                style={styles.primary}
              >
                <Text style={styles.primaryText}>{text('checkout.new')}</Text>
              </Pressable>
            )}
            {/* Collection-only access survives a freeze (I6): frozen tiles still verify reward codes. */}
            {collection && tile.tone !== 'muted' && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${text('cashierReward.verify')}: ${tile.title}`}
                onPress={() => collection.open(tile.key)}
                style={styles.secondary}
              >
                <Text style={styles.secondaryText}>{text('cashierReward.verify')}</Text>
              </Pressable>
            )}
          </View>
        ))
      )}
      {checkout && (
        <Pressable
          accessibilityRole="button"
          onPress={() => void checkout.openParked()}
          style={styles.secondary}
        >
          <Text style={styles.secondaryText}>{text('checkout.parked.title')}</Text>
        </Pressable>
      )}
      {checkout && state.canReconcile && (
        <Pressable
          accessibilityRole="button"
          onPress={() => void checkout.openReconciliation()}
          style={styles.secondary}
        >
          <Text style={styles.secondaryText}>{text('reconcile.title')}</Text>
        </Pressable>
      )}
      {state.canChange && (
        <Pressable accessibilityRole="button" onPress={() => void flow.start()} style={styles.secondary}>
          <Text style={styles.secondaryText}>{text('tiles.changeShop')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const noopSubscribe = () => () => undefined;
// One stable snapshot: useSyncExternalStore needs the same object on every read, or it re-renders
// without end (found on the Android emulator, phase 04).
const CLOSED = { kind: 'closed' } as const;
const closedState = () => CLOSED;

const styles = StyleSheet.create({
  primary: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: roles['action.primary.background'],
  },
  primaryText: { color: roles['action.primary.text'], fontSize: 16, fontWeight: '700' },
  panel: {
    backgroundColor: roles['surface.card'],
    borderColor: roles['border.decorative'],
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    gap: 12,
    marginTop: 16,
  },
  title: { fontSize: 20, fontWeight: '700', color: roles['text.primary'] },
  label: { fontSize: 16, fontWeight: '600', color: roles['text.primary'] },
  body: { fontSize: 15, color: roles['text.primary'] },
  muted: { fontSize: 14, color: roles['text.muted'] },
  alert: {
    color: roles['status.error.text'],
    backgroundColor: roles['status.error.background'],
    padding: 12,
    borderRadius: 8,
  },
  choice: {
    minHeight: 56,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: roles['border.control'],
    borderRadius: 8,
    padding: 12,
  },
  tile: {
    borderWidth: 1,
    borderColor: roles['border.decorative'],
    borderRadius: 12,
    padding: 12,
    gap: 6,
    backgroundColor: roles['surface.public'],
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
  secondary: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: roles['action.secondary.border'],
  },
  secondaryText: { color: roles['action.secondary.border'], fontSize: 16, fontWeight: '600' },
});
