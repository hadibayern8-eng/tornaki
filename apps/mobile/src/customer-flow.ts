import type { EarningRule, ReturnPolicy, SharingMode } from '@tornaki/domain/programs';
import {
  continuesWholeWallet,
  isDeletionAnswer,
  isDeletionStatus,
  isHandoverAnswer,
  isProgramDetail,
  isRewardDetail,
  isShopsPage,
  isProved,
  isWalletPage,
  readIssuedCode,
  type DeletionStatus,
} from '@tornaki/domain/rewards';
import type { HistoryRecord } from '@tornaki/domain/history';
import { noticeTarget, type NoticeRecord } from '@tornaki/domain/notices';
import {
  REPORT_TEXT_LIMIT,
  isSameReport,
  readReport,
  reportTextLength,
  type ReportRecord,
} from '@tornaki/domain/reports';
import {
  UNREADABLE,
  errorInfo,
  isLasting,
  operationOutcome,
  placeRefused,
  type ErrorInfo,
} from './error-info';
import { createHistoryFlow } from './history/history-flow';
import { createHomeReader } from './home/home-reader';
import { createNoticesFlow } from './notices/notices-flow';
import { newOperationId } from './operation-id';
import { createReportsFlow } from './reports/reports-flow';
import { REQUEST_MS, withDeadline } from './request-deadline';
import {
  countedFrom,
  readClocks,
  serverTime,
  timeLeft,
  type ClockReading,
  type IssuedCode,
  type ServerMoment,
} from './rewards/code-time';
import { createStore } from './store';
import type { CheckoutCall } from './checkout-flow';
import { createCardLists, type CardList, type Lists } from './wallet/card-lists';
import { createPageTrail, type PageTrail } from './wallet/page-trail';

/**
 * The customer's area of the app (phase 05; owner decision 51, D14 and D15; docs/decisions/0021), free
 * of React Native so it runs in unit tests. Wallet, reward record with its short code, the answer to a
 * cashier's handover report, refusal reports and their escalation, history, notices and the deletion
 * request. Everything shown is what the API answered; the server decides every state and deadline.
 *
 * - One flow per signed-in session (the screen is keyed by the session): another account never sees
 *   this one's data, and an answer for the previous account is dropped.
 * - A command is captured, when it is first sent, as one immutable operation: its key, method, path and
 *   body, and the reward, shop, complaint, review and answer it names (owner decision 53, P05-15). While
 *   its outcome is unknown (a lost or late answer, a timeout, a reset connection, any 5xx, an answer that
 *   cannot be read), that exact operation is the only one its slot can send: Try again, or the same
 *   button pressed again, on any later visit, resends it; nothing is rebuilt from the screen or the form,
 *   and a contradictory command (another answer, another report) waits until it is resolved. A definite
 *   answer, read and checked against the request (P05-16, `@tornaki/domain/rewards`), ends it; the next
 *   press is a new, intentional operation (P05-09, P05-11).
 * - A command never blocks the app: every request has a deadline; leaving its screen, or a re-read on
 *   return from the background, keeps its operation; its answer changes only its own slot, and shows
 *   on the screen and visit it belongs to, never over a newer command (P05-09, P05-15).
 * - What is shown is never older than what was shown before it (owner decision 54, P05-21). Each record
 *   on screen (a reward, a complaint, the deletion status) remembers when the request that produced it
 *   was sent; an answer sent earlier than that is dropped. A command's answer replaces the record only
 *   when no read of it started after the command was sent; otherwise the record is read again, so a
 *   late answer never undoes what a newer read showed. A command's answer changes only the screen it
 *   was sent from (a filed report opens its complaint, which is read afresh, only from its own form). A
 *   delayed short code is still shown on its reward (it cannot be shown again later), but never for a
 *   reward the screen shows as no longer available.
 * - The wallet and the past programs stay as they are while a program is read on top of them (owner
 *   decision 66): their pages have their own order, not the screen's, and a program or a reward read later
 *   brings its own card up to date, adds a reward earned since, and moves a program that ended or was
 *   collected out of the wallet (owner decision 66A, `wallet/card-lists.ts`). They are read again on return
 *   only after the app was in the background, or when a program now belongs in them.
 * - An answer about the cards is checked whole before anything of it is kept (owner decision 66A). One that
 *   cannot be used is a failed read: what was shown before stays, marked as possibly out of date. So is one
 *   that gives a known reward to another program (owner decision 66B, C1-04), also when answers in between
 *   left the reward out (owner decision 66C, C1-06).
 * - Try again on a page repeats that page from the last valid place. A place the API itself refuses is not
 *   sent again: the list is read from its start (owner decision 66B, C1-05). So is one whose page led back
 *   to earlier pages twice (owner decision 66C, C1-07, `wallet/page-trail.ts`).
 * - A reward read again stays on screen with its code (owner decision 68, C2-R01). A read that fails for a
 *   passing reason leaves both under a warning; one that says the reward is gone, or whose session is no
 *   longer good, takes both away. The code keeps its own end and is never asked for again by itself. It
 *   outlasts the pages opened from its reward (shops, terms, a report), and nothing else.
 * - A code is shown only while the time it has left is known (owner decision 68A, C2-01, `rewards/
 *   code-time.ts`). At its end it is dropped from memory, so nothing can bring it back. When the phone's
 *   clocks disagree it is hidden until a read of its reward brings the server's time.
 * - Leaving the front hides the code, and coming back does not show it (owner decision 68B, C2-03): only a
 *   read of its reward sent during the present stay in front does, whatever the clocks say. An answer to
 *   anything sent before, also a new code itself, is kept but shows no code. A read that fails leaves it
 *   hidden; one that fails while the app stayed in front changes nothing, as before.
 * - A deletion request whose outcome is unknown is never sent again by itself, by Try again or by a return to the
 *   app (owner decision 75, C4-F11). The status is read instead: a request it shows ends the doubt; none, read
 *   after the request was sent, ends it too, and the next deliberate press sends the same operation; a status that
 *   cannot be read changes nothing. The status stays on screen while it is read again, but only one that is up to
 *   date allows the request to be sent.
 * - A notice opens the one record it names, over the notices, and Back returns to them as they were left (owner
 *   decision 84, Stage C7.1). Opening only reads. The list itself belongs to `notices/notices-flow.ts`.
 * - A report read again stays on screen, as a reward does (owner decision 85, Stage C7.2). The list of reports belongs
 *   to `reports/reports-flow.ts`, and Back returns to it as it was left.
 * - The server keeps one report of a reward at a time and answers a new one with the report it has, whatever shop
 *   and text were sent. It does not say which request created it, and the phone may have repeated a request by
 *   itself. One with the shop and text sent is therefore told as being on file, and no more (`done: 'onFile'`; owner
 *   decision 87, C7-R11). One that does not match was there before a first sending (`done: 'existing'`); after a
 *   sending without an answer it says nothing about that one, which may have been recorded and decided before it
 *   (`done: 'another'`; owner decision 86, C7.2-04).
 * - The shop of a new report is chosen by the customer, unless there is only one (owner decision 85A, C7-R02). Only
 *   a shop of the reward in front can be sent.
 * - A report is escalated only from its own question (`question`). Whatever else opens, sends or reads a report
 *   sends no escalation; Try again repeats one the customer confirmed.
 * - Home is the first screen (owner decision 87, Stage C8). It shows the cards of the wallet, from the same list and
 *   never a copy; when it asks the server is decided in `home/home-reader.ts`, and what it says in
 *   `home/home-content.ts`. Back from what was opened on it returns to it as it was left. A reading of all current
 *   cards replaces a list on screen only when every page of it is there.
 * - Operations live in memory for this signed-in session only: nothing about them is stored on the
 *   device, and another account starts with none.
 * - Every list is read page by page to its end (P05-08); every visible Try again does what it says.
 */
export type Loadable<T> =
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  /** `lasting`: the server judged the request, or did not accept its session. Not a passing failure. */
  | { status: 'error'; error: ErrorInfo; lasting?: true };

export interface RewardSummary {
  id: string;
  programId: string;
  programName: string;
  description: string;
  kind: 'item' | 'discount';
  percent: number | null;
  amountMinor: number | null;
  currency: 'USD' | 'LBP' | null;
  state: 'available' | 'paused' | 'collected' | 'expired';
  earnedAt: string;
  /** The effective deadline: the later of the program's end and an individual deadline. */
  deadline: string;
  individualDeadline: string | null;
  /** Set only when an individual deadline really extends the program's end (owner decision 52, P05-10). */
  extendedUntil: string | null;
  timeZone: string;
  collectedAt: string | null;
  handoverPending: boolean;
  /** The exceptional review the customer answers; the answer names it (owner decision 52, P05-07). */
  handover: { reviewId: string; reportedAt: string; shop: string | null } | null;
  complaint: { id: string; status: string; reference: string } | null;
}

/** A program with the customer's progress, as its card shows it. */
export interface ProgramCardView {
  id: string;
  name: string;
  brand: string;
  emblem: string;
  /** The published rule (owner decision 66); an answer from before it has none. */
  earning?: EarningRule;
  balance: number;
  threshold: number;
  status: 'active' | 'ended';
  completed: boolean;
  endsAt: string;
  timeZone: string;
  reward: string;
}

export interface Shop {
  id: string;
  name: string;
}

