import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { direction, errorMessage, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { cashierShops, tileView, type AssignmentLike, type TilesResponse } from './cashier-tiles';

/**
 * The cashier's shop and its program tiles (phase 03). Shop choice follows the server's active
 * assignments; starting the shift and reading the tiles are checked by the server on every call.
 * Purchase QR issuance arrives in phase 04, so tiles are not yet actionable.
 */
type Call = <T>(method: string, path: string) => Promise<T>;

type State =
  | { kind: 'loading' }
  | { kind: 'no-shops' }
  | { kind: 'choose'; shops: { id: string; name: string; retailer: string }[] }
  | { kind: 'tiles'; data: TilesResponse; canChange: boolean }
  | { kind: 'error'; message: string; retry: () => void };

export function CashierTiles({ locale, call }: { locale: Locale; call: Call }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const rtl = direction(locale) === 'rtl';
  const align = {
    textAlign: rtl ? ('right' as const) : ('left' as const),
    writingDirection: rtl ? ('rtl' as const) : ('ltr' as const),
  };
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);

  const openShop = useCallback(
    async (shopId: string, canChange: boolean) => {
      setState({ kind: 'loading' });
      try {
        await call('POST', `/v1/shops/${shopId}/shift`);
        const data = await call<TilesResponse>('GET', `/v1/shops/${shopId}/program-tiles`);
        setState({ kind: 'tiles', data, canChange });
      } catch (failure) {
        setState({
          kind: 'error',
          message: errorMessage(locale, (failure as { code?: string }).code),
          retry: () => void openShop(shopId, canChange),
        });
      }
    },
    [call, locale],
  );

  const start = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const me = await call<{ assignments: AssignmentLike[] }>('GET', '/v1/me/assignments');
      const shops = cashierShops(me.assignments);
      if (shops.length === 0) setState({ kind: 'no-shops' });
      else if (shops.length === 1) await openShop((shops[0] as { id: string }).id, false);
      else setState({ kind: 'choose', shops });
    } catch (failure) {
      setState({
        kind: 'error',
        message: errorMessage(locale, (failure as { code?: string }).code),
        retry: () => void start(),
      });
    }
  }, [call, locale, openShop]);

  useEffect(() => {
    void start();
  }, [start]);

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
          {state.message}
        </Text>
        <Pressable accessibilityRole="button" onPress={state.retry} style={styles.secondary}>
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
            onPress={() => void openShop(shop.id, true)}
            style={styles.choice}
          >
            <Text style={[styles.label, align]}>{shop.name}</Text>
            <Text style={[styles.muted, align]}>{shop.retailer}</Text>
          </Pressable>
        ))}
      </View>
    );
  }

  const tiles = state.data.tiles.map((tile) => tileView(tile, locale));
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={[styles.title, align]}>
        {text('tiles.title', { shop: state.data.shop.name })}
      </Text>
      {tiles.length === 0 ? (
        <Text style={[styles.muted, align]}>{text('tiles.empty')}</Text>
      ) : (
        tiles.map((tile) => (
          <View
            key={tile.key}
            accessible
            accessibilityLabel={`${tile.title}. ${tile.status}. ${tile.earning}. ${tile.input ? `${tile.input}. ` : ''}${tile.reward}`}
            accessibilityState={{ disabled: !tile.enabled }}
            style={[styles.tile, !tile.enabled && styles.tileDisabled]}
          >
            <View style={[styles.tileHead, rtl && styles.reverse]}>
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
          </View>
        ))
      )}
      <Text style={[styles.muted, align]}>{text('tiles.later')}</Text>
      {state.canChange && (
        <Pressable accessibilityRole="button" onPress={() => void start()} style={styles.secondary}>
          <Text style={styles.secondaryText}>{text('tiles.changeShop')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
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
  reverse: { flexDirection: 'row-reverse' },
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
