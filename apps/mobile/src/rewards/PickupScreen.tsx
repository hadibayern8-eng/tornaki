import { Page, type ViewProps } from '../customer-page';
import { AppText } from '../ui';
import { ShopRow } from '../wallet/ShopsScreen';

/** Every shop where one reward can be collected, as they came with it. */
export function PickupScreen({ flow, state, ui }: ViewProps) {
  const reward = state.reward?.status === 'ready' ? state.reward.value : null;
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('pickup.shops')}
      heading="display"
      rows={{
        data: reward?.shops ?? [],
        keyOf: (shop) => shop.id,
        render: (shop) => <ShopRow name={shop.name} />,
      }}
    >
      {reward && <AppText tone="muted">{reward.programName}</AppText>}
    </Page>
  );
}
