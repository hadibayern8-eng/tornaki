import {
  PROGRAM_LIMITS,
  moneyInputText,
  parseIntegerInput,
  parseMoneyInput,
  rewardCurrencyMismatch,
  templateById,
  type IntegerBounds,
  type IntegerInputProblem,
  type MoneyInputLocale,
  type MoneyInputProblem,
  type ProgramEmblem,
  type ProgramTemplateId,
  type ProgramTerms,
  type SpendCurrency,
} from '@tornaki/domain/programs';

/**
 * The program builder's view model: API shapes, the editable form and its mapping to a draft
 * request. Pure; the server validates everything again.
 */
export type Phase = 'draft' | 'scheduled' | 'active' | 'expired';
export type Mechanic = 'stamps' | 'visits' | 'points';

export interface ProgramView {
  id: string;
  brand: { id: string; name: string };
  status: 'draft' | 'published';
  phase: Phase;
  template: ProgramTemplateId;
  draftRevision: number;
  currentVersion: number | null;
  terms: ProgramTerms;
  shops: { id: string; name: string }[];
  startsAt: string;
  endsAt: string;
}

export interface Detail {
  program: ProgramView;
  maxEndDate: string | null;
  paidThrough: string | null;
  versions: {
    version: number;
    changeKind: 'publication' | 'content_correction' | 'extension';
    endsAt: string;
    reason: string | null;
    createdAt: string;
  }[];
}

export interface Builder {
  canPublish: boolean;
  brands: {
    id: string;
    name: string;
    shops: { id: string; name: string; timeZone: string; verified: boolean }[];
  }[];
  templates: { id: ProgramTemplateId; mechanic: Mechanic; input: string }[];
  currencies: SpendCurrency[];
  paidThrough: string | null;
  contact: { email: string | null; emailVerified: boolean; mobileVerified: boolean } | null;
  today: string;
}

export const PHASE_CHIP: Record<Phase, string> = {
  draft: 'chip-neutral',
  scheduled: 'chip-info',
  active: 'chip-success',
  expired: 'chip-neutral',
};

export interface FormState {
  brandId: string;
  shopIds: string[];
  name: string;
  description: string;
  emblem: ProgramEmblem;
  mechanic: Mechanic;
  threshold: string;
  stampsPerItem: string;
  qualifyingItem: string;
  /** The spend currency of a Visit Card or Spend Target (minSpend, unit). Unused by stamps. */
  earningCurrency: SpendCurrency;
  minSpend: string;
  unit: string;
  pointsPerUnit: string;
  rewardKind: 'item' | 'percent' | 'amount';
  rewardDescription: string;
  percent: string;
  amount: string;
  /**
   * The currency of a fixed discount (amount), stored separately from the spend currency
   * (`Reward.currency`). An existing reward keeps its own currency (owner decision 33).
   */
  rewardCurrency: SpendCurrency;
  /**
   * True when the discount is in the program's spend currency and follows it: a spend-based
   * program whose reward is new, not a fixed amount, or already in the spend currency. Choosing
   * the spend currency then sets both, as one visible choice. False for stamp cards and for a
   * stored reward in another currency: the discount then has its own currency field and nothing
   * else changes it. Fixed for the form's life. A spend program's stored discount in another
   * currency predates revision R15 and must be corrected before saving (rewardCurrencyConflict).
   */
  rewardFollowsSpend: boolean;
  sharing: 'sharing' | 'exclusive';
  returnPolicy: 'honor_until_deadline' | 'pause_until_requalified';
  timeZone: string;
  startDate: string;
  endDate: string;
  endCutoff: string;
  /**
   * The locale whose input grammar gives the amount fields (minSpend, unit, amount) their meaning:
   * the page locale when the form was created. Fixed for the form's life, so the same text can never
   * be read under another locale's separators (docs/architecture/coding.md, "Monetary input").
   */
  amountLocale: MoneyInputLocale;
}

/** The amount fields of the form, each read with its own currency and the form's amountLocale. */
export const AMOUNT_FIELDS = ['minSpend', 'unit', 'amount'] as const;
export type AmountField = (typeof AMOUNT_FIELDS)[number];