/** One program of the wallet, with its published terms (owner decision 66). */
export interface ProgramDetail {
  program: ProgramCardView & { earning: EarningRule; returnPolicy: ReturnPolicy };
  reward: RewardSummary | null;
  description: string;
  rewardTerms: Pick<RewardSummary, 'kind' | 'description' | 'percent' | 'amountMinor' | 'currency'>;
  sharing: SharingMode;
  startsAt: string;
  /** The end first published, when the program was extended since. */
  extendedFrom: string | null;
  /** Whether a new purchase can earn now. */
  earningOpen: boolean;
  shopCount: number;
  shops: Shop[];
  nextCursor: string | null;
  serverTime: string;
}

export interface WalletView {
  programs: ProgramCardView[];
  rewards: RewardSummary[];
  nextCursor: string | null;
  serverTime: string;
}

export interface RewardDetail extends RewardSummary {
  /** Of its program, as it is now (owner decision 68); an answer from before has none of them. */
  brand?: string;
  balance?: number;
  threshold?: number;
  earning?: EarningRule;
  returnPolicy?: ReturnPolicy;
  collectedShop: string | null;
  shops: { id: string; name: string }[];
  cases: { id: string; kind: string; status: string; outcome: string | null; reason: string | null }[];
  serverTime: string;
}

/** A list read page by page: what is shown, where the next page starts, and the state of the next read. */
export interface Paged<T> {
  items: T[];
  nextCursor: string | null;
  loading: boolean;
  error: ErrorInfo | null;
  /** The first page has been read (an empty list is then really empty). */
  loaded: boolean;
  /** Shown from before a read that failed: it may have changed since. */
  stale?: boolean;
}

/** Programs with their rewards: the wallet's current ones, or the past ones. */
export type Cards = Paged<ProgramCardView> & {
  rewards: RewardSummary[];
  serverTime: string | null;
  /** The server's time in the first page of the list as it is shown, and when that page was asked for. */
  readAt?: ServerMoment;
};

/** The program shown. One read again keeps what it showed: `stale` says why that failed. */
export type ShownProgram = Loadable<ProgramDetail> & { reading?: boolean; stale?: ErrorInfo };
/** The reward shown, in the same way. */
export type ShownReward = Loadable<RewardDetail> & { reading?: boolean; stale?: ErrorInfo };
/** The report shown, in the same way. */
export type ShownReport = Loadable<ReportRecord> & { reading?: boolean; stale?: ErrorInfo };
/** The deletion request, in the same way. */
export type ShownDeletion = Loadable<DeletionStatus> & { reading?: boolean; stale?: ErrorInfo };

/** Whether what is shown of the deletion request is what the server said last, and may be acted on. */
export const isCurrent = (shown: ShownDeletion): shown is ShownDeletion & { status: 'ready' } =>
  shown.status === 'ready' && !shown.reading && !shown.stale;

/**
 * The first screens of the bar, and the pages opened from Profile (owner decision 73). Preferences are read by their
 * own flow (preferences-flow.ts), which outlives the page, and the sign-in methods by theirs, which does not
 * (profile/account-access.ts). Profile itself and the other pages without a list read nothing.
 */
export type Tab =
  | 'home'
  | 'wallet'
  | 'history'
  | 'notices'
  | 'profile'
  | 'access'
  | 'language'
  | 'preferences'
  | 'privacy'
  | 'deletion'
  | 'reports'
  | 'signOut';

/** `reward`: its terms were opened from that reward, and Back returns to it. */
interface OverList {
  programId: string;
  past: boolean;
  reward?: RewardScreen;
}
type ProgramScreen = { kind: 'program' } & OverList;
type RewardScreen = { kind: 'reward'; rewardId: string } & RewardOrigin;

/** The screens over the wallet; `past` in the way back means they were opened from the past programs. */
export type CardScreen = { kind: 'past' } | ProgramScreen | ({ kind: 'shops' } & OverList);

/** Where a reward was opened: from a program, a notice, the history or a report, or else from the tab under it. */
interface RewardOrigin {
  from?: ProgramScreen;
  notice?: true;
  history?: true;
  report?: ReportScreen;
}
/** `rewardId`: opened from that reward, not from the customer's reports, a notice or the history. */
interface ReportScreen extends RewardOrigin {
  kind: 'complaint';
  complaintId: string;
  rewardId?: string;
  /** Asking whether to escalate it, over the report itself. */
  question?: true;
}

export type Screen =
  | { kind: 'tabs' }
  | CardScreen
  | RewardScreen
  /** The shops where this reward can be collected. */
  | ({ kind: 'pickup'; rewardId: string } & RewardOrigin)
  | ({ kind: 'complaintForm'; rewardId: string } & RewardOrigin)
  | ReportScreen
  /** The receipt of the deletion request, opened from a notice. Nothing can be sent from it. */
  | { kind: 'receipt' };

/** The reward a screen shows, or was opened from. */
const rewardUnder = (screen: Screen): string | undefined => {
  if ('rewardId' in screen) return screen.rewardId;
  return 'reward' in screen ? screen.reward?.rewardId : undefined;
};

/** Where a reward opened from `screen` comes from; its own pages pass on what they were given. */
const originOf = (screen: Screen): RewardOrigin => {
  if (screen.kind === 'program') return { from: screen };
  if (screen.kind !== 'complaint' && !('rewardId' in screen)) return {};
  const { from, notice, history, report } = screen;
  return {
    ...(from && { from }),
    ...(notice && { notice }),
    ...(history && { history }),
    ...(report && { report }),
  };
};

/**
 * The card screens under and including `screen`, the wallet left out: they stay in place, so Back shows
 * each exactly as it was left.
 */
export function cardScreens(screen: Screen): CardScreen[] {
  if (screen.kind === 'past') return [screen];
  if (screen.kind === 'program') return [...(screen.past ? [{ kind: 'past' } as const] : []), screen];
  if (screen.kind === 'shops') return [...cardScreens({ ...screen, kind: 'program' }), screen];
  return 'from' in screen && screen.from ? cardScreens(screen.from) : [];
}

/** The tab above another in the hierarchy; Home is the first screen (owner decision 87, C8-D09). */
const PARENT_TAB: Partial<Record<Tab, Tab>> = {
  wallet: 'home',
  history: 'home',
  notices: 'home',
  profile: 'home',
  access: 'profile',
  language: 'profile',
  preferences: 'profile',
  privacy: 'profile',
  deletion: 'privacy',
  reports: 'profile',
  signOut: 'profile',
};

/** Whether Back stays in the app: on the first screen it is the phone's own (owner decision 65). */
export const customerCanGoBack = ({ screen, tab }: Pick<CustomerState, 'screen' | 'tab'>) =>
  screen.kind !== 'tabs' || tab !== 'home';

export type CommandName = 'code' | 'handover' | 'complaint' | 'escalate' | 'deletion';

/**
 * The request a command's operation sent, as the screen may show it: what the customer chose when it
 * was first sent (owner decision 53, P05-15). Never secrets: no code, no token.
 */
export interface HeldRequest {
  name: CommandName;
  /** Still on its way, or sent without a definite answer. */
  sending: boolean;
  /** On its way again, after an earlier sending without a definite answer. */
  resending?: true;
  /** Without an answer, and the server has nothing recorded: it can be sent again. */
  notRecorded?: true;
  rewardId?: string;
  reviewId?: string;
  answer?: 'received' | 'not_received';
  shopId?: string;
  description?: string;
  complaintId?: string;
}

/** The place under the history. */
export type HistoryOrigin = Pick<CustomerState, 'tab' | 'screen' | 'noticesOver'>;

export interface CustomerState {
  tab: Tab;
  /** Where the notices were opened from, when not from the bar: Back returns there (owner decisions 73 and 87). */
  noticesOver: 'home' | 'profile' | null;
  screen: Screen;
  /** What the history was opened over; Back returns there. Null: from nowhere else, and Back leads to Home. */
  historyOver: HistoryOrigin | null;
  wallet: Cards;
  /** Programs with nothing left to earn or collect (owner decision 66). */
  past: Cards;
  program: ShownProgram | null;
  /** The participating shops of the program shown. */
  shops: Paged<Shop>;
  reward: ShownReward | null;
  /**
   * The short code of `rewardId`, `recovered` when a retried request had issued one that cannot be shown, or
   * `expired` when the one shown ended: the code itself is then gone. Whether it may be drawn now is
   * `codeNow()`.
   */
  code:
    | ({ rewardId: string } & IssuedCode)
    | { rewardId: string; recovered: true }
    | { rewardId: string; expired: true }
    | null;
  /** The app is not in front. */
  away: boolean;
  complaint: ShownReport | null;
  deletion: ShownDeletion;
  /** A command of this screen on its way. */
  busy: CommandName | null;
  error: ErrorInfo | null;
  /** A command of this screen whose outcome is unknown: Try again resends it, exactly, with its key. */
  uncertain: CommandName | null;
  /** The unresolved commands of this screen, as they were sent; their slots accept nothing else. */
  held: HeldRequest[];
  /**
   * Shown after a command succeeded (a released hold, an escalation, a received request). Of a report that was sent:
   * `onFile`, the one shown has the same shop and words; `existing`, the reward already had another one, and nothing
   * was added to it; `another`, it is another one, and what became of the one sent is not known.
   */
  done: CommandName | 'existing' | 'onFile' | 'another' | null;
  form: { shopId: string; description: string };
  /** The report form as it opened: only a difference from it can be lost (owner decision 65A). */
  formStart: { shopId: string; description: string };
}

/** Whether the report form holds something typed or chosen that leaving would lose. */
export const reportChanged = ({ form, formStart }: CustomerState): boolean =>
  form.shopId !== formStart.shopId || form.description.trim() !== formStart.description.trim();

