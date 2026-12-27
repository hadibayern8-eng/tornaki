import { StyleSheet, View } from 'react-native';
import { ListFooter, Page, type ViewProps } from '../customer-page';
import { AppText, Icon } from '../ui';
import { color, radius, size, space } from '../ui/theme';

/** Every shop where a program counts, page by page. */
export function ShopsScreen({ flow, state, ui }: ViewProps) {
  const { shops, program } = state;
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('program.shops')}
      heading="display"
      rows={{
        data: shops.items,
        keyOf: (shop) => shop.id,
        render: (shop) => <ShopRow name={shop.name} />,
        footer: (
          <ListFooter
            ui={ui}
            list={shops}
            onMore={() => void flow.moreShops()}
            onRetry={() => void flow.moreShops()}
          />
        ),
      }}
    >
      {program?.status === 'ready' && <AppText tone="muted">{program.value.program.name}</AppText>}
    </Page>
  );
}

export function ShopRow({ name }: { name: string }) {
  return (
    <View style={styles.shop}>
      <Icon name="pin" />
      <AppText style={styles.name}>{name}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  shop: {
    minHeight: size.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingHorizontal: space[4],
    paddingVertical: space[2],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  name: { flex: 1 },
});