/** Which currency gives each amount field its meaning: spend amounts, or the fixed discount. */
const AMOUNT_CURRENCY: Record<AmountField, 'earningCurrency' | 'rewardCurrency'> = {
  minSpend: 'earningCurrency',
  unit: 'earningCurrency',
  amount: 'rewardCurrency',
};

/** The currency an amount field is read, validated, labelled and sent in. */
export const currencyOf = (form: FormState, field: AmountField): SpendCurrency =>
  form[AMOUNT_CURRENCY[field]];

/**
 * The person chose a spend currency. The discount follows only when it is in the spend currency
 * (rewardFollowsSpend); a discount with its own currency is never changed by this choice. Typed
 * text is kept and read again under the new currency: never converted or rescaled.
 */
export function withEarningCurrency(form: FormState, currency: SpendCurrency): FormState {
  return {
    ...form,
    earningCurrency: currency,
    rewardCurrency: form.rewardFollowsSpend ? currency : form.rewardCurrency,
  };
}

/**
 * Revision R15: a Visit Card or Spend Target pays a fixed discount in its spend currency
 * (`rewardCurrencyMismatch`, the domain's one rule). A new spend program cannot reach this: its
 * discount follows the spend currency. A draft stored before R15 can: the form shows its stored
 * currencies unchanged, explains the conflict and refuses to send it until the person chooses
 * the currency and amount themselves. Nothing is converted.
 */
export function rewardCurrencyConflict(form: FormState): boolean {
  return rewardCurrencyMismatch(
    { mechanic: form.mechanic, currency: form.earningCurrency },
    form.rewardKind === 'amount' ? { kind: 'discount', currency: form.rewardCurrency } : { kind: 'item' },
  );
}

/** Keep a date, time or zone left-to-right inside Arabic text (Unicode isolate), never reordered. */
export const ltr = (value: string) => `⁦${value}⁩`;

export const localDate = (iso: string, zone = 'Asia/Beirut') =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));

/** Sensible starting values for each template; every field stays editable. */
const TEMPLATE_DEFAULTS: Record<Mechanic, Partial<FormState>> = {
  stamps: { threshold: '10', stampsPerItem: '1' },
  visits: { threshold: '5', minSpend: '5' },
  points: { threshold: '100', unit: '1', pointsPerUnit: '1' },
};

export function emptyForm(
  builder: Builder,
  template: ProgramTemplateId,
  amountLocale: MoneyInputLocale,
): FormState {
  const brand = builder.brands[0];
  const today = localDate(builder.today);
  const mechanic = templateById(template)?.mechanic ?? 'stamps';
  return {
    brandId: brand?.id ?? '',
    shopIds: brand?.shops.map((shop) => shop.id) ?? [],
    name: '',
    description: '',
    emblem: mechanic === 'stamps' ? 'cup' : mechanic === 'visits' ? 'gift' : 'star',
    mechanic,
    threshold: '10',
    stampsPerItem: '1',
    qualifyingItem: '',
    earningCurrency: 'USD',
    minSpend: '5',
    unit: '1',
    pointsPerUnit: '1',
    rewardKind: 'item',
    rewardDescription: '',
    percent: '10',
    amount: '5',
    rewardCurrency: 'USD',
    rewardFollowsSpend: mechanic !== 'stamps',
    sharing: 'sharing',
    returnPolicy: 'honor_until_deadline',
    timeZone: brand?.shops[0]?.timeZone ?? 'Asia/Beirut',
    startDate: today,
    endDate: today,
    endCutoff: '22:00',
    amountLocale,
    ...TEMPLATE_DEFAULTS[mechanic],
  };
}

/**
 * A stored program, as editable text in the page locale's own input grammar ("5.00", "5,00").
 * Each amount keeps its own stored currency: the spend amounts their earning currency, a fixed
 * discount its reward currency (owner decision 33), so an unchanged edit sends the stored terms.
 */
