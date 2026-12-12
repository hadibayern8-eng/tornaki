'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CURRENCY_MINOR_DIGITS,
  PROGRAM_EMBLEMS,
  formatSpend,
  maxEndDate,
  parseSpend,
  type ProgramTerms,
  type SpendCurrency,
} from '@tornaki/domain/programs';
import type { MessageKey } from '@tornaki/i18n';
import { useDashboard } from './context';
import { NoRetailer } from './overview';
import { ErrorNote, useAction } from './shell';

/**
 * Loyalty programs (phase 03; business flow: Creating a loyalty program). Managers prepare drafts
 * for their shops; the owner publishes with MFA, corrects content and extends a live program
 * within paid coverage. The server decides every rule; this page shows its answers and a live
 * preview of the customer terms (screens contract: exact local cutoff, currency, return treatment
 * and participating shops).
 */
type Phase = 'draft' | 'scheduled' | 'active' | 'expired';

interface ProgramView {
  id: string;
  brand: { id: string; name: string };
  status: 'draft' | 'published';
  phase: Phase;
  draftRevision: number;
  currentVersion: number | null;
  terms: ProgramTerms;
  shops: { id: string; name: string }[];
  startsAt: string;
  endsAt: string;
}

interface Detail {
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

interface Builder {
  canPublish: boolean;
  brands: {
    id: string;
    name: string;
    shops: { id: string; name: string; timeZone: string; verified: boolean }[];
  }[];
  mechanics: ('stamps' | 'points')[];
  currencies: SpendCurrency[];
  paidThrough: string | null;
  contact: { email: string | null; emailVerified: boolean; mobileVerified: boolean } | null;
  today: string;
}

const PHASE_CHIP: Record<Phase, string> = {
  draft: 'chip-neutral',
  scheduled: 'chip-info',
  active: 'chip-success',
  expired: 'chip-neutral',
};

interface FormState {
  brandId: string;
  shopIds: string[];
  name: string;
  description: string;
  emblem: (typeof PROGRAM_EMBLEMS)[number];
  mechanic: 'stamps' | 'points';
  threshold: string;
  stampsPerItem: string;
  currency: SpendCurrency;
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
const ltr = (value: string) => `\u2066${value}\u2069`;

const localDate = (iso: string, zone = 'Asia/Beirut') =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));

function emptyForm(builder: Builder): FormState {
  const brand = builder.brands[0];
  const today = localDate(builder.today);
  return {
    brandId: brand?.id ?? '',
    shopIds: brand?.shops.map((shop) => shop.id) ?? [],
    name: '',
    description: '',
    emblem: 'cup',
    mechanic: 'stamps',
    threshold: '10',
    stampsPerItem: '1',
    currency: 'USD',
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
  };
}