export type CustomerFlow = ReturnType<typeof createCustomerFlow>;

/** Whether the form can be sent: a shop of its own reward, and a text that is there and not too long. */
export const reportReady = ({ form, reward, screen }: CustomerState): boolean => {
  const length = reportTextLength(form.description);
  return (
    screen.kind === 'complaintForm' &&
    reward?.status === 'ready' &&
    reward.value.id === screen.rewardId &&
    reward.value.shops.some(({ id }) => id === form.shopId) &&
    length > 0 &&
    length <= REPORT_TEXT_LIMIT
  );
};

const NO_FORM = { shopId: '', description: '' };

const emptyPage = <T>(): Paged<T> => ({
  items: [],
  nextCursor: null,
  loading: false,
  error: null,
  loaded: false,
});

/**
 * One command as it was first sent (owner decision 53, P05-15): fixed when it is created, resent as it
 * is. `slot` names what it acts on (`code:<reward>`, `handover:<reward>`, `complaint:<reward>`,
 * `escalate:<complaint>`, `deletion`); one operation per slot at a time.
 */
interface Operation {
  readonly name: CommandName;
  readonly slot: string;
  /** The screen it acts from (`reward:<id>`, `complaintForm:<id>`, `complaint:<id>`, `tabs:deletion`). */
  readonly screen: string;
  readonly key: string;
  readonly method: 'POST';
  readonly path: string;
  readonly body: unknown;
  /** Whether a successful answer is this request's (P05-16); anything else is no answer. */
  readonly accept: (value: unknown) => boolean;
  readonly held: Omit<HeldRequest, 'sending' | 'resending' | 'notRecorded'>;
  /** The API judged it and recorded nothing. */
  readonly refused?: (error: ErrorInfo) => void;
  /** It succeeded, wherever the customer is by now: what shows its record elsewhere is read again. */
  readonly recorded?: () => void;
  /** It failed, whatever the reason: asks the server what it knows. */
  readonly failed?: () => void;
  /** The visit that sent it last: only that visit shows its notice or error. */
  visit: number;
  /** When it was sent last: a read of its record started later is newer than its answer (P05-21). */
  sentAt: number;
  /** The phone's clocks then: a countdown started from them never runs longer than the server's. */
  sentClocks: ClockReading;
  sending: boolean;
  unknown: boolean;
  /** A read sent after it shows nothing recorded: the doubt is over, and its key serves the next press. */
  notRecorded?: boolean;
}

/** An answer about a reward, with when it was asked for. */
interface RewardRead {
  value: Loadable<RewardDetail>;
  sent: number;
  asked: ClockReading;
}

/** Refusals of a code that say the reward cannot be collected, or not now, with the one shown. */
const NOT_COLLECTABLE = new Set([
  'reward_not_found',
  'reward_already_collected',
  'reward_expired',
  'reward_paused',
  'reward_reserved',
]);

/** The first screen of the app: where the history leads back to when it was opened over nothing. */
const HOME: HistoryOrigin = { tab: 'home', screen: { kind: 'tabs' }, noticesOver: null };

