import { Failed, ListFooter, Loading, Page, type ViewProps } from '../customer-page';
import { AppText, Button, ListRow } from '../ui';
import { pastText } from './program-text';
import { StaleWarning, listEnd } from './StaleWarning';

/** Programs with nothing left to earn or collect: their badges and unfinished cards (CUS-05-022). */
export function PastScreen({ flow, state, ui }: ViewProps) {
  const { past } = state;
  const rewards = new Map(past.rewards.map((reward) => [reward.programId, reward]));
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('past.title')}
      heading="display"
      rows={{
        data: past.items,
        keyOf: (program) => program.id,
        render: (program) => {
          const reward = rewards.get(program.id);
          return (
            <ListRow
              icon="gift"
              title={pastText(program, reward, ui)}
              supporting={[
                ui.name(program.name),
                ui.name(program.brand),
                ui.day(reward?.collectedAt ?? reward?.deadline ?? program.endsAt, program.timeZone),
              ].join(' · ')}
              onPress={() => void flow.openProgram(program.id)}
            />
          );
        },
        footer: past.loaded && (
          <ListFooter
            ui={ui}
            list={listEnd(past)}
            onMore={() => void flow.morePast()}
            onRetry={() => void flow.retryList('past')}
          />
        ),
      }}
      actions={<Button label={ui.text('past.history')} onPress={flow.openHistory} />}
    >
      {past.stale && (
        <StaleWarning
          ui={ui}
          error={past.error ?? {}}
          busy={past.loading}
          onRetry={() => void flow.retryList('past')}
        />
      )}
      <AppText tone="muted">{ui.text('past.body')}</AppText>
      {!past.loaded &&
        (past.error ? (
          <Failed ui={ui} error={past.error} onRetry={() => void flow.retryList('past')} />
        ) : (
          <Loading ui={ui} label="list.loading" />
        ))}
      {past.loaded && past.items.length === 0 && !past.nextCursor && (
        <AppText>{ui.text('past.empty')}</AppText>
      )}
    </Page>
  );
}
