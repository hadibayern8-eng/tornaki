import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { type Locale } from '@tornaki/i18n';
import { StaffScreen } from './AppScreen';
import { createCashierFlow } from './cashier-flow';
import { commonZone } from './cashier-tiles';
import {
  createCheckoutFlow,
  type CheckoutCall,
  type CheckoutFlow,
  type CheckoutState,
  type SentCommand,
  type TillProgram,
} from './checkout-flow';
import { createCollectionFlow, type CollectionFlow } from './collection-flow';
import { CollectionScreen } from './CollectionScreen';
import { CheckoutScreen } from './CheckoutScreen';
import { customerUi } from './customer-ui';
import { describeError } from './error-info';
import { PlaceProvider } from './till/ShopBar';
import { TilesLoading, TilesScreen } from './till/TilesScreen';
import { EmptyState, ErrorState, ListRow } from './ui';

/**
 * The cashier's shop and what is done there (phases 03 to 05; owner decision 89). Shop choice follows the
 * server's active assignments; starting the shift and reading the tiles are checked by the server on every call.
 * One checkout and one collection flow per shop shown, closed when the shop changes or the panel closes
 * (sign-out). They belong to the shop, not to its tiles: reading those again never touches an open sale.
 *
 * The operational state lives in one flow per mount (cashier-flow.ts); `locale` only selects how
 * it reads. The sign-in screen mounts a new panel for each signed-in session.
 */
export function CashierTiles({ locale, call }: { locale: Locale; call: CheckoutCall }) {
  /** What may be under way at the shop: while any is, its tiles stay as they are. */
  const work = useRef<{ checkout?: CheckoutFlow | null; collection?: CollectionFlow | null }>({});
  const [flow] = useState(() =>
    createCashierFlow(call, undefined, {
      idle: () =>
        [work.current.checkout, work.current.collection].every(
          (one) => !one || one.getState().kind === 'closed',
        ),
    }),
  );
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const shopId = state.kind === 'tiles' ? state.data.shop.id : null;
  const [checkout, setCheckout] = useState<CheckoutFlow | null>(null);
  // One for every shop opened in this signed-in panel: a shop change keeps an unanswered payment's identity.
  const [unresolved] = useState(() => new Map<string, SentCommand>());
  useEffect(() => {
    if (!shopId) {
      setCheckout(null);
      return;
    }
    const created = createCheckoutFlow({
      call,
      shopId,
      programs: () => {
        const now = flow.getState();
        return now.kind !== 'tiles'
          ? []
          : now.data.tiles.flatMap(({ status, programId, input }): TillProgram[] =>
              status === 'available' && input ? [{ programId, input }] : [],
            );
      },
      onOutdated: flow.markOutdated,
      locale: () => localeRef.current,
      unresolved,
    });
    work.current.checkout = created;
    setCheckout(created);
    return () => {
      work.current.checkout = null;
      created.close();
    };
  }, [call, flow, shopId, unresolved]);
  const checkoutState = useSyncExternalStore(
    checkout?.subscribe ?? noopSubscribe,
    checkout?.getState ?? closedCheckout,
  );
  // Phase 05: reward collection at this shop, one flow per shop shown (closed with the panel).
  const [collection, setCollection] = useState<CollectionFlow | null>(null);
  useEffect(() => {
    if (!shopId) {
      setCollection(null);
      return;
    }
    const created = createCollectionFlow({ call, shopId });
    work.current.collection = created;
    setCollection(created);
    return () => {
      work.current.collection = null;
      created.dispose();
    };
  }, [call, shopId]);
  const collectionState = useSyncExternalStore(
    collection?.subscribe ?? noopSubscribe,
    collection?.getState ?? closedState,
  );
  const ui = customerUi(locale);

  useEffect(() => {
    void flow.start();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void flow.foreground();
    });
    return () => {
      subscription.remove();
      flow.close();
    };
  }, [flow]);
  const idle = checkoutState.kind === 'closed' && collectionState.kind === 'closed';
  useEffect(() => {
    if (idle) void flow.returned();
  }, [flow, idle]);

  if (state.kind === 'loading') return <TilesLoading ui={ui} />;
  if (state.kind === 'no-shops') {
    return (
      <StaffScreen key="no-shops" locale={locale}>
        <EmptyState title={ui.text('tiles.noShops')} body={ui.text('till.noShops.body')} />
      </StaffScreen>
    );
  }
  if (state.kind === 'error') {
    return (
      <StaffScreen key="error" locale={locale}>
        <ErrorState
          message={describeError(locale, state.error)}
          retryLabel={ui.text('tiles.retry')}
          onRetry={() => void flow.retry()}
        />
      </StaffScreen>
    );
  }
  if (state.kind === 'choose') {
    return (
      <StaffScreen key="choose" locale={locale} title={ui.text('tiles.chooseShop')}>
        {state.shops.map((shop) => (
          <ListRow
            key={shop.id}
            icon="store"
            title={ui.name(shop.name)}
            supporting={`${ui.name(shop.retailer)} · ${ui.text(`staff.role.${shop.role}`)}`}
            onPress={() => void flow.openShop(shop.id, true)}
          />
        ))}
      </StaffScreen>
    );
  }

  const { shop, tiles } = state.data;
  return (
    <PlaceProvider value={{ shop: ui.name(shop.name), role: state.role }}>
      {collection && collectionState.kind !== 'closed' ? (
        <CollectionScreen flow={collection} locale={locale} timeZone={commonZone(tiles)} />
      ) : checkout && checkoutState.kind !== 'closed' ? (
        <CheckoutScreen flow={checkout} locale={locale} tiles={tiles} />
      ) : (
        <TilesScreen
          state={state}
          last={checkoutState.kind === 'closed' ? checkoutState.last : undefined}
          ui={ui}
          onProgram={(programId) => checkout?.open(programId)}
          onVerify={() => collection?.open()}
          onRefresh={() => void flow.refresh()}
          onParked={() => void checkout?.openParked()}
          onShiftClose={() => void checkout?.openReconciliation()}
          onChangeShop={() => void flow.start()}
          onOpenLast={(saleId) => void checkout?.show(saleId)}
        />
      )}
    </PlaceProvider>
  );
}

const noopSubscribe = () => () => undefined;
// One stable snapshot: useSyncExternalStore needs the same object on every read, or it re-renders
// without end (found on the Android emulator, phase 04).
const CLOSED = { kind: 'closed' } as const;
const closedState = () => CLOSED;
const closedCheckout = (): CheckoutState => CLOSED;
