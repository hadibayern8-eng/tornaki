import { isPastProgram } from '@tornaki/domain/rewards';
import type { ProgramCardView, RewardSummary } from '../customer-flow';

/**
 * What the app knows about the customer's programs, and which list each is in (owner decision 66A). The
 * wallet, the past programs, a program and a reward are separate reads that can each be the newest, so
 * every answer goes through here and the two lists are drawn from the same records:
 *
 * - a record is replaced only by an answer asked for later (P05-21), field by field: a program and its
 *   reward can come from different reads;
 * - a reward belongs to its program: it appears with it, once, wherever the program is;
 * - a program is in one list. A list's answer says which; a program or a reward read alone is placed by
 *   the server's own rule (`isPastProgram`). Nothing is decided by the phone's clock;
 * - a reward is of one program for good, and a program has one reward (the database's own rule). An answer
 *   that says otherwise is not `consistent` and is not kept (owner decision 66B, C1-04). Only a reward read
 *   alone, before any answer showed it with its program, can turn out wrong: it then gives way to a list or
 *   a program, which the server reads together with the reward;
 * - whose reward it is and what is shown of it are two things. A later answer without the reward takes it off
 *   the screen, but the pair, once read together, stays known (`owned`; owner decision 66C, C1-06).
 *
 * A program that leaves a list is taken out at once, and the pages around it stay: the cursor names a
 * position the server still knows. It is never put into the other list here, because its place among
 * pages not loaded yet is unknown: that list is reported as `missing` it, to be read again when shown.
 */
export type CardList = 'wallet' | 'past';

/** The programs of a list in the server's order, with their rewards in the same order. */
export interface ListedCards {
  items: ProgramCardView[];
  rewards: RewardSummary[];
}

export interface Lists {
  wallet: ListedCards;
  past: ListedCards;
}

/** A value with the order in which its request was sent. */
interface Dated<T> {
  sent: number;
  value: T;
}
interface Known {
  program?: Dated<ProgramCardView>;
  /** `null`: the server said there is none. */
  reward?: Dated<RewardSummary | null>;
  /** The ID of its reward, once an answer showed both together: for good, whatever later answers show. */
  owned?: string;
  list?: Dated<CardList>;
  /** While the reward is known only from its own page (never `owned`): what was known before it. */
  before?: Pick<Known, 'reward' | 'list'>;
}

/** The later of two answers about the same thing. */
const later = <T>(known: Dated<T> | undefined, value: T, sent: number): Dated<T> =>
  known && known.sent > sent ? known : { sent, value };

const listOf = (status: ProgramCardView['status'], reward: RewardSummary | null): CardList =>
  isPastProgram(status, reward) ? 'past' : 'wallet';

export function createCardLists() {
  const records = new Map<string, Known>();

  /** The programs whose known reward contradicts `reward`: it is this one, or theirs is another. */
  const against = (reward: RewardSummary) =>
    [...records].filter(([programId, { owned, reward: shown }]) => {
      const known = owned ?? shown?.value?.id;
      return known !== undefined && (known === reward.id) !== (programId === reward.programId);
    });

  /** A program read with its reward, or with none. Returns the programs that lose a reward by it. */
  function learn(
    program: ProgramCardView,
    sent: number,
    { reward, list }: { reward: RewardSummary | null; list: CardList },
  ): string[] {
    const wrong = reward ? against(reward) : [];
    for (const [id, { program: card, before }] of wrong) records.set(id, { program: card, ...before });
    const known = records.get(program.id) ?? {};
    const next = later(known.reward, reward, sent);
    const owned = reward?.id ?? known.owned;
    // Still known from its own page alone, when this answer is older and has no reward.
    const before = next === known.reward && !reward ? known.before : undefined;
    records.set(program.id, {
      program: later(known.program, program, sent),
      reward: next,
      list: later(known.list, list, sent),
      ...(owned ? { owned } : {}),
      ...(before
        ? { before: { reward: later(before.reward, null, sent), list: later(before.list, list, sent) } }
        : {}),
    });
    return wrong.map(([id]) => id);
  }

  /** The list as it is now known: its programs still in it, each once, in the order they were read. */
  function drawn(list: CardList, programs: readonly { id: string }[]): ListedCards {
    const kept = [...new Set(programs.map(({ id }) => id))].flatMap((id) => {
      const known = records.get(id);
      return known?.program && known.list?.value === list ? [known] : [];
    });
    return {
      items: kept.flatMap(({ program }) => (program ? [program.value] : [])),
      rewards: kept.flatMap(({ reward }) => (reward?.value ? [reward.value] : [])),
    };
  }

  /**
   * Both lists as they are now known, and those that lack one of `programIds` that belongs in them, or one
   * `restored` to them.
   */
  function settled(
    lists: Lists,
    programIds: string[],
    restored: string[] = [],
  ): Lists & { missing: CardList[] } {
    const wallet = drawn('wallet', lists.wallet.items);
    const past = drawn('past', lists.past.items);
    const missing = [...programIds, ...restored].flatMap((id) => {
      const list = records.get(id)?.list?.value;
      const left = list === 'past' ? lists.wallet : lists.past;
      const joined = list === 'past' ? past : wallet;
      const absent = !joined.items.some((item) => item.id === id);
      const moved = restored.includes(id) || left.items.some((item) => item.id === id);
      return list && absent && moved ? [list] : [];
    });
    return { wallet, past, missing: [...new Set(missing)] };
  }

  return {
    /** The reward of a program as last read. */
    rewardOf: (programId: string) => records.get(programId)?.reward?.value ?? null,
    /**
     * Whether an answer gives its rewards to the programs they are known to be of. To be asked right before
     * the answer is kept: another one may have come since it was read. `alone`: the reward's own page, which
     * corrects nothing.
     */
    consistent: (rewards: readonly RewardSummary[], { alone = false } = {}) =>
      rewards.every((reward) => against(reward).every(([, { before }]) => !alone && before)),
    /**
     * A page of `list`, asked for at `sent`: the first one replaces what was shown (`fresh`). One read
     * without a view (`whole`) says nothing about the list, so each program is placed by the rule.
     */
    page(
      lists: Lists,
      list: CardList,
      page: ListedCards,
      { fresh, sent, whole = false }: { fresh: boolean; sent: number; whole?: boolean },
    ) {
      const rewards = new Map(page.rewards.map((reward) => [reward.programId, reward]));
      const restored = page.items.flatMap((program) => {
        const reward = rewards.get(program.id) ?? null;
        return learn(program, sent, { reward, list: whole ? listOf(program.status, reward) : list });
      });
      const items = [...(fresh ? [] : lists[list].items), ...page.items];
      return settled(
        { ...lists, [list]: { ...lists[list], items } },
        page.items.map(({ id }) => id),
        restored,
      );
    },
    /** A program read alone, with its reward if one was earned. */
    program(lists: Lists, program: ProgramCardView, reward: RewardSummary | null, sent: number) {
      const restored = learn(program, sent, { reward, list: listOf(program.status, reward) });
      return settled(lists, [program.id], restored);
    },
    /** A reward read alone: it says where its program belongs, whatever the program's own status. */
    reward(lists: Lists, reward: RewardSummary, sent: number) {
      const known = records.get(reward.programId) ?? {};
      const { before = { reward: known.reward, list: known.list }, ...now } = known;
      records.set(reward.programId, {
        ...now,
        reward: later(known.reward, reward, sent),
        list: later(known.list, listOf('active', reward), sent),
        ...(known.owned ? {} : { before }),
      });
      return settled(lists, [reward.programId]);
    },
  };
}
