import {
  CURRENCY_MINOR_DIGITS,
  parseSpend,
  templateById,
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
  currency: SpendCurrency;
  minSpend: string;
  unit: string;
  pointsPerUnit: string;
  rewardKind: 'item' | 'percent' | 'amount';
  rewardDescription: string;
  percent: string;
  amount: string;
  sharing: 'sharing' | 'exclusive';
  returnPolicy: 'honor_until_deadline' | 'pause_until_requalified';
  timeZone: string;
  startDate: string;
  endDate: string;
  endCutoff: string;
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

export function emptyForm(builder: Builder, template: ProgramTemplateId): FormState {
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
    currency: 'USD',
    minSpend: '5',
    unit: '1',
    pointsPerUnit: '1',
    rewardKind: 'item',
    rewardDescription: '',
    percent: '10',
    amount: '5',
    sharing: 'sharing',
    returnPolicy: 'honor_until_deadline',
    timeZone: brand?.shops[0]?.timeZone ?? 'Asia/Beirut',
    startDate: today,
    endDate: today,
    endCutoff: '22:00',
    ...TEMPLATE_DEFAULTS[mechanic],
  };
}

const major = (minor: number, code: SpendCurrency) => {
  const digits = CURRENCY_MINOR_DIGITS[code];
  return digits === 0 ? String(minor) : (minor / 10 ** digits).toFixed(digits);
};

export function formFromTerms(program: ProgramView): FormState {
  const terms = program.terms;
  const earning = terms.earning;
  const reward = terms.reward;
  const currency = earning.mechanic === 'stamps' ? 'USD' : earning.currency;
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
    currency,
    minSpend: earning.mechanic === 'visits' ? major(earning.minSpendMinor, currency) : '5',
    unit: earning.mechanic === 'points' ? major(earning.unitMinor, currency) : '1',
    pointsPerUnit: earning.mechanic === 'points' ? String(earning.pointsPerUnit) : '1',
    rewardKind: reward.kind === 'item' ? 'item' : 'percent' in reward ? 'percent' : 'amount',
    rewardDescription: reward.description,
    percent: reward.kind === 'discount' && 'percent' in reward ? String(reward.percent) : '10',
    amount:
      reward.kind === 'discount' && 'amountMinor' in reward
        ? major(reward.amountMinor, reward.currency)
        : '5',
    sharing: terms.sharing,
    returnPolicy: terms.returnPolicy,
    timeZone: terms.schedule.timeZone,
    startDate: terms.schedule.startDate,
    endDate: terms.schedule.endDate,
    endCutoff: terms.schedule.endCutoff,
  };
}

function earningOf(form: FormState) {
  const threshold = Number(form.threshold);
  if (form.mechanic === 'stamps') {
    return {
      mechanic: 'stamps',
      threshold,
      stampsPerItem: Number(form.stampsPerItem),
      qualifyingItem: form.qualifyingItem,
    } as const;
  }
  if (form.mechanic === 'visits') {
    const minSpendMinor = parseSpend(form.minSpend, form.currency);
    return minSpendMinor === null
      ? null
      : ({ mechanic: 'visits', threshold, currency: form.currency, minSpendMinor } as const);
  }
  const unitMinor = parseSpend(form.unit, form.currency);
  return unitMinor === null
    ? null
    : ({
        mechanic: 'points',
        threshold,
        currency: form.currency,
        unitMinor,
        pointsPerUnit: Number(form.pointsPerUnit),
      } as const);
}

/** The request body for the form; null when an amount cannot be parsed. */
export function requestOf(form: FormState) {
  const earning = earningOf(form);
  const amountMinor = parseSpend(form.amount, form.currency);
  if (!earning) return null;
  if (form.rewardKind === 'amount' && amountMinor === null) return null;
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
          ? { kind: 'discount', description: form.rewardDescription, percent: Number(form.percent) }
          : { kind: 'discount', description: form.rewardDescription, amountMinor, currency: form.currency },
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
