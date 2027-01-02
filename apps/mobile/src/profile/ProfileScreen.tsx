import { StyleSheet, View } from 'react-native';
import { useSession } from '../AppScreen';
import { Page, type ViewProps } from '../customer-page';
import { AppText, Button, IconButton, ListRow } from '../ui';
import { space } from '../ui/theme';

/**
 * CUS-01-069, *Your profile*: the way to everything about the customer's own account (owner decision 73). Only rows
 * that lead somewhere. Reports and notices are not drawn by Astra and were added by the owner (C4-D03). It reads
 * nothing: each page asks for what it shows when it is opened.
 */
export function ProfileScreen({
  flow,
  state,
  ui,
  unconfirmed,
}: ViewProps & {
  /** A change of the messages from shops has no answer yet (decision 80, C5-D08). */
  unconfirmed: boolean;
}) {
  const name = useSession()?.name;
  const kind = ui.text('profile.personal');
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('profile.title')}
      trailing={<IconButton icon="clock" label={ui.text('record.list.title')} onPress={flow.openHistory} />}
      actions={<Button label={ui.text('signIn.signOut')} onPress={() => flow.selectTab('signOut')} />}
    >
      <AppText tone="muted">{name ? `${ui.name(name)} · ${kind}` : kind}</AppText>
      <View style={styles.rows}>
        <ListRow icon="profile" title={ui.text('profile.access')} onPress={() => flow.selectTab('access')} />
        <ListRow icon="book" title={ui.text('language.title')} onPress={() => flow.selectTab('language')} />
        <ListRow
          icon="store"
          title={ui.text('profile.messages')}
          supporting={unconfirmed ? ui.text('messages.profile.unconfirmed') : undefined}
          attention={unconfirmed}
          onPress={() => flow.selectTab('preferences')}
        />
        <ListRow icon="list" title={ui.text('profile.privacy')} onPress={() => flow.selectTab('privacy')} />
        <ListRow
          icon="receipt"
          title={ui.text('report.list.title')}
          onPress={() => flow.selectTab('reports')}
        />
        <ListRow icon="bell" title={ui.text('notices.title')} onPress={() => flow.openNotices('profile')} />
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({ rows: { gap: space[2] } });