const PAGE = 20;
/** Home needs every current card: in the longest pages the API gives, and at most this many (C8, loading). */
const HOME_PAGE = 50;
const HOME_PAGES = 4;
const HOME_CARDS = HOME_PAGE * HOME_PAGES;
const withCursor = (path: string, cursor: string | null, limit = PAGE) =>
  `${path}${path.includes('?') ? '&' : '?'}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

export function createCustomerFlow(input: {
  call: CheckoutCall;
  channel?: 'app';
  newId?: () => string;
  clocks?: () => ClockReading;
  /** Per request (default 15 s). */
  deadlineMs?: number;
}) {
  const call = withDeadline(input.call, () => input.deadlineMs ?? REQUEST_MS);
  const newId = input.newId ?? newOperationId;
  const clocks = input.clocks ?? readClocks;
  /** The history and the pages of its purchases (owner decision 82), which it alone owns. */
  const history = createHistoryFlow({ call });
  /** The notices (owner decision 84), which it alone owns. */
  const notices = createNoticesFlow({ call });
  /** The list of reports (owner decision 85), which it alone owns. */
  const reports = createReportsFlow({ call });
  const store = createStore<CustomerState>({
    tab: 'home',
    noticesOver: null,
    screen: { kind: 'tabs' },
    historyOver: null,
    wallet: { ...emptyPage(), rewards: [], serverTime: null },
    past: { ...emptyPage(), rewards: [], serverTime: null },
    program: null,
    shops: emptyPage(),
    reward: null,
    code: null,
    away: false,
    complaint: null,
    deletion: { status: 'loading' },
    busy: null,
    error: null,
    uncertain: null,
    held: [],
    done: null,
    form: NO_FORM,
    formStart: NO_FORM,
  });
  let closed = false;
  /** Incremented by every read and navigation: a read answered after another one started is dropped. */
  let screenGeneration = 0;
  /** Incremented by every navigation and re-read: a separate visit of the same screen is another visit. */
  let visit = 0;
  /**
   * Request order (owner decision 54, P05-21): every request takes the next tick when it is sent. For each
   * record on screen (`reward:<id>`, `complaint:<id>`, `deletion`), `shownAt` is the tick of the request
   * whose answer is shown and `readAt` the tick of the latest read started.
   */
  let tick = 0;
  const shownAt = new Map<string, number>();
  const readAt = new Map<string, number>();
  /** The tick at which the app last came to the front, or left it. */
  let turnedAt = 0;
  /** Whether a request sent at `at` belongs to the present stay in front: only its answer times a code. */
  const inThisStay = (at: number) => !state().away && at > turnedAt;
  /** A read of `record` starts now. */
  const beginRead = (record: string) => {
    tick += 1;
    readAt.set(record, tick);
    return tick;
  };
  /** Whether an answer to a request sent at `at` may replace `record` (it is not older than what is shown). */
  const newer = (record: string, at: number) => {
    if (at < (shownAt.get(record) ?? 0)) return false;
    shownAt.set(record, at);
    return true;
  };
  /** The unresolved operation of each slot (P05-15). */
  const operations = new Map<string, Operation>();
  const state = () => store.get();
  /** Which screen a state shows: a command's answer changes what is shown only there. */
  const screenOf = (shown: CustomerState) => {
    const screen = shown.screen;
    if (screen.kind === 'tabs') return `tabs:${shown.tab}`;
    if (screen.kind === 'complaint') return `complaint:${screen.complaintId}`;
    if (screen.kind === 'past' || screen.kind === 'receipt') return screen.kind;
    if ('programId' in screen) return `${screen.kind}:${screen.programId}`;
    return `${screen.kind}:${screen.rewardId}`;
  };
  const screenKey = () => screenOf(state());
  /**
   * The command of this screen that Try again sends again. An answer the customer gave comes before a
   * request for a code, which may no longer matter (owner decision 68A, C2-02).
   */
  const unansweredOf = (shown: CustomerState) => {
    const waiting = [...operations.values()].filter(
      ({ screen, unknown, sending, notRecorded }) =>
        screen === screenOf(shown) && unknown && !sending && !notRecorded,
    );
    return waiting.find(({ name }) => name !== 'code') ?? waiting[0];
  };
  /** The command state of the screen shown, from its slots' operations. */
  const commandsOf = (shown: CustomerState): Pick<CustomerState, 'busy' | 'uncertain' | 'held'> => {
    const here = [...operations.values()].filter((operation) => operation.screen === screenOf(shown));
    return {
      busy: here.find((operation) => operation.sending)?.name ?? null,
      uncertain: unansweredOf(shown)?.name ?? null,
      held: here.map((operation) => ({
        ...operation.held,
        sending: operation.sending,
        ...(operation.sending && operation.unknown && { resending: true as const }),
        ...(!operation.sending && operation.notRecorded && { notRecorded: true as const }),
      })),
    };
  };
  const patch = (next: Partial<CustomerState>) => {
    if (closed) return;
    const merged = { ...store.get(), ...next };
    store.set({ ...merged, ...commandsOf(merged) });
  };
  /** Leaving or re-reading a screen: its commands go on, but this is a new visit. */
  const leave = () => {
    screenGeneration += 1;
    visit += 1;
  };

  /** A read, and whether its answer can be used (`accept`): one that cannot is a failure. */
  async function load<T>(path: string, accept?: (value: unknown) => boolean): Promise<Loadable<T>> {
    try {
      const value = await call<T>('GET', path);
      if (accept && !accept(value)) throw UNREADABLE;
      return { status: 'ready', value };
    } catch (failure) {
      return { status: 'error', error: errorInfo(failure), ...(isLasting(failure) ? { lasting: true } : {}) };
    }
  }

  /** An answer about to be kept, or a failure when it does not agree with what is known by now. */
  const agreed = <T>(read: Loadable<T>, agrees: (value: T) => boolean): Loadable<T> =>
    read.status !== 'ready' || agrees(read.value) ? read : { status: 'error', error: errorInfo(UNREADABLE) };

  /** The latest read of each card list: only its answer is applied, whatever screen is shown. */
  const cardReads: Record<CardList, number> = { wallet: 0, past: 0 };
  /** The pages each list was read through: the wallet, the past programs, the shops of the program. */
  const trails: Record<CardList | 'shops', PageTrail> = {
    wallet: createPageTrail(),
    past: createPageTrail(),
    shops: createPageTrail(),
  };
  /** What to read again when it is next shown: the app was in the background meanwhile. */
  const outdated = new Set<CardList | 'program'>();
  /** Every program and reward as last read, and the list each is in (owner decision 66A). */
  const cardLists = createCardLists();

  /** Show both lists as now known. A list that lacks a program moved into it is read again when shown. */
  function showLists(
    { wallet, past, missing }: ReturnType<typeof cardLists.page>,
    change?: Partial<CustomerState>,
  ) {
    for (const list of missing) outdated.add(list);
    const shown = { ...state(), ...change };
    patch({ ...change, wallet: { ...shown.wallet, ...wallet }, past: { ...shown.past, ...past } });
  }
  const lists = (): Lists => ({ wallet: state().wallet, past: state().past });

  /**
   * Read cards: one page, or with `all` every page up to Home's bound. The cards shown stay while they are read
   * again, and stay marked as `stale` when that fails (CUS-05-021, offline and error). Cards on screen are replaced in
   * one step, when all pages asked for are there; a list that shows none yet grows page by page.
   */
  async function cardsPage(list: CardList, fresh: boolean, all = false) {
    const current = state()[list];
    if (!fresh && (current.loading || !current.nextCursor)) return;
    if (fresh) outdated.delete(list);
    const read = (cardReads[list] += 1);
    const isLatest = () => read === cardReads[list] && !closed;
    // The warning over old cards stays, with its reason, until a read succeeds.
    patch({ [list]: { ...current, loading: true, error: current.stale ? current.error : null } });
    const view = list === 'past' ? 'past' : 'current';
    const replacing = fresh && current.loaded;
    const held: { page: WalletView; sent: number; whole: boolean }[] = [];
    let after = fresh ? null : current.nextCursor;
    let trail = fresh ? createPageTrail() : trails[list];
    let count = fresh ? 0 : current.items.length;
    let readFrom = fresh ? undefined : current.readAt;
    let givenUp = false;
    try {
      for (let pages = 1; ; pages += 1) {
        tick += 1;
        const sent = tick;
        const asked = clocks();
        // An API that knows no views is continued without one: with it, its cursor would be refused.
        const path = continuesWholeWallet(after) ? '/v1/me/wallet' : `/v1/me/wallet?view=${view}`;
        const limit = all ? Math.min(HOME_PAGE, HOME_CARDS - count) : PAGE;
        const page = await call<WalletView>('GET', withCursor(path, after, limit));
        if (!isLatest()) return;
        if (after !== null && trail.leadsBack(page.nextCursor, page.programs)) {
          givenUp = trail.giveUp();
          throw UNREADABLE;
        }
        if (!isWalletPage(page, { view, after }) || !cardLists.consistent(page.rewards)) throw UNREADABLE;
        const { programs: rows, nextCursor } = page;
        const first = after === null;
        if (first) {
          trail = createPageTrail({ rows, nextCursor });
          readFrom = { serverMs: Date.parse(page.serverTime), at: asked };
        } else trail.follow({ rows, nextCursor });
        held.push({ page, sent, whole: continuesWholeWallet(after) || continuesWholeWallet(nextCursor) });
        count += rows.length;
        after = nextCursor;
        const more = all && nextCursor !== null && pages < HOME_PAGES && count < HOME_CARDS;
        if (more && replacing) continue;
        // From here on the pages are kept.
        showPages(list, held.splice(0), { fresh: fresh && (replacing || first), loading: more, readFrom });
        trails[list] = trail;
        if (!more) return;
      }
    } catch (failure) {
      if (!isLatest()) return;
      const before = state()[list];
      const error = errorInfo(failure);
      const refused = givenUp || placeRefused(error, after);
      // A list being replaced keeps its own place; one that grew goes on from where it stopped.
      const lost = refused && !replacing;
      patch({
        [list]: {
          ...before,
          loading: false,
          error,
          ...(lost ? { nextCursor: null } : {}),
          stale: before.stale || lost || replacing,
        },
      });
    }
  }

  /** Put pages just read in a list, in their order: the first one replaces it when `fresh`. */
  function showPages(
    list: CardList,
    pages: { page: WalletView; sent: number; whole: boolean }[],
    { fresh, loading, readFrom }: { fresh: boolean; loading: boolean; readFrom: ServerMoment | undefined },
  ) {
    let settled = { ...lists(), missing: [] as CardList[] };
    for (const [index, { page, sent, whole }] of pages.entries()) {
      const { programs: items, rewards } = page;
      // A page may contradict the one before it, or what was read since.
      if (!cardLists.consistent(rewards)) throw UNREADABLE;
      const next = cardLists.page(
        settled,
        list,
        { items, rewards },
        { fresh: fresh && index === 0, sent, whole },
      );
      settled = { ...next, missing: [...settled.missing, ...next.missing] };
    }
    const last = pages.at(-1)?.page;
    if (!last) return;
    const { nextCursor, serverTime: time } = last;
    // A later page does not bring the cards above it up to date: their warning stays (decision 87A, C8-01).
    const { stale: old = false, error } = state()[list];
    const stale = old && !fresh;
    const done = {
      nextCursor,
      serverTime: time,
      loading,
      error: stale ? error : null,
      loaded: true,
      stale,
      readAt: readFrom,
    };
    showLists(settled, { [list]: { ...state()[list], ...done } });
  }
  const walletPage = (fresh: boolean) => cardsPage('wallet', fresh);

  /** The latest read of the program or its shops: opening another program drops the earlier ones. */
  let programRead = 0;

  async function readProgram(programId: string) {
    outdated.delete('program');
    const read = (programRead += 1);
    const sent = beginRead(`program:${programId}`);
    const before = state().program;
    const kept = before?.status === 'ready' && before.value.program.id === programId ? before : null;
    const { shops: listed } = state();
    // Shops whose next place was refused are read again with the program.
    const again = listed.stale ? { loading: true, error: null } : { loading: false };
    patch(
      kept
        ? { program: { ...kept, reading: true }, shops: { ...listed, ...again } }
        : { program: { status: 'loading' }, shops: emptyPage() },
    );
    const accept = (value: unknown) => isProgramDetail(value, programId);
    const answer = await load<ProgramDetail>(`/v1/me/programs/${programId}`, accept);
    if (read !== programRead || !newer(`program:${programId}`, sent)) return;
    const program = agreed(answer, ({ reward }) => cardLists.consistent(reward ? [reward] : []));
    if (program.status !== 'ready') {
      // What was read before stays, marked as possibly out of date, as the cards do.
      const { program: shown, shops } = state();
      const stale = kept && shown?.status === 'ready' && program.status === 'error';
      return patch({
        program: stale ? { ...shown, reading: false, stale: program.error } : program,
        ...(stale && shops.stale ? { shops: { ...shops, loading: false, error: program.error } } : {}),
      });
    }
    const { shops, nextCursor } = program.value;
    const { settled, value } = learnProgram(program.value, sent);
    trails.shops = createPageTrail({ rows: shops, nextCursor });
    showLists(settled, {
      program: { status: 'ready', value },
      shops: { ...emptyPage(), items: shops, nextCursor, loaded: true },
    });
  }

  /** What a program read says about the cards too. The reward's own page may have been read since. */
  function learnProgram(read: ProgramDetail, sent: number) {
    const settled = cardLists.program(lists(), read.program, read.reward, sent);
    const value = { ...read, reward: cardLists.rewardOf(read.program.id) };
    home.learn(value);
    return { settled, value };
  }

  /** The program of the card on Home: the same answer as on its page, which it does not open or change. */
  async function readHomeProgram(programId: string): Promise<Loadable<ProgramDetail> | null> {
    const sent = beginRead(`program:${programId}`);
    const accept = (value: unknown) => isProgramDetail(value, programId);
    const answer = await load<ProgramDetail>(`/v1/me/programs/${programId}`, accept);
    if (closed || !newer(`program:${programId}`, sent)) return null;
    const program = agreed(answer, ({ reward }) => cardLists.consistent(reward ? [reward] : []));
    if (program.status !== 'ready') return program;
    const { settled, value } = learnProgram(program.value, sent);
    showLists(settled);
    return { status: 'ready', value };
  }

  /** The server's time as the phone can best tell, from the cards: at least what the steady clock counted. */
  const serverNow = () => {
    const { readAt: read } = state().wallet;
    if (!read) return clocks().wall;
    const now = clocks();
    return serverTime(read, now) ?? read.serverMs + Math.max(0, now.steady - read.at.steady);
  };
  /** When Home asks, and what it knows of the card it shows (owner decision 87). */
  const home = createHomeReader({
    cards: () => state().wallet,
    now: serverNow,
    readAt: () => state().wallet.readAt?.serverMs ?? null,
    readCards: (fresh) => cardsPage('wallet', fresh, true),
    canContinue: () => state().wallet.nextCursor !== null && state().wallet.items.length < HOME_CARDS,
    readMark: notices.mark.read,
    readProgram: readHomeProgram,
  });

  /** The next page of the participating shops; the first one comes with the program. */
  async function moreShops() {
    const { screen, shops } = state();
    if (screen.kind !== 'shops' || shops.loading) return;
    if (shops.stale) return readProgram(screen.programId);
    if (!shops.nextCursor) return;
    const read = programRead;
    let givenUp = false;
    patch({ shops: { ...shops, loading: true, error: null } });
    try {
      const page = await call<{ shops: Shop[]; nextCursor: string | null }>(
        'GET',
        withCursor(`/v1/me/programs/${screen.programId}/shops`, shops.nextCursor),
      );
      if (read !== programRead) return;
      if (trails.shops.leadsBack(page.nextCursor, page.shops)) {
        givenUp = trails.shops.giveUp();
        throw UNREADABLE;
      }
      if (!isShopsPage(page, shops.nextCursor)) throw UNREADABLE;
      trails.shops.follow({ rows: page.shops, nextCursor: page.nextCursor });
      const known = new Set(shops.items.map((shop) => shop.id));
      patch({
        shops: {
          ...emptyPage(),
          items: [...shops.items, ...page.shops.filter((shop) => !known.has(shop.id))],
          nextCursor: page.nextCursor,
          loaded: true,
        },
      });
    } catch (failure) {
      if (read !== programRead) return;
      const error = errorInfo(failure);
      const refused = givenUp || placeRefused(error, shops.nextCursor);
      const over = refused ? { nextCursor: null, stale: true } : {};
      patch({ shops: { ...shops, loading: false, error, ...over } });
    }
  }

  /** Show one of the wallet's own screens, as it was left; only what is outdated is read again. */
  function showCards(screen: CardScreen | { kind: 'tabs' }) {
    leave();
    patch({ screen, error: null, done: null, code: rewardUnder(screen) ? state().code : null });
    if (screen.kind === 'tabs' && state().tab === 'home') return home.resume();
    const list = screen.kind === 'tabs' ? 'wallet' : screen.kind === 'past' ? 'past' : 'program';
    // Another program may have been shown out of the history meanwhile.
    const { program } = state();
    const other =
      'programId' in screen && (program?.status !== 'ready' || program.value.program.id !== screen.programId);
    if (!other && !outdated.has(list)) return Promise.resolve();
    return 'programId' in screen ? readProgram(screen.programId) : cardsPage(list as CardList, true);
  }

  async function loadTab(tab: Tab) {
    if (tab === 'home') return home.refresh();
    if (tab === 'wallet') return walletPage(true);
    if (tab === 'history') return history.openList();
    if (tab === 'notices') return notices.refresh();
    if (tab === 'reports') return reports.refresh();
    if (tab === 'deletion') return readDeletion();
  }

  /** Read the deletion status on screen; what was shown before stays meanwhile. */
  async function readDeletion() {
    const at = screenGeneration;
    const sent = beginRead('deletion');
    const { deletion: before } = state();
    patch({ deletion: before.status === 'ready' ? { ...before, reading: true } : { status: 'loading' } });
    const read = await load<DeletionStatus>('/v1/me/deletion-request', isDeletionStatus);
    if (at === screenGeneration && newer('deletion', sent)) showDeletion(read, sent);
  }

  /**
   * Show a deletion status read. A passing failure tells nothing new: neither that there is no request, nor what
   * became of one sent. A request the server shows ends every doubt; none ends that about one sent before the read.
   */
  function showDeletion(read: Loadable<DeletionStatus>, sent: number) {
    const { deletion: shown, error } = state();
    // Another read of it was sent since, and is still on its way.
    const reading = (readAt.get('deletion') ?? 0) > sent;
    if (read.status !== 'ready') {
      const kept = shown.status === 'ready' && read.status === 'error' && !read.lasting;
      return patch({ deletion: kept ? { ...shown, reading, stale: read.error } : read });
    }
    const operation = operations.get('deletion');
    if (operation && !operation.sending && sent > operation.sentAt) {
      if (read.value.request) operations.delete('deletion');
      else operation.notRecorded = true;
    }
    // What the read has answered is not said again. A limit still holds.
    const answered = read.value.request || !error?.code || error.code === 'reauthentication_required';
    patch({
      deletion: { ...read, ...(reading && { reading }) },
      ...(answered && { error: null }),
    });
  }

  /**
   * Milliseconds the code in memory can still be shown: 0 once it ended, null when there is none or the
   * phone cannot tell. The same clocks and rule for every screen, timer and answer.
   */
  function codeLeft(): number | null {
    const { code, reward } = state();
    if (!code || !('code' in code)) return null;
    const own = reward?.status === 'ready' && reward.value.id === code.rewardId ? reward.value : null;
    return timeLeft(code, own?.deadline ?? null, clocks());
  }

  /** Let go of a code that ended; ask the server about one whose time left the phone can no longer tell. */
  function checkCode() {
    const { code, reward, away } = state();
    if (!code || !('code' in code)) return;
    const left = codeLeft();
    if (left === 0) return patch({ code: { rewardId: code.rewardId, expired: true } });
    if (left !== null || code.unchecked) return;
    patch({ code: { ...code, unchecked: true } });
    const reading = reward?.status !== 'ready' || reward.reading;
    if (!away && !reading && rewardScreen() === code.rewardId) void rereadReward(code.rewardId);
  }

  /**
   * Show a reward read. The code goes with it only while the reward can be collected with one. A passing
   * failure tells nothing new: what is shown stays, marked, and so does the code until its own end.
   */
  const showReward = (rewardId: string, { value: read, sent, asked }: RewardRead) => {
    // Another read of it was sent since, and is still on its way.
    const reading = (readAt.get(`reward:${rewardId}`) ?? 0) > sent;
    const reward = agreed(read, (value) => cardLists.consistent([value], { alone: true }));
    const { reward: shown } = state();
    if (reward.status !== 'ready') {
      const kept = shown?.status === 'ready' && shown.value.id === rewardId ? shown : null;
      if (kept && reward.status === 'error' && !reward.lasting)
        patch({ reward: { ...kept, reading, stale: reward.error } });
      else patch({ reward, code: null });
      return;
    }
    const { value } = reward;
    settleReport(value, sent);
    const { code } = state();
    if (value.state !== 'available' || value.handover) patch({ reward, code: null });
    else {
      const moment = { serverMs: Date.parse(value.serverTime), at: asked };
      const counted =
        code && 'code' in code && inThisStay(sent)
          ? { rewardId: code.rewardId, ...countedFrom(code, moment, clocks()) }
          : code;
      patch({ reward: { ...reward, ...(reading && { reading }) }, code: counted });
      checkCode();
    }
    showLists(cardLists.reward(lists(), value, sent));
    const { program } = state();
    if (program?.status === 'ready' && program.value.reward?.id === value.id)
      patch({ program: { ...program, value: { ...program.value, reward: value } } });
  };

  /**
   * A report whose sending was never confirmed, and a reward read since that has an undecided one: the server would
   * answer with that report, whoever sent it. The doubt is over, and the reward leads to it.
   */
  function settleReport({ id, complaint }: RewardDetail, sent: number) {
    const slot = `complaint:${id}`;
    const operation = operations.get(slot);
    if (!operation || operation.sending || sent < operation.sentAt) return;
    if (complaint?.status === 'open' || complaint?.status === 'rejected') operations.delete(slot);
  }

  /** A reward, with when it was asked for: in the order of requests, and on the phone's clocks. */
  async function readReward(rewardId: string): Promise<RewardRead> {
    const sent = beginRead(`reward:${rewardId}`);
    const asked = clocks();
    const accept = (value: unknown) => isRewardDetail(value, rewardId);
    return { sent, asked, value: await load<RewardDetail>(`/v1/me/rewards/${rewardId}`, accept) };
  }

  /** Show a reward; one shown already, or left for one of its own pages, stays while it is read again. */
  async function openReward(rewardId: string, origin?: RewardOrigin) {
    checkCode();
    const { screen, reward: shown, code } = state();
    const again = rewardUnder(screen) === rewardId;
    const kept = again && shown?.status === 'ready' && shown.value.id === rewardId ? shown : null;
    // From its own terms: back to the reward they were opened from.
    const before = again && 'reward' in screen ? screen.reward : undefined;
    leave();
    const at = screenGeneration;
    patch({
      screen: before ?? { kind: 'reward', rewardId, ...(origin ?? originOf(screen)) },
      reward: kept ? { ...kept, reading: true } : { status: 'loading' },
      code: again ? code : null,
      error: null,
      done: null,
    });
    const reward = await readReward(rewardId);
    if (at === screenGeneration && newer(`reward:${rewardId}`, reward.sent)) showReward(rewardId, reward);
  }

  /** Read the reward on screen again, without a new visit (after an answer that changed it). */
  async function rereadReward(rewardId: string) {
    const at = screenGeneration;
    const { reward: shown } = state();
    if (shown?.status === 'ready' && shown.value.id === rewardId)
      patch({ reward: { ...shown, reading: true } });
    const reward = await readReward(rewardId);
    if (
      at === screenGeneration &&
      screenKey() === `reward:${rewardId}` &&
      newer(`reward:${rewardId}`, reward.sent)
    )
      showReward(rewardId, reward);
  }

  /** Whether a report read now can be the one this page is about, and the one shown before it. */
  function believedReport(value: unknown, complaintId: string, rewardId?: string): ReportRecord | null {
    const report = readReport(value);
    const { complaint: shown } = state();
    if (
      !report ||
      report.id !== complaintId ||
      (rewardId !== undefined && report.reward.id !== rewardId) ||
      (shown?.status === 'ready' && shown.value.id === complaintId && !isSameReport(shown.value, report)) ||
      !reports.agrees(report)
    )
      return null;
    return report;
  }

  /** A report, with when it was asked for. */
  async function readComplaint({ complaintId, rewardId }: ReportScreen) {
    const sent = beginRead(`complaint:${complaintId}`);
    const answer = await load<unknown>(`/v1/me/complaints/${complaintId}`);
    if (answer.status !== 'ready') return { sent, value: answer };
    const report = believedReport(answer.value, complaintId, rewardId);
    const value: Loadable<ReportRecord> = report
      ? { status: 'ready', value: report }
      : { status: 'error', error: errorInfo(UNREADABLE) };
    return { sent, value };
  }

  /**
   * Show a report read. A passing failure tells nothing new: what is shown stays, marked. One that can no longer be
   * escalated ends the question about it, and the doubt about an escalation sent before the read.
   */
  function showReport(complaintId: string, read: Loadable<ReportRecord>, sent: number) {
    const { complaint: shown, screen } = state();
    // Another read of it was sent since, and is still on its way.
    const reading = (readAt.get(`complaint:${complaintId}`) ?? 0) > sent;
    const page = screen.kind === 'complaint' ? screen : null;
    const closeQuestion = page?.question && { screen: withoutQuestion(page) };
    if (read.status !== 'ready') {
      const kept = shown?.status === 'ready' && shown.value.id === complaintId ? shown : null;
      if (kept && read.status === 'error' && !read.lasting)
        return patch({ complaint: { ...kept, reading, stale: read.error } });
      reports.markOutdated();
      return patch({ complaint: read, ...closeQuestion });
    }
    const slot = `escalate:${complaintId}`;
    const operation = operations.get(slot);
    const over = !read.value.canEscalate;
    const settled = over && operation && !operation.sending && sent > operation.sentAt;
    if (settled) operations.delete(slot);
    reports.put(read.value);
    patch({
      complaint: { ...read, ...(reading && { reading }) },
      ...(settled && { error: null }),
      ...(over && !operations.has(slot) && closeQuestion),
    });
  }
  const withoutQuestion = ({ question: _question, ...screen }: ReportScreen): ReportScreen => screen;

  /**
   * Put a report in front and read it. One that is in front already, or lies under the reward in front, stays
   * shown meanwhile; so does one a command has just brought (`given`).
   */
  async function showReportPage(
    screen: ReportScreen,
    { given, done = null }: { given?: ReportRecord; done?: CustomerState['done'] } = {},
  ) {
    const { screen: from, complaint: shown, code } = state();
    const { complaintId } = screen;
    const again =
      (from.kind === 'complaint' ? from : 'report' in from ? from.report : undefined)?.complaintId ===
      complaintId;
    const kept: ShownReport | null = given
      ? { status: 'ready', value: given }
      : again && shown?.status === 'ready' && shown.value.id === complaintId
        ? shown
        : null;
    leave();
    const at = screenGeneration;
    patch({
      screen,
      complaint: kept ? { ...kept, reading: true } : { status: 'loading' },
      code: rewardUnder(screen) ? code : null,
      error: null,
      done,
    });
    const { sent, value } = await readComplaint(screen);
    if (at === screenGeneration && newer(`complaint:${complaintId}`, sent))
      showReport(complaintId, value, sent);
  }

  /** A report from the place in front; the one a reward was opened from is returned to. */
  function openComplaint(complaintId: string) {
    const { screen: from, tab } = state();
    if ('report' in from && from.report?.complaintId === complaintId) return showReportPage(from.report);
    const rewardId = 'rewardId' in from ? from.rewardId : undefined;
    const origin: RewardOrigin =
      from.kind === 'tabs' && (tab === 'history' || tab === 'notices')
        ? { [tab === 'history' ? 'history' : 'notice']: true }
        : originOf(from);
    return showReportPage({ kind: 'complaint', complaintId, ...(rewardId ? { rewardId } : {}), ...origin });
  }

  /** Read the report on screen again, without a new visit (after a command's answer). */
  async function rereadComplaint(complaintId: string) {
    const { screen, complaint: shown } = state();
    if (screen.kind !== 'complaint' || screen.complaintId !== complaintId) return;
    const at = screenGeneration;
    if (shown?.status === 'ready') patch({ complaint: { ...shown, reading: true } });
    const { sent, value } = await readComplaint(screen);
    if (
      at === screenGeneration &&
      screenKey() === `complaint:${complaintId}` &&
      newer(`complaint:${complaintId}`, sent)
    )
      showReport(complaintId, value, sent);
  }

  /** A report was sent or escalated: the list is read again, now when it is in front. */
  function reportsChanged() {
    reports.markOutdated();
    if (screenKey() === 'tabs:reports') void reports.resume();
  }

  /**
   * Send a command of `slot` (owner decision 53, P05-15). With an unresolved operation in the slot, that
   * operation is sent again exactly as it was (or nothing, while it is on its way); otherwise `create`
   * makes a new one, with a new key, from what the customer chose now. An answer the command cannot have
   * given counts as lost (P05-16). An unknown outcome keeps the operation; a definite answer ends it.
   */
  async function send(
    slot: string,
    create: (
      key: string,
    ) => Omit<Operation, 'key' | 'visit' | 'sentAt' | 'sentClocks' | 'sending' | 'unknown' | 'slot'>,
    after: (value: unknown, operation: Operation) => void,
  ) {
    let operation = operations.get(slot);
    if (operation?.sending) return;
    if (!operation) {
      const key = newId();
      operation = {
        ...create(key),
        slot,
        key,
        visit,
        sentAt: 0,
        sentClocks: clocks(),
        sending: false,
        unknown: false,
      };
      operations.set(slot, operation);
    }
    const sent = operation;
    sent.sending = true;
    sent.visit = visit;
    tick += 1;
    sent.sentAt = tick;
    sent.sentClocks = clocks();
    patch({ error: null, done: null });
    try {
      const value = await call<unknown>(sent.method, sent.path, { 'idempotency-key': sent.key }, sent.body);
      // Only a whole answer, about what the command was sent for, resolves it (P05-16, P05-20).
      if (!sent.accept(value)) throw { unreadable: true };
      operations.delete(slot);
      if (closed) return;
      // What Home shows may have changed with it. A code changes nothing.
      if (sent.name !== 'code') home.markOutdated();
      sent.recorded?.();
      // A code cannot be shown again later: it also waits under the pages opened from its reward.
      const here =
        screenKey() === sent.screen ||
        (sent.name === 'code' && rewardUnder(state().screen) === sent.held.rewardId);
      patch(sent.visit === visit ? { done: sent.name } : {});
      // The answer is applied to its own screen only; `after` decides whether it is still the newest.
      if (here) after(value, sent);
    } catch (failure) {
      const outcome = operationOutcome(failure);
      sent.sending = false;
      if (outcome === 'unknown') {
        sent.unknown = true;
        sent.notRecorded = false;
      }
      // Never judged: a first attempt ends; one whose earlier outcome is unknown stays unknown.
      else if (outcome === 'refused' || !sent.unknown) operations.delete(slot);
      if (closed) return;
      patch(sent.visit === visit ? { error: outcome === 'unknown' ? {} : errorInfo(failure) } : {});
      if (outcome === 'refused') sent.refused?.(errorInfo(failure));
      sent.failed?.();
    }
  }

  /**
   * Whether a command's answer may replace `record`: no read of it started after the command was last
   * sent, so nothing shown is newer than the answer (P05-21). If so, it is marked as shown now: reads
   * still on their way, sent before it, are older and are dropped.
   */
  const answerIsNewest = (record: string, operation: Operation) => {
    if ((readAt.get(record) ?? 0) > operation.sentAt) return false;
    tick += 1;
    shownAt.set(record, tick);
    return true;
  };

  const rewardScreen = () => {
    const screen = state().screen;
    return screen.kind === 'reward' ? screen.rewardId : null;
  };

  /** The held request of `slot`, if one is unresolved. */
  const heldIn = (slot: string) => operations.get(slot)?.held;

  function selectTab(tab: Tab, noticesOver: CustomerState['noticesOver'] = null) {
    const { tab: from, screen, wallet } = state();
    const again = from === tab && screen.kind === 'tabs';
    leave();
    notices.leave();
    reports.leave();
    patch({
      tab,
      noticesOver,
      historyOver: null,
      screen: { kind: 'tabs' },
      error: null,
      done: null,
      code: null,
    });
    // Home and the wallet show the same cards: changing between them asks for nothing again.
    if (tab === 'home' && !again) return void home.resume();
    const sameCards = from === 'home' && (wallet.loaded || wallet.loading) && !wallet.stale;
    if (tab === 'wallet' && sameCards && !outdated.has('wallet')) return;
    void loadTab(tab);
  }

  /** The tab as it was left under a screen over it. */
  const showTab = () => {
    leave();
    patch({ screen: { kind: 'tabs' }, error: null, done: null, code: null });
  };

  /** Back from the history to the place it was opened over, as that was left (owner decision 82). */
  function leaveHistory({ tab, screen, noticesOver }: HistoryOrigin) {
    patch({ tab, noticesOver, historyOver: null });
    if (screen.kind === 'reward') return void openReward(screen.rewardId, originOf(screen));
    if (screen.kind === 'past') return void showCards(screen);
    if (screen.kind === 'complaint') return void showReportPage(screen);
    showTab();
    if (tab === 'home') void home.resume();
    if (tab === 'wallet' && outdated.has('wallet')) void walletPage(true);
    if (tab === 'notices') void notices.resume();
  }

  const flow = {
    /** The own state and actions of Home, the history, the notices and the list of reports. */
    home,
    history,
    notices,
    reports,
    getState: store.get,
    subscribe: store.subscribe,
    start: () => loadTab('home'),
    /** A first screen of the bar, or a page of Profile. The notices are always over one of them: `openNotices`. */
    selectTab: (tab: Exclude<Tab, 'notices'>) => selectTab(tab),
    /** The notices over Home or as a page of Profile: the same list, and Back returns there. */
    openNotices: (over: 'home' | 'profile') => selectTab('notices', over),
    /** The list of notices is drawn: only when it is the page in front does that count as seen (C8-D07). */
    noticesShown() {
      const { tab, screen, away } = state();
      const { loading, stale } = notices.getState();
      if (tab === 'notices' && screen.kind === 'tabs' && !away && !loading && !stale)
        void notices.mark.shown();
    },
    /** The server's time now, for what Home says of deadlines. */
    serverNow,
    /** Re-read what is on screen (pull to refresh, back from the background); commands go on. */
    refresh() {
      const screen = state().screen;
      // Whatever lies under this screen is read again when the customer returns to it.
      for (const under of ['wallet', 'past', 'program'] as const) outdated.add(under);
      if (screen.kind !== 'tabs' || state().tab !== 'home') home.markOutdated();
      notices.markOutdated();
      reports.markOutdated();
      if (screen.kind === 'tabs' && state().tab === 'history') return history.refresh();
      history.markOutdated();
      if (screen.kind === 'past') return cardsPage('past', true);
      // The shops of a program never change: they stay, and the program is read when it is shown again.
      if (screen.kind === 'shops' || screen.kind === 'pickup') return Promise.resolve();
      if (screen.kind === 'program') return readProgram(screen.programId);
      if (screen.kind === 'reward') return openReward(screen.rewardId);
      if (screen.kind === 'complaint') return showReportPage(screen);
      if (screen.kind === 'receipt') return readDeletion();
      if (screen.kind === 'tabs') {
        leave();
        return loadTab(state().tab);
      }
      if (screen.kind === 'complaintForm') {
        leave();
        patch({ error: null, done: null });
      }
      return Promise.resolve();
    },
    /**
     * One step back, the same for the control on screen and the phone's own (owner decision 65): it only
     * reads. A command on its way goes on and is shown again on its screen.
     */
    back() {
      const { screen, tab } = state();
      if (screen.kind === 'complaintForm' || screen.kind === 'pickup')
        return void openReward(screen.rewardId);
      if (screen.kind === 'complaint' && screen.question)
        return patch({ screen: withoutQuestion(screen), error: null });
      if (screen.kind === 'reward' && screen.report) return void showReportPage(screen.report);
      if (screen.kind === 'complaint' && screen.rewardId) return void openReward(screen.rewardId);
      if (screen.kind === 'shops') return void showCards({ ...screen, kind: 'program' });
      if (screen.kind === 'program' && screen.reward) return void openReward(screen.reward.rewardId);
      if (screen.kind === 'program') return void showCards({ kind: screen.past ? 'past' : 'tabs' });
      if (screen.kind === 'past') return void showCards({ kind: 'tabs' });
      if (screen.kind === 'reward' && screen.from) return void showCards(screen.from);
      if (screen.kind === 'receipt' || ('notice' in screen && screen.notice)) {
        // The notices as they were left; after a while in the background they are read again.
        showTab();
        return void notices.resume();
      }
      if ('history' in screen && screen.history) {
        // The history as it was left, with the page it was opened from.
        showTab();
        return void history.resume();
      }
      if (screen.kind !== 'tabs' && tab === 'reports') {
        // The reports as they were left.
        showTab();
        return void reports.resume();
      }
      if (screen.kind === 'tabs' && tab === 'history') {
        if (history.back()) return;
        leaveHistory(state().historyOver ?? HOME);
        return history.leave();
      }
      if (screen.kind !== 'tabs' && tab === 'home') {
        showTab();
        return void home.resume();
      }
      const parent = state().noticesOver ?? PARENT_TAB[tab];
      const to = screen.kind === 'tabs' ? parent : tab;
      if (to) selectTab(to);
    },
    openReward: (rewardId: string) => openReward(rewardId),
    openComplaint,
    /** The reward the report on screen is about: the one it was opened from, or else over the report. */
    openReportedReward() {
      const { screen, complaint } = state();
      if (screen.kind !== 'complaint' || complaint?.status !== 'ready') return Promise.resolve();
      if (screen.rewardId) return openReward(screen.rewardId);
      return openReward(complaint.value.reward.id, { report: withoutQuestion(screen) });
    },
    /**
     * The record a notice names, over the notices (owner decision 84, C7-D01). It only reads. A second tap, when
     * the list is no longer in front, opens nothing.
     */
    openNotice(notice: NoticeRecord): Promise<void> {
      const { tab, screen, noticesOver } = state();
      const target = noticeTarget(notice);
      if (!target || tab !== 'notices' || screen.kind !== 'tabs') return Promise.resolve();
      if (target.kind === 'reward') return openReward(target.rewardId, { notice: true });
      if (target.kind === 'report') return openComplaint(target.complaintId);
      leave();
      const clean = { error: null, done: null, code: null };
      if (target.kind === 'deletion') {
        patch({ screen: { kind: 'receipt' }, ...clean });
        return readDeletion();
      }
      // The change as the notice names it: found by when it was recorded, never by when the notice came.
      const { id, kind, recordedAt: at, purchase, fullReturn } = target.change;
      const read = history.openRecord({ kind, id, at, purchase, purchasedAt: null, fullReturn }, true);
      const historyOver = { tab, screen, noticesOver };
      patch({ tab: 'history', historyOver, noticesOver: null, screen: { kind: 'tabs' }, ...clean });
      return read;
    },
    /** The published terms of the reward on screen, over it. */
    openTerms() {
      const { screen, reward, program } = state();
      if (screen.kind !== 'reward' || reward?.status !== 'ready') return Promise.resolve();
      const { programId } = reward.value;
      outdated.add('program');
      if (program?.status !== 'ready' || program.value.program.id !== programId) patch({ program: null });
      return showCards({ kind: 'program', programId, past: screen.from?.past ?? false, reward: screen });
    },
    /** Every shop where the reward on screen can be collected; they came with it. */
    openPickup() {
      const { screen, reward } = state();
      if (screen.kind !== 'reward' || reward?.status !== 'ready') return;
      leave();
      patch({ screen: { ...screen, kind: 'pickup' }, error: null, done: null });
    },
    /** The past programs, over the wallet. */
    openPast() {
      outdated.add('past');
      return showCards({ kind: 'past' });
    },
    /** One program, over the list it was chosen from. */
    openProgram(programId: string) {
      const past = state().screen.kind === 'past';
      outdated.add('program');
      // Another visit starts afresh; only a program read again on screen keeps what it showed.
      patch({ program: null });
      return showCards({ kind: 'program', programId, past });
    },
    /** Read the program on screen again after a failure; the cards under it stay as they are. */
    retryProgram() {
      const { screen } = state();
      return screen.kind === 'program' ? readProgram(screen.programId) : Promise.resolve();
    },
    /** The history over the place it is asked for from; from a reward opened out of it, the list itself. */
    openHistory() {
      const { tab, screen, noticesOver, historyOver } = state();
      const here = { tab, screen, noticesOver };
      selectTab('history');
      patch({ historyOver: tab === 'history' ? historyOver : here });
    },
    /** What a row of the history is about: its reward, its report, or its purchase. */
    openRecord(record: HistoryRecord) {
      if (record.rewardId) return openReward(record.rewardId, { history: true });
      if (record.kind === 'complaint') return openComplaint(record.id);
      return history.openRecord(record);
    },
    /** The reward a change of a purchase acted on, over that change. */
    openChangedReward: (rewardId: string) => openReward(rewardId, { history: true }),
    openShops() {
      const { screen, program } = state();
      if (screen.kind === 'program' && program?.status === 'ready')
        void showCards({ ...screen, kind: 'shops' });
    },
    moreWallet: () => walletPage(false),
    morePast: () => cardsPage('past', false),
    moreShops,
    /** Try a failed page of a list again (the first page when nothing was shown). */
    retryList(list: CardList) {
      return cardsPage(list, !state()[list].loaded || state()[list].stale === true);
    },
    /**
     * A short code for the reward on screen. One operation per deliberate press: while a request's outcome
     * is unknown, the press sends that request again, and the server answers `code: null` when it had
     * already issued a code it cannot show again; the next press asks for a new one (P05-11). Only a
     * fresh or a recovered answer ends the operation (P05-16).
     */
    showCode() {
      const rewardId = rewardScreen();
      if (!rewardId) return Promise.resolve();
      return send(
        `code:${rewardId}`,
        () => ({
          name: 'code',
          screen: `reward:${rewardId}`,
          method: 'POST',
          path: `/v1/me/rewards/${rewardId}/code`,
          body: undefined,
          accept: (value) => readIssuedCode(value) !== null,
          held: { name: 'code', rewardId },
          // The server says why; the code shown before is no longer worth showing.
          refused: ({ code }) => {
            if (!NOT_COLLECTABLE.has(code ?? '') || rewardUnder(state().screen) !== rewardId) return;
            patch({ code: null });
            void rereadReward(rewardId);
          },
        }),
        (value, operation) => {
          const issued = readIssuedCode(value);
          if (!issued) return;
          // A code can be shown only now (only its digest is kept), so a late one is still shown on its
          // reward, unless a newer read shows that reward as no longer available; the reward is then read
          // again, and a reward no longer available takes the code away (P05-21).
          if ((readAt.get(`reward:${rewardId}`) ?? 0) > operation.sentAt) {
            const shown = state().reward;
            void rereadReward(rewardId);
            if (shown?.status === 'ready' && shown.value.state !== 'available') return;
          }
          const from = { serverMs: Date.parse(issued.serverTime), at: operation.sentClocks };
          // Asked for before the app was last in the background: its time is not known either (C2-03).
          const unchecked = !inThisStay(operation.sentAt) && { unchecked: true as const };
          patch({
            code:
              issued.kind === 'recovered'
                ? { rewardId, recovered: true }
                : { rewardId, code: issued.code, expiresAt: issued.expiresAt, from, ...unchecked },
          });
          // The answer may have taken longer than the code lasts.
          checkCode();
        },
      );
    },
    /**
     * The customer's answer to the cashier's handover report shown on this reward (P05-07). Once sent, the
     * answer stays bound to the review it was sent for: while its outcome is unknown, either button resends
     * that answer to that review, even if a re-read now shows another review (P05-15).
     */
    answerHandover(answer: 'received' | 'not_received') {
      const rewardId = rewardScreen();
      const reward = state().reward;
      const held = rewardId ? heldIn(`handover:${rewardId}`) : undefined;
      if (!rewardId || (!held && (reward?.status !== 'ready' || !reward.value.handover)))
        return Promise.resolve();
      const reviewId = held?.reviewId ?? (reward as { value: RewardDetail }).value.handover?.reviewId ?? '';
      return send(
        `handover:${rewardId}`,
        () => ({
          name: 'handover',
          screen: `reward:${rewardId}`,
          method: 'POST',
          path: `/v1/me/rewards/${rewardId}/handover`,
          body: { reviewId, answer },
          accept: (value) => isHandoverAnswer(value, { rewardId, reviewId, answer }),
          held: { name: 'handover', rewardId, reviewId, answer },
        }),
        () => void rereadReward(rewardId),
      );
    },
    openComplaintForm() {
      const rewardId = rewardScreen();
      if (!rewardId || state().reward?.status !== 'ready') return;
      const reward = (state().reward as { value: RewardDetail }).value;
      const held = heldIn(`complaint:${rewardId}`);
      const [only, ...others] = reward.shops;
      const blank = { shopId: only && others.length === 0 ? only.id : '', description: '' };
      leave();
      patch({
        screen: { kind: 'complaintForm', rewardId, ...originOf(state().screen) },
        // A report whose outcome is unknown is shown as it was sent, and cannot be edited (P05-15).
        form: held ? { shopId: held.shopId ?? '', description: held.description ?? '' } : blank,
        formStart: blank,
        error: null,
        done: null,
      });
    },
    setForm(form: Partial<CustomerState['form']>) {
      const screen = state().screen;
      if (screen.kind === 'complaintForm' && operations.has(`complaint:${screen.rewardId}`)) return;
      patch({ form: { ...state().form, ...form } });
    },
    fileComplaint() {
      const screen = state().screen;
      if (screen.kind !== 'complaintForm') return Promise.resolve();
      const rewardId = screen.rewardId;
      const slot = `complaint:${rewardId}`;
      const { shopId, description: typed } = state().form;
      const description = typed.trim();
      if (!operations.has(slot) && !reportReady(state())) return Promise.resolve();
      // Whether an earlier sending of this report may have been recorded.
      const doubted = operations.get(slot)?.unknown === true;
      return send(
        slot,
        () => ({
          name: 'complaint',
          screen: `complaintForm:${rewardId}`,
          method: 'POST',
          path: `/v1/me/rewards/${rewardId}/complaints`,
          body: { shopId, description },
          // The report the server has of this reward, which may name another shop than the one sent.
          accept: (value) => readReport(value)?.reward.id === rewardId,
          held: { name: 'complaint', rewardId, shopId, description },
          recorded: () => {
            reportsChanged();
            if (screenKey() === `reward:${rewardId}`) void rereadReward(rewardId);
          },
        }),
        // From its own form only (`send`): the report is shown as answered, and then read afresh.
        (value, { held }) => {
          const report = readReport(value);
          const from = state().screen;
          if (!report || from.kind !== 'complaintForm') return;
          const own = report.shop.id === held.shopId && report.description === held.description;
          const done = own ? 'onFile' : doubted ? 'another' : 'existing';
          const screen = { kind: 'complaint', complaintId: report.id, rewardId, ...originOf(from) } as const;
          void showReportPage(screen, { given: report, done });
        },
      );
    },
    /** Ask whether to escalate the report on screen. Nothing is sent. */
    askEscalation() {
      const { screen, complaint } = state();
      if (screen.kind !== 'complaint' || complaint?.status !== 'ready' || !complaint.value.canEscalate)
        return;
      if (operations.has(`escalate:${screen.complaintId}`)) return;
      patch({ screen: { ...screen, question: true }, error: null, done: null });
    },
    /** Confirm the question, or send again the escalation that was confirmed (`retry`). */
    escalate() {
      const screen = state().screen;
      if (screen.kind !== 'complaint') return Promise.resolve();
      const { complaintId, rewardId } = screen;
      const slot = `escalate:${complaintId}`;
      if (!screen.question && !operations.has(slot)) return Promise.resolve();
      /** The answer stands on the report, not on the question. */
      const closeQuestion = () => {
        const { screen: now } = state();
        if (now.kind === 'complaint' && now.complaintId === complaintId)
          patch({ screen: withoutQuestion(now) });
      };
      return send(
        slot,
        () => ({
          name: 'escalate',
          screen: `complaint:${complaintId}`,
          method: 'POST',
          path: `/v1/me/complaints/${complaintId}/escalation`,
          body: undefined,
          // An escalation is recorded, or support has it already: never still with the shop.
          accept: (value) => believedReport(value, complaintId, rewardId)?.canEscalate === false,
          held: { name: 'escalate', complaintId },
          recorded: reportsChanged,
          // The server says it can no longer be escalated: what is shown is out of date.
          refused: () => void rereadComplaint(complaintId),
          failed: closeQuestion,
        }),
        (value, operation) => {
          closeQuestion();
          const report = readReport(value);
          // A newer read of this report (for example after support resolved it) is never undone by a
          // late answer: the report is read again instead (P05-21).
          if (report && answerIsNewest(`complaint:${complaintId}`, operation)) {
            reports.put(report);
            patch({ complaint: { status: 'ready', value: report } });
          } else void rereadComplaint(complaintId);
        },
      );
    },
    /**
     * Send the deletion request: only from its own page, on a status that is up to date, shows no request and
     * allows one, and never while the outcome of an earlier one is unknown (owner decision 75, C4-F11).
     */
    requestDeletion() {
      const { deletion } = state();
      if (screenKey() !== 'tabs:deletion' || !isCurrent(deletion)) return Promise.resolve();
      const unresolved = unansweredOf(state())?.name === 'deletion';
      if (unresolved || deletion.value.request || !isProved(deletion.value)) return Promise.resolve();
      return send(
        'deletion',
        () => ({
          name: 'deletion',
          screen: 'tabs:deletion',
          method: 'POST',
          path: '/v1/me/deletion-request',
          body: { confirm: true, channel: 'app' },
          accept: isDeletionAnswer,
          held: { name: 'deletion' },
          failed: () => void flow.checkDeletion(),
        }),
        (value, operation) => {
          if (answerIsNewest('deletion', operation))
            patch({ deletion: { status: 'ready', value: value as DeletionStatus } });
          else void readDeletion();
        },
      );
    },
    /** Ask the server for the deletion status on screen. Only reads. */
    checkDeletion() {
      return ['tabs:deletion', 'receipt'].includes(screenKey()) ? readDeletion() : Promise.resolve();
    },
    /**
     * Try again: the unresolved command of this screen, exactly as it was sent, with its key; else the
     * screen is read again. A deletion request is only looked up.
     */
    retry() {
      const failed = unansweredOf(state());
      if (!failed) return flow.refresh();
      if (failed.name === 'code') return flow.showCode();
      if (failed.name === 'handover') return flow.answerHandover(failed.held.answer ?? 'received');
      if (failed.name === 'complaint') return flow.fileComplaint();
      if (failed.name === 'escalate') return flow.escalate();
      return flow.checkDeletion();
    },
    codeLeft,
    checkCode,
    /**
     * What may be drawn of the code now: the code itself only while it is `valid`. `unchecked`: there is one,
     * but the app is not in front, or the time it has left is not known since it came back or a clock changed.
     */
    codeNow(): 'valid' | 'unchecked' | 'expired' | 'recovered' | null {
      const { code, away } = state();
      if (!code) return null;
      if ('recovered' in code) return 'recovered';
      const left = 'expired' in code ? 0 : codeLeft();
      if (left === 0) return 'expired';
      return left === null || away ? 'unchecked' : 'valid';
    },
    /**
     * The app left the front or came back: a code is not shown again before the server was asked (C2-03).
     * Answers whether it came back, so that its page is read once; the same news twice changes nothing.
     */
    setForeground(active: boolean): boolean {
      const { away, code } = state();
      if (away !== active) return false;
      tick += 1;
      turnedAt = tick;
      if (active) home.startAnew();
      patch({ away: !active, ...(code && 'code' in code && { code: { ...code, unchecked: true } }) });
      checkCode();
      return active;
    },
    /** The session ended or changed: drop the code, the report and the form, and every answer still on its way. */
    dispose() {
      const { code, complaint, form } = state();
      if (code || complaint || form !== NO_FORM)
        patch({ code: null, complaint: null, form: NO_FORM, formStart: NO_FORM });
      // Nor anything of the cards and rewards of this account.
      const none = { ...emptyPage<ProgramCardView>(), rewards: [], serverTime: null };
      patch({ wallet: none, past: none, program: null, reward: null });
      home.dispose();
      history.dispose();
      notices.dispose();
      reports.dispose();
      closed = true;
    },
  };
  return flow;
}
