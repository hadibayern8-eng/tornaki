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
 *   the server's own rule (`isPastProgram`). Nothing is decided by the phone's clock.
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
  list?: Dated<CardList>;
}

/** The later of two answers about the same thing. */
const later = <T>(known: Dated<T> | undefined, value: T, sent: number): Dated<T> =>
  known && known.sent > sent ? known : { sent, value };

const listOf = (status: ProgramCardView['status'], reward: RewardSummary | null): CardList =>
  isPastProgram(status, reward) ? 'past' : 'wallet';

export function createCardLists() {
  const records = new Map<string, Known>();

  function learn(
    programId: string,
    sent: number,
    { program, reward, list }: { program?: ProgramCardView; reward: RewardSummary | null; list: CardList },
  ) {
    const known = records.get(programId) ?? {};
    records.set(programId, {
      program: program ? later(known.program, program, sent) : known.program,
      reward: later(known.reward, reward, sent),
      list: later(known.list, list, sent),
    });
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

  /** Both lists as they are now known, and those that lack one of `programIds` that belongs in them. */
  function settled(lists: Lists, programIds: string[]): Lists & { missing: CardList[] } {
    const wallet = drawn('wallet', lists.wallet.items);
    const past = drawn('past', lists.past.items);
    const missing = programIds.flatMap((id) => {
      const list = records.get(id)?.list?.value;
      const left = list === 'past' ? lists.wallet : lists.past;
      const joined = list === 'past' ? past : wallet;
      const moved = left.items.some((item) => item.id === id) && !joined.items.some((item) => item.id === id);
      return list && moved ? [list] : [];
    });
    return { wallet, past, missing: [...new Set(missing)] };
  }

  return {
    /** The reward of a program as last read. */
    rewardOf: (programId: string) => records.get(programId)?.reward?.value ?? null,
    /** A page of `list`, asked for at `sent`: the first one replaces what was shown (`fresh`). */
    page(lists: Lists, list: CardList, page: ListedCards, { fresh, sent }: { fresh: boolean; sent: number }) {
      const rewards = new Map(page.rewards.map((reward) => [reward.programId, reward]));
      for (const program of page.items)
        learn(program.id, sent, { program, reward: rewards.get(program.id) ?? null, list });
      const items = [...(fresh ? [] : lists[list].items), ...page.items];
      return settled(
        { ...lists, [list]: { ...lists[list], items } },
        page.items.map(({ id }) => id),
      );
    },
    /** A program read alone, with its reward if one was earned. */
    program(lists: Lists, program: ProgramCardView, reward: RewardSummary | null, sent: number) {
      learn(program.id, sent, { program, reward, list: listOf(program.status, reward) });
      return settled(lists, [program.id]);
    },
    /** A reward read alone: it says where its program belongs, whatever the program's own status. */
    reward(lists: Lists, reward: RewardSummary, sent: number) {
      learn(reward.programId, sent, { reward, list: listOf('active', reward) });
      return settled(lists, [reward.programId]);
    },
  };
}