export function formFromTerms(program: ProgramView, amountLocale: MoneyInputLocale): FormState {
  const major = (minor: number, code: SpendCurrency) => moneyInputText(minor, code, amountLocale);
  const terms = program.terms;
  const earning = terms.earning;
  const reward = terms.reward;
  const earningCurrency = earning.mechanic === 'stamps' ? 'USD' : earning.currency;
  const fixed = reward.kind === 'discount' && 'amountMinor' in reward ? reward : null;
  const rewardCurrency = fixed ? fixed.currency : earningCurrency;
  return {
    brandId: program.brand.id,
    shopIds: program.shops.map((shop) => shop.id),
    name: terms.name,
    description: terms.description,
    emblem: terms.emblem,
    mechanic: earning.mechanic,
    threshold: String(earning.threshold),
    stampsPerItem: earning.mechanic === 'stamps' ? String(earning.stampsPerItem) : '1',
    qualifyingItem: earning.mechanic === 'stamps' ? (earning.qualifyingItem ?? '') : '',
    earningCurrency,
    minSpend: earning.mechanic === 'visits' ? major(earning.minSpendMinor, earningCurrency) : '5',
    unit: earning.mechanic === 'points' ? major(earning.unitMinor, earningCurrency) : '1',
    pointsPerUnit: earning.mechanic === 'points' ? String(earning.pointsPerUnit) : '1',
    rewardKind: reward.kind === 'item' ? 'item' : 'percent' in reward ? 'percent' : 'amount',
    rewardDescription: reward.description,
    percent: reward.kind === 'discount' && 'percent' in reward ? String(reward.percent) : '10',
    amount: fixed ? major(fixed.amountMinor, fixed.currency) : '5',
    rewardCurrency,
    rewardFollowsSpend: earning.mechanic !== 'stamps' && rewardCurrency === earningCurrency,
    sharing: terms.sharing,
    returnPolicy: terms.returnPolicy,
    timeZone: terms.schedule.timeZone,
    startDate: terms.schedule.startDate,
    endDate: terms.schedule.endDate,
    endCutoff: terms.schedule.endCutoff,
    amountLocale,
  };
}

/** The amount fields this form uses: the reward amount only when the reward is an amount. */
export function activeAmountFields(form: FormState): AmountField[] {
  const fields: AmountField[] = [];
  if (form.mechanic === 'visits') fields.push('minSpend');
  if (form.mechanic === 'points') fields.push('unit');
  if (form.rewardKind === 'amount') fields.push('amount');
  return fields;
}

/**
 * Why each active amount field cannot be read, if it cannot. Syntax only: minimums and maximums
 * stay with the server's terms validation (min_spend_invalid, unit_invalid, reward_amount_invalid).
 */
export function amountProblems(form: FormState): Partial<Record<AmountField, MoneyInputProblem>> {
  const problems: Partial<Record<AmountField, MoneyInputProblem>> = {};
  for (const field of activeAmountFields(form)) {
    const result = parseMoneyInput(form[field], currencyOf(form, field), form.amountLocale);
    if (!result.ok) problems[field] = result.problem;
  }
  return problems;
}

const amountOf = (form: FormState, field: AmountField): number | null => {
  const result = parseMoneyInput(form[field], currencyOf(form, field), form.amountLocale);
  return result.ok ? result.minor : null;
};

/** The whole-number fields of the form (owner decision 39, MI-04). */
export const INTEGER_FIELDS = ['threshold', 'stampsPerItem', 'pointsPerUnit', 'percent'] as const;
export type IntegerField = (typeof INTEGER_FIELDS)[number];

/** Each field's existing business limits, from the domain's PROGRAM_LIMITS (also termsProblems). */
export const INTEGER_BOUNDS: Readonly<Record<IntegerField, IntegerBounds>> = {
  threshold: { min: 1, max: PROGRAM_LIMITS.thresholdMax },
  stampsPerItem: { min: 1, max: PROGRAM_LIMITS.stampsPerItemMax },
  pointsPerUnit: { min: 1, max: PROGRAM_LIMITS.pointsPerUnitMax },
  percent: { min: 1, max: PROGRAM_LIMITS.rewardPercentMax },
};