function formFromTerms(program: ProgramView): FormState {
  const terms = program.terms;
  const earning = terms.earning;
  const reward = terms.reward;
  const currency = earning.mechanic === 'points' ? earning.currency : 'USD';
  const major = (minor: number, code: SpendCurrency) => {
    const digits = CURRENCY_MINOR_DIGITS[code];
    return digits === 0 ? String(minor) : (minor / 10 ** digits).toFixed(digits);
  };
  return {
    brandId: program.brand.id,
    shopIds: program.shops.map((shop) => shop.id),
    name: terms.name,
    description: terms.description,
    emblem: terms.emblem,
    mechanic: earning.mechanic,
    threshold: String(earning.threshold),
    stampsPerItem: earning.mechanic === 'stamps' ? String(earning.stampsPerItem) : '1',
    currency,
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

/** The request body for the form; null when an amount cannot be parsed. */
function requestOf(form: FormState) {
  const unitMinor = parseSpend(form.unit, form.currency);
  const amountMinor = parseSpend(form.amount, form.currency);
  if (form.mechanic === 'points' && unitMinor === null) return null;
  if (form.rewardKind === 'amount' && amountMinor === null) return null;
  return {
    brandId: form.brandId,
    shopIds: form.shopIds,
    name: form.name,
    description: form.description,
    emblem: form.emblem,
    earning:
      form.mechanic === 'stamps'
        ? { mechanic: 'stamps', threshold: Number(form.threshold), stampsPerItem: Number(form.stampsPerItem) }
        : {
            mechanic: 'points',
            threshold: Number(form.threshold),
            currency: form.currency,
            unitMinor,
            pointsPerUnit: Number(form.pointsPerUnit),
          },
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

/** The customer terms, in the dashboard language, from a set of terms and shop names. */
function TermsPreview({ terms, shops }: { terms: ProgramTerms; shops: string[] }) {
  const { text, locale } = useDashboard();
  const earning = terms.earning;
  const reward = terms.reward;
  const rewardText =
    reward.kind === 'item'
      ? reward.description
      : 'percent' in reward
        ? `${reward.description} (${reward.percent}%)`
        : `${reward.description} (${formatSpend(reward.amountMinor, reward.currency, locale)})`;
  return (
    <section className="card preview-terms" aria-labelledby="terms-preview-title">
      <h3 id="terms-preview-title">{text('prog.preview.title')}</h3>
      <p className="preview-name">{terms.name || '—'}</p>
      {terms.description && <p className="muted">{terms.description}</p>}
      <ul>
        <li>
          {earning.mechanic === 'stamps'
            ? text('prog.preview.earn.stamps', {
                perItem: earning.stampsPerItem,
                threshold: earning.threshold,
              })
            : text('prog.preview.earn.points', {
                points: earning.pointsPerUnit,
                unit: formatSpend(earning.unitMinor, earning.currency, locale),
                threshold: earning.threshold,
              })}
        </li>
        <li>{text('prog.preview.reward', { reward: rewardText })}</li>
        <li>{text('prog.preview.once')}</li>
        <li>
          {text('prog.preview.window', {
            start: ltr(terms.schedule.startDate),
            end: ltr(terms.schedule.endDate),
            cutoff: ltr(terms.schedule.endCutoff),
            zone: ltr(terms.schedule.timeZone),
          })}
        </li>
        <li>{text('prog.preview.shops', { shops: shops.join(locale === 'ar' ? '، ' : ', ') || '—' })}</li>
        <li>{text(terms.sharing === 'sharing' ? 'prog.preview.sharing' : 'prog.preview.exclusive')}</li>
        <li>
          {text(terms.returnPolicy === 'honor_until_deadline' ? 'prog.preview.honor' : 'prog.preview.pause')}
        </li>
      </ul>
    </section>
  );
}

function termsOfForm(form: FormState): ProgramTerms | null {
  const body = requestOf(form);
  return body ? ({ ...body } as unknown as ProgramTerms) : null;
}

function ContactCard({ builder, onChange }: { builder: Builder; onChange: () => void }) {
  const { text, call, retailerId, locale } = useDashboard();
  const send = useAction();
  const verify = useAction();
  const mobile = useAction();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState('');
  const [phoneChallenge, setPhoneChallenge] = useState<{ challengeId: string; maskedPhone: string } | null>(
    null,
  );
  const [phoneCode, setPhoneCode] = useState('');
  const contact = builder.contact;
  if (!contact || !retailerId) return null;
  return (
    <section className="card" aria-labelledby="contact-title">
      <h2 id="contact-title">{text('prog.contact.title')}</h2>
      <p className="row">
        <span dir="ltr">{text('prog.contact.email', { email: contact.email ?? '—' })}</span>
        <span className={`chip ${contact.emailVerified ? 'chip-success' : 'chip-warning'}`}>
          {text(contact.emailVerified ? 'prog.contact.emailVerified' : 'prog.contact.emailPending')}
        </span>
      </p>
      <p className="row">
        <span>{text('prog.contact.mobile')}</span>
        <span className={`chip ${contact.mobileVerified ? 'chip-success' : 'chip-warning'}`}>
          {text(contact.mobileVerified ? 'prog.contact.emailVerified' : 'prog.contact.emailPending')}
        </span>
      </p>
      {!contact.mobileVerified && (
        // The owner's own number, verified by a WhatsApp code (phase 01 phone verification).
        <form
          className="stack"
          aria-label={text('prog.contact.mobileVerify')}
          onSubmit={(event) => {
            event.preventDefault();
            void mobile.run(async () => {
              if (!phoneChallenge) {
                setPhoneChallenge(
                  await call<{ challengeId: string; maskedPhone: string }>(
                    'POST',
                    '/v1/me/phone/challenges',
                    {
                      phone,
                      locale,
                    },
                  ),
                );
                return;
              }
              await call('POST', `/v1/me/phone/challenges/${phoneChallenge.challengeId}/verify`, {
                code: phoneCode,
              });
              setPhoneChallenge(null);
              onChange();
            });
          }}
        >
          <p className="small muted">{text('prog.contact.mobilePending')}</p>
          {!phoneChallenge ? (
            <div className="field">
              <label htmlFor="contact-phone">{text('prog.contact.mobileNumber')}</label>
              <input
                id="contact-phone"
                type="tel"
                autoComplete="tel"
                dir="ltr"
                required
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </div>
          ) : (
            <>
              <p className="small" role="status">
                {text('prog.contact.mobileSent', { phone: phoneChallenge.maskedPhone })}
              </p>
              <div className="field">
                <label htmlFor="contact-phone-code">{text('prog.contact.code')}</label>
                <input
                  id="contact-phone-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  dir="ltr"
                  required
                  value={phoneCode}
                  onChange={(event) => setPhoneCode(event.target.value)}
                />
              </div>
            </>
          )}
          <button type="submit" className="button button-secondary" disabled={mobile.busy}>
            {text(phoneChallenge ? 'prog.contact.mobileVerify' : 'prog.contact.mobileSend')}
          </button>
          <ErrorNote error={mobile.error} />
        </form>
      )}
      {!contact.emailVerified && (
        <div className="stack">
          <button
            type="button"
            className="button button-secondary"
            disabled={send.busy}
            onClick={() =>
              void send.run(async () => {
                const result = await call<{ sentTo: string }>(
                  'POST',
                  `/v1/retailers/${retailerId}/contact-email/challenges`,
                );
                setSentTo(result.sentTo);
              })
            }
          >
            {text('prog.contact.send')}
          </button>
          <ErrorNote error={send.error} />
          {sentTo && (
            <form
              className="row"
              onSubmit={(event) => {
                event.preventDefault();
                void verify.run(async () => {
                  await call('POST', `/v1/retailers/${retailerId}/contact-email/verify`, { code });
                  setSentTo(null);
                  onChange();
                });
              }}
            >
              <p className="small" role="status">
                {text('prog.contact.sent', { email: sentTo })}
              </p>
              <div className="field">
                <label htmlFor="contact-code">{text('prog.contact.code')}</label>
                <input
                  id="contact-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  dir="ltr"
                  required
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              </div>
              <button type="submit" className="button button-primary" disabled={verify.busy}>
                {text('prog.contact.verify')}
              </button>
              <ErrorNote error={verify.error} />
            </form>
          )}
        </div>
      )}
    </section>
  );
}

function ProgramForm({
  builder,
  initial,
  editing,
  onSaved,
  onCancel,
}: {
  builder: Builder;
  initial: FormState;
  editing: ProgramView | null;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const { text, call, retailerId } = useDashboard();
  const save = useAction();
  const [form, setForm] = useState<FormState>(initial);
  const brand = builder.brands.find((row) => row.id === form.brandId);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const latest = useMemo(() => {
    try {
      return builder.paidThrough
        ? maxEndDate(new Date(builder.paidThrough), form.timeZone, form.endCutoff)
        : null;
    } catch {
      return null;
    }
  }, [builder.paidThrough, form.timeZone, form.endCutoff]);
  const terms = termsOfForm(form);
  const shopNames = (brand?.shops ?? [])
    .filter((shop) => form.shopIds.includes(shop.id))
    .map((shop) => shop.name);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save.run(async () => {
      const body = requestOf(form);
      if (!body) throw { code: 'program_invalid' };
      const result = editing
        ? await call<Detail>('PUT', `/v1/retailers/${retailerId}/programs/${editing.id}`, {
            ...body,
            draftRevision: editing.draftRevision,
          })
        : await call<Detail>('POST', `/v1/retailers/${retailerId}/programs`, body);
      onSaved(result.program.id);
    });
  };

  const numberField = (key: keyof FormState, label: MessageKey, params?: Record<string, string>, min = 1) => (
    <div className="field">
      <label htmlFor={`prog-${key}`}>{text(label, params)}</label>
      <input
        id={`prog-${key}`}
        type="text"
        inputMode={key === 'unit' || key === 'amount' ? 'decimal' : 'numeric'}
        dir="ltr"
        required
        pattern={key === 'unit' || key === 'amount' ? '[0-9]+([.][0-9]{1,2})?' : '[0-9]+'}
        min={min}
        value={form[key] as string}
        onChange={(event) => set(key, event.target.value as never)}
      />
    </div>
  );

  return (
    <div className="program-builder">
      <form className="card stack" onSubmit={submit} aria-labelledby="builder-title">
        <h2 id="builder-title">{text(editing ? 'prog.builder.edit' : 'prog.builder.title')}</h2>
        <div className="field">
          <label htmlFor="prog-name">{text('prog.field.name')}</label>
          <input
            id="prog-name"
            type="text"
            required
            maxLength={60}
            value={form.name}
            onChange={(event) => set('name', event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="prog-description">{text('prog.field.description')}</label>
          <textarea
            id="prog-description"
            maxLength={400}
            value={form.description}
            onChange={(event) => set('description', event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="prog-brand">{text('prog.field.brand')}</label>
          <select
            id="prog-brand"
            value={form.brandId}
            onChange={(event) => {
              const next = builder.brands.find((row) => row.id === event.target.value);
              setForm((current) => ({
                ...current,
                brandId: event.target.value,
                shopIds: next?.shops.map((shop) => shop.id) ?? [],
              }));
            }}
          >
            {builder.brands.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="field">
          <legend>{text('prog.field.shops')}</legend>
          <p className="small muted">{text('prog.field.shopsHint')}</p>
          {(brand?.shops ?? []).map((shop) => (
            <label key={shop.id} className="checkbox">
              <input
                type="checkbox"
                checked={form.shopIds.includes(shop.id)}
                onChange={(event) =>
                  set(
                    'shopIds',
                    event.target.checked
                      ? [...form.shopIds, shop.id]
                      : form.shopIds.filter((id) => id !== shop.id),
                  )
                }
              />
              <span>
                {shop.name}
                {!shop.verified && (
                  <span className="small muted"> · {text('prog.field.shopUnverified')}</span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="prog-emblem">{text('prog.field.emblem')}</label>
          <select
            id="prog-emblem"
            value={form.emblem}
            onChange={(event) => set('emblem', event.target.value as FormState['emblem'])}
          >
            {PROGRAM_EMBLEMS.map((emblem) => (
              <option key={emblem} value={emblem}>
                {text(`prog.emblem.${emblem}` as MessageKey)}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="field">
          <legend>{text('prog.field.mechanic')}</legend>
          {builder.mechanics.map((mechanic) => (
            <label key={mechanic} className="checkbox">
              <input
                type="radio"
                name="mechanic"
                checked={form.mechanic === mechanic}
                onChange={() => set('mechanic', mechanic)}
              />
              <span>{text(`prog.mechanic.${mechanic}` as MessageKey)}</span>
            </label>
          ))}
        </fieldset>
        {numberField(
          'threshold',
          form.mechanic === 'stamps' ? 'prog.field.threshold.stamps' : 'prog.field.threshold.points',
        )}
        {form.mechanic === 'stamps' ? (
          numberField('stampsPerItem', 'prog.field.stampsPerItem')
        ) : (
          <>
            <div className="field">
              <label htmlFor="prog-currency">{text('prog.field.currency')}</label>
              <select
                id="prog-currency"
                value={form.currency}
                onChange={(event) => set('currency', event.target.value as SpendCurrency)}
              >
                {builder.currencies.map((currency) => (
                  <option key={currency} value={currency}>
                    {currency}
                  </option>
                ))}
              </select>
            </div>
            {numberField('unit', 'prog.field.unit', { currency: form.currency })}
            {numberField('pointsPerUnit', 'prog.field.pointsPerUnit')}
          </>
        )}
        <fieldset className="field">
          <legend>{text('prog.field.rewardKind')}</legend>
          {(['item', 'percent', 'amount'] as const).map((kind) => (
            <label key={kind} className="checkbox">
              <input
                type="radio"
                name="rewardKind"
                checked={form.rewardKind === kind}
                onChange={() => set('rewardKind', kind)}
              />
              <span>{text(`prog.reward.${kind}` as MessageKey)}</span>
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="prog-reward">{text('prog.field.rewardDescription')}</label>
          <input
            id="prog-reward"
            type="text"
            required
            maxLength={80}
            value={form.rewardDescription}
            onChange={(event) => set('rewardDescription', event.target.value)}
          />
        </div>
        {form.rewardKind === 'percent' && numberField('percent', 'prog.field.percent')}
        {form.rewardKind === 'amount' &&
          numberField('amount', 'prog.field.amount', { currency: form.currency })}
        <fieldset className="field">
          <legend>{text('prog.field.sharing')}</legend>
          {(['sharing', 'exclusive'] as const).map((mode) => (
            <label key={mode} className="checkbox">
              <input
                type="radio"
                name="sharing"
                checked={form.sharing === mode}
                onChange={() => set('sharing', mode)}
              />
              <span>{text(`prog.sharing.${mode}` as MessageKey)}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="field">
          <legend>{text('prog.field.returnPolicy')}</legend>
          {(
            [
              ['honor_until_deadline', 'prog.return.honor'],
              ['pause_until_requalified', 'prog.return.pause'],
            ] as const
          ).map(([policy, label]) => (
            <label key={policy} className="checkbox">
              <input
                type="radio"
                name="returnPolicy"
                checked={form.returnPolicy === policy}
                onChange={() => set('returnPolicy', policy)}
              />
              <span>{text(label)}</span>
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="prog-zone">{text('prog.field.timeZone')}</label>
          <input
            id="prog-zone"
            type="text"
            dir="ltr"
            required
            value={form.timeZone}
            onChange={(event) => set('timeZone', event.target.value)}
          />
        </div>
        <div className="row">
          <div className="field">
            <label htmlFor="prog-start">{text('prog.field.startDate')}</label>
            <input
              id="prog-start"
              type="date"
              required
              value={form.startDate}
              onChange={(event) => set('startDate', event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="prog-end">{text('prog.field.endDate')}</label>
            <input
              id="prog-end"
              type="date"
              required
              max={latest ?? undefined}
              aria-describedby="prog-max-end"
              value={form.endDate}
              onChange={(event) => set('endDate', event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="prog-cutoff">{text('prog.field.cutoff')}</label>
            <input
              id="prog-cutoff"
              type="time"
              required
              value={form.endCutoff}
              onChange={(event) => set('endCutoff', event.target.value)}
            />
          </div>
        </div>
        <p id="prog-max-end" className="alert alert-info">
          {latest ? text('prog.maxEnd', { date: ltr(latest) }) : text('prog.maxEnd.none')}
        </p>
        <ErrorNote error={save.error} />
        <div className="row">
          <button type="submit" className="button button-primary" disabled={save.busy}>
            {text('prog.saveDraft')}
          </button>
          <button type="button" className="button button-secondary" onClick={onCancel}>
            {text('prog.cancel')}
          </button>
        </div>
      </form>
      {terms && <TermsPreview terms={terms} shops={shopNames} />}
    </div>
  );
}

function ProgramDetail({
  id,
  builder,
  onBack,
  onEdit,
}: {
  id: string;
  builder: Builder;
  onBack: () => void;
  onEdit: (program: ProgramView) => void;
}) {
  const { text, call, retailerId, locale } = useDashboard();
  const [detail, setDetail] = useState<Detail | null>(null);
  const load = useAction();
  const publish = useAction();
  const correct = useAction();
  const extend = useAction();
  const [correction, setCorrection] = useState({ name: '', description: '', reason: '' });
  const [newEnd, setNewEnd] = useState('');
  const [preview, setPreview] = useState<{
    previousEndsAt: string;
    newEndsAt: string;
    outcome: string;
    timeZone: string;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchDetail = useCallback(async () => {
    setDetail(await call<Detail>('GET', `/v1/retailers/${retailerId}/programs/${id}`));
  }, [call, id, retailerId]);
  // Fetch when the program or retailer changes. load.run is recreated on every render, so it is
  // read through a ref-like closure rather than listed as a dependency.
  const runLoad = load.run;
  useEffect(() => {
    void runLoad(fetchDetail);
  }, [fetchDetail]);
  if (!detail) return <ErrorNote error={load.error} />;
  const program = detail.program;
  const live = program.status === 'published' && program.phase !== 'expired';
  const stamp = (iso: string, zone: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: zone,
    }).format(new Date(iso));

  return (
    <div className="stack">
      <button type="button" className="link-button" onClick={onBack}>
        {text('prog.cancel')}
      </button>
      <div className="row">
        <h2 style={{ margin: 0 }}>{program.terms.name}</h2>
        <span className={`chip ${PHASE_CHIP[program.phase]}`}>
          {text(`prog.phase.${program.phase}` as MessageKey)}
        </span>
      </div>
      <p className="muted">{program.brand.name}</p>
      <TermsPreview terms={program.terms} shops={program.shops.map((shop) => shop.name)} />
      {program.status === 'draft' && (
        <div className="row">
          <button type="button" className="button button-secondary" onClick={() => onEdit(program)}>
            {text('prog.builder.edit')}
          </button>
          {builder.canPublish && (
            <button
              type="button"
              className="button button-primary"
              disabled={publish.busy}
              onClick={() =>
                void publish.run(async () => {
                  setDetail(await call<Detail>('POST', `/v1/retailers/${retailerId}/programs/${id}/publish`));
                })
              }
            >
              {publish.busy ? text('prog.publishing') : text('prog.publish')}
            </button>
          )}
          <ErrorNote error={publish.error} />
        </div>
      )}
      {program.status === 'published' && (
        <p className="small muted">{text('prog.maxEnd', { date: ltr(detail.maxEndDate ?? '—') })}</p>
      )}

      {live && builder.canPublish && (
        <>
          <form
            className="card stack"
            aria-labelledby="extend-title"
            onSubmit={(event) => {
              event.preventDefault();
              void extend.run(async () => {
                setNotice(null);
                setPreview(
                  await call('POST', `/v1/retailers/${retailerId}/programs/${id}/extension-preview`, {
                    endDate: newEnd,
                  }),
                );
              });
            }}
          >
            <h3 id="extend-title">{text('prog.extend.title')}</h3>
            <p className="small muted">{text('prog.extend.note')}</p>
            <div className="field">
              <label htmlFor="extend-end">{text('prog.extend.newEnd')}</label>
              <input
                id="extend-end"
                type="date"
                required
                min={program.terms.schedule.endDate}
                max={detail.maxEndDate ?? undefined}
                value={newEnd}
                onChange={(event) => {
                  setNewEnd(event.target.value);
                  setPreview(null);
                }}
              />
            </div>
            <button type="submit" className="button button-secondary" disabled={extend.busy || !newEnd}>
              {text('prog.extend.check')}
            </button>
            {preview && (
              <div className="alert alert-info" role="status">
                <p>
                  {text('prog.extend.compare', {
                    previous: stamp(preview.previousEndsAt, preview.timeZone),
                    next: stamp(preview.newEndsAt, preview.timeZone),
                  })}
                </p>
                <p>{text(`prog.extend.outcome.${preview.outcome}` as MessageKey)}</p>
                {preview.outcome === 'extend' && (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={extend.busy}
                    onClick={() =>
                      void extend.run(async () => {
                        const result = await call<Detail & { extended: boolean }>(
                          'POST',
                          `/v1/retailers/${retailerId}/programs/${id}/extend`,
                          {
                            endDate: newEnd,
                          },
                        );
                        setDetail(result);
                        setPreview(null);
                        setNotice(text(result.extended ? 'prog.extend.done' : 'prog.extend.unchanged'));
                      })
                    }
                  >
                    {text('prog.extend.confirm')}
                  </button>
                )}
              </div>
            )}
            {notice && (
              <p className="alert alert-success" role="status">
                {notice}
              </p>
            )}
            <ErrorNote error={extend.error} />
          </form>

          <form
            className="card stack"
            aria-labelledby="correct-title"
            onSubmit={(event) => {
              event.preventDefault();
              void correct.run(async () => {
                setDetail(
                  await call<Detail>('POST', `/v1/retailers/${retailerId}/programs/${id}/corrections`, {
                    ...(correction.name ? { name: correction.name } : {}),
                    ...(correction.description ? { description: correction.description } : {}),
                    reason: correction.reason,
                  }),
                );
                setCorrection({ name: '', description: '', reason: '' });
              });
            }}
          >
            <h3 id="correct-title">{text('prog.correct.title')}</h3>
            <p className="small muted">{text('prog.correct.note')}</p>
            <div className="field">
              <label htmlFor="correct-name">{text('prog.field.name')}</label>
              <input
                id="correct-name"
                type="text"
                maxLength={60}
                value={correction.name}
                onChange={(event) => setCorrection({ ...correction, name: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="correct-description">{text('prog.field.description')}</label>
              <textarea
                id="correct-description"
                maxLength={400}
                value={correction.description}
                onChange={(event) => setCorrection({ ...correction, description: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="correct-reason">{text('prog.correct.reason')}</label>
              <input
                id="correct-reason"
                type="text"
                required
                maxLength={300}
                value={correction.reason}
                onChange={(event) => setCorrection({ ...correction, reason: event.target.value })}
              />
            </div>
            <button type="submit" className="button button-secondary" disabled={correct.busy}>
              {text('prog.correct.submit')}
            </button>
            <ErrorNote error={correct.error} />
          </form>
        </>
      )}

      {detail.versions.length > 0 && (
        <section className="card" aria-labelledby="versions-title">
          <h3 id="versions-title">{text('prog.detail.versions')}</h3>
          <table className="data">
            <tbody>
              {detail.versions.map((version) => (
                <tr key={version.version}>
                  <td dir="ltr">v{version.version}</td>
                  <td>{text(`prog.version.${version.changeKind}` as MessageKey)}</td>
                  <td>{stamp(version.createdAt, program.terms.schedule.timeZone)}</td>
                  <td>{version.reason ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

export function Programs() {
  const { text, call, retailerId, retailers } = useDashboard();
  const [builder, setBuilder] = useState<Builder | null>(null);
  const [programs, setPrograms] = useState<ProgramView[] | null>(null);
  const [view, setView] = useState<
    | { kind: 'list' }
    | { kind: 'new' }
    | { kind: 'edit'; program: ProgramView }
    | { kind: 'detail'; id: string }
  >({
    kind: 'list',
  });
  const load = useAction();
  const fetchAll = useCallback(async () => {
    if (!retailerId) return;
    const [nextBuilder, list] = await Promise.all([
      call<Builder>('GET', `/v1/retailers/${retailerId}/program-builder`),
      call<{ programs: ProgramView[] }>('GET', `/v1/retailers/${retailerId}/programs`),
    ]);
    setBuilder(nextBuilder);
    setPrograms(list.programs);
  }, [call, retailerId]);
  const reload = () => load.run(fetchAll);
  const runLoad = load.run;
  useEffect(() => {
    void runLoad(fetchAll);
  }, [fetchAll]);
  if (retailers.length === 0 || !retailerId) return <NoRetailer />;

  return (
    <>
      <h1>{text('prog.title')}</h1>
      <p className="muted">{text('prog.intro')}</p>
      <ErrorNote error={load.error} />
      {!builder || !programs ? (
        !load.error && <p className="muted">{text('common.loading')}</p>
      ) : view.kind === 'new' || view.kind === 'edit' ? (
        <ProgramForm
          builder={builder}
          initial={view.kind === 'edit' ? formFromTerms(view.program) : emptyForm(builder)}
          editing={view.kind === 'edit' ? view.program : null}
          onSaved={(id) => {
            void reload();
            setView({ kind: 'detail', id });
          }}
          onCancel={() => setView({ kind: 'list' })}
        />
      ) : view.kind === 'detail' ? (
        <ProgramDetail
          id={view.id}
          builder={builder}
          onBack={() => {
            void reload();
            setView({ kind: 'list' });
          }}
          onEdit={(program) => setView({ kind: 'edit', program })}
        />
      ) : (
        <div className="stack">
          <ContactCard builder={builder} onChange={() => void reload()} />
          <div>
            <button
              type="button"
              className="button button-primary"
              disabled={builder.brands.length === 0}
              onClick={() => setView({ kind: 'new' })}
            >
              {text('prog.new')}
            </button>
          </div>
          {programs.length === 0 ? (
            <p className="muted">{text('prog.empty')}</p>
          ) : (
            <ul className="program-list">
              {programs.map((program) => (
                <li key={program.id} className="card">
                  <button
                    type="button"
                    className="program-link"
                    onClick={() => setView({ kind: 'detail', id: program.id })}
                  >
                    <span className="program-name">{program.terms.name}</span>
                    <span className={`chip ${PHASE_CHIP[program.phase]}`}>
                      {text(`prog.phase.${program.phase}` as MessageKey)}
                    </span>
                  </button>
                  <p className="small muted">
                    {program.brand.name} ·{' '}
                    {program.phase === 'scheduled'
                      ? text('prog.list.starts', { date: ltr(program.terms.schedule.startDate) })
                      : text('prog.list.ends', { date: ltr(program.terms.schedule.endDate) })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