/** The whole-number fields the chosen template and reward use; hidden ones never block a save. */
export function activeIntegerFields(form: FormState): IntegerField[] {
  const fields: IntegerField[] = ['threshold'];
  if (form.mechanic === 'stamps') fields.push('stampsPerItem');
  if (form.mechanic === 'points') fields.push('pointsPerUnit');
  if (form.rewardKind === 'percent') fields.push('percent');
  return fields;
}

/**
 * Why each active whole-number field cannot be used, if it cannot: its text is not plain digits of
 * one set, or the value is outside the field's limits (docs/architecture/coding.md, "Integer input").
 */
export function integerProblems(form: FormState): Partial<Record<IntegerField, IntegerInputProblem>> {
  const problems: Partial<Record<IntegerField, IntegerInputProblem>> = {};
  for (const field of activeIntegerFields(form)) {
    const result = parseIntegerInput(form[field], INTEGER_BOUNDS[field]);
    if (!result.ok) problems[field] = result.problem;
  }
  return problems;
}

/** The exact value of a whole-number field, or null: never zero, a truncation or a stripped prefix. */
export const integerOf = (form: FormState, field: IntegerField): number | null => {
  const result = parseIntegerInput(form[field], INTEGER_BOUNDS[field]);
  return result.ok ? result.value : null;
};

/**
 * A valid whole-number field's text in Western digits (`١٠` → `10`, `007` → `7`), for when the
 * person leaves the field; anything refused is kept exactly as typed so it can be corrected.
 */
export function normalizedIntegerText(form: FormState, field: IntegerField): string {
  const value = integerOf(form, field);
  return value === null ? form[field] : String(value);
}

function earningOf(form: FormState) {
  const threshold = integerOf(form, 'threshold');
  if (threshold === null) return null;
  if (form.mechanic === 'stamps') {
    const stampsPerItem = integerOf(form, 'stampsPerItem');
    return stampsPerItem === null
      ? null
      : ({ mechanic: 'stamps', threshold, stampsPerItem, qualifyingItem: form.qualifyingItem } as const);
  }
  if (form.mechanic === 'visits') {
    const minSpendMinor = amountOf(form, 'minSpend');
    return minSpendMinor === null
      ? null
      : ({ mechanic: 'visits', threshold, currency: form.earningCurrency, minSpendMinor } as const);
  }
  const unitMinor = amountOf(form, 'unit');
  const pointsPerUnit = integerOf(form, 'pointsPerUnit');
  return unitMinor === null || pointsPerUnit === null
    ? null
    : ({
        mechanic: 'points',
        threshold,
        currency: form.earningCurrency,
        unitMinor,
        pointsPerUnit,
      } as const);
}

/**
 * The request body for the form; null when an amount or a whole number cannot be read, so a
 * refused value is never replaced by zero, a default or another reading.
 */
export function requestOf(form: FormState) {
  const earning = earningOf(form);
  const amountMinor = form.rewardKind === 'amount' ? amountOf(form, 'amount') : null;
  const percent = form.rewardKind === 'percent' ? integerOf(form, 'percent') : null;
  if (!earning) return null;
  if (form.rewardKind === 'amount' && amountMinor === null) return null;
  if (form.rewardKind === 'percent' && percent === null) return null;
  return {
    brandId: form.brandId,
    shopIds: form.shopIds,
    name: form.name,
    description: form.description,
    emblem: form.emblem,
    earning,
    reward:
      form.rewardKind === 'item'
        ? { kind: 'item', description: form.rewardDescription }
        : form.rewardKind === 'percent'
          ? { kind: 'discount', description: form.rewardDescription, percent }
          : {
              kind: 'discount',
              description: form.rewardDescription,
              amountMinor,
              currency: form.rewardCurrency,
            },
    sharing: form.sharing,
    returnPolicy: form.returnPolicy,
    schedule: {
      timeZone: form.timeZone,
      startDate: form.startDate,
      endDate: form.endDate,
      endCutoff: form.endCutoff,
    },
  };
}

export function termsOfForm(form: FormState): ProgramTerms | null {
  const body = requestOf(form);
  return body ? (body as unknown as ProgramTerms) : null;
}
