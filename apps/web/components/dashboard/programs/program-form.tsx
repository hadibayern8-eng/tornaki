'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CURRENCY_MINOR_DIGITS,
  MONEY_INPUT_SEPARATORS,
  PROGRAM_EMBLEMS,
  maxEndDate,
  moneyInputText,
  templateOf,
  type MoneyInputProblem,
  type SpendCurrency,
} from '@tornaki/domain/programs';
import type { MessageKey } from '@tornaki/i18n';
import { useDashboard } from '../context';
import { ErrorNote, useAction } from '../shell';
import {
  INTEGER_BOUNDS,
  amountProblems,
  currencyOf,
  integerProblems,
  ltr,
  normalizedIntegerText,
  requestOf,
  rewardCurrencyConflict,
  termsOfForm,
  withEarningCurrency,
  type Builder,
  type Detail,
  type AmountField,
  type FormState,
  type IntegerField,
  type ProgramView,
} from './model';
import { TermsPreview } from './terms-preview';

type Set = <K extends keyof FormState>(key: K, value: FormState[K]) => void;
type SetForm = (next: (current: FormState) => FormState) => void;

/**
 * A whole-number field (docs/architecture/coding.md, "Integer input"; owner decision 39, MI-04).
 * Digits 0-9, ٠-٩ or ۰-۹ are accepted, one set per value. The text is kept as typed while editing,
 * and a valid value is shown in Western digits when the person leaves the field. A refused value is
 * explained beside the field and marked invalid, so the browser blocks the submission and focuses
 * it; the preview disappears rather than show another number.
 */
function NumberField({
  form,
  set,
  field,
  label,
  hint,
}: {
  form: FormState;
  set: Set;
  field: IntegerField;
  label: MessageKey;
  hint?: MessageKey;
}) {
  const { text } = useDashboard();
  const input = useRef<HTMLInputElement>(null);
  const problem = integerProblems(form)[field];
  const bounds = INTEGER_BOUNDS[field];
  const message = problem
    ? text(problem === 'malformed' ? 'prog.integer.malformed' : 'prog.integer.range', {
        min: ltr(String(bounds.min)),
        max: ltr(String(bounds.max)),
      })
    : '';
  useEffect(() => {
    input.current?.setCustomValidity(message);
  }, [message]);
  const id = `prog-${field}`;
  const describedBy = [hint && `${id}-hint`, message && `${id}-error`].filter(Boolean);
  return (
    <div className="field">
      <label htmlFor={id}>{text(label)}</label>
      <input
        ref={input}
        id={id}
        type="text"
        inputMode="numeric"
        dir="ltr"
        required
        autoComplete="off"
        aria-invalid={message ? true : undefined}
        aria-describedby={describedBy.length ? describedBy.join(' ') : undefined}
        value={form[field]}
        onChange={(event) => set(field, event.target.value)}
        onBlur={() => {
          const normalized = normalizedIntegerText(form, field);
          if (normalized !== form[field]) set(field, normalized);
        }}
      />
      {hint && (
        <p id={`${id}-hint`} className="small muted">
          {text(hint)}
        </p>
      )}
      {message && (
        <p id={`${id}-error`} className="alert alert-error small" aria-live="polite">
          {message}
        </p>
      )}
    </div>
  );
}

const AMOUNT_PROBLEM: Record<Exclude<MoneyInputProblem, 'empty'>, MessageKey> = {
  malformed: 'prog.amount.malformed',
  precision: 'prog.amount.precision',
  too_large: 'prog.amount.tooLarge',
};

/**
 * An amount in its own field's currency (spend or discount: currencyOf), read under the form's
 * own locale grammar (docs/architecture/coding.md, "Monetary input"). The text is kept exactly as typed. A refused
 * amount is explained beside the field and marked invalid, so the browser blocks the submission
 * and focuses it; the preview disappears rather than show another amount.
 */
function AmountInput({
  form,
  set,
  field,
  label,
  hint,
}: {
  form: FormState;
  set: Set;
  field: AmountField;
  label: MessageKey;
  hint?: MessageKey;
}) {
  const { text } = useDashboard();
  const input = useRef<HTMLInputElement>(null);
  const problem = amountProblems(form)[field];
  const currency = currencyOf(form, field);
  const wholeOnly = CURRENCY_MINOR_DIGITS[currency] === 0;
  const example = moneyInputText(wholeOnly ? 450_000 : 123_450, currency, form.amountLocale, {
    grouped: true,
  });
  const message =
    problem && problem !== 'empty'
      ? text(problem === 'precision' && wholeOnly ? 'prog.amount.wholeOnly' : AMOUNT_PROBLEM[problem], {
          currency,
          example: ltr(example),
        })
      : '';
  useEffect(() => {
    input.current?.setCustomValidity(message);
  }, [message]);
  const id = `prog-${field}`;
  const describedBy = [hint && `${id}-hint`, `${id}-format`, message && `${id}-error`].filter(Boolean);
  return (
    <div className="field">
      <label htmlFor={id}>{text(label, { currency })}</label>
      <input
        ref={input}
        id={id}
        type="text"
        inputMode={wholeOnly ? 'numeric' : 'decimal'}
        dir="ltr"
        required
        autoComplete="off"
        aria-invalid={message ? true : undefined}
        aria-describedby={describedBy.join(' ')}
        value={form[field]}
        onChange={(event) => set(field, event.target.value)}
      />
      {hint && (
        <p id={`${id}-hint`} className="small muted">
          {text(hint)}
        </p>
      )}
      <p id={`${id}-format`} className="small muted">
        {text(wholeOnly ? 'prog.amount.formatWhole' : 'prog.amount.format', {
          example: ltr(example),
          ...MONEY_INPUT_SEPARATORS[form.amountLocale],
        })}
      </p>
      {message && (
        <p id={`${id}-error`} className="alert alert-error small" aria-live="polite">
          {message}
        </p>
      )}
    </div>
  );
}

/**
 * The spend currency (earning) or the fixed discount's own currency (reward). Only the person's
 * choice here changes a currency; the discount follows the spend currency only when
 * form.rewardFollowsSpend (withEarningCurrency). A spend program's discount in another currency
 * (a draft stored before revision R15) is explained here and marked invalid, so the browser blocks
 * the submission and focuses this field until the person chooses (rewardCurrencyConflict).
 */
function CurrencyField({
  form,
  setForm,
  builder,
  kind,
}: {
  form: FormState;
  setForm: SetForm;
  builder: Builder;
  kind: 'earning' | 'reward';
}) {
  const { text } = useDashboard();
  const select = useRef<HTMLSelectElement>(null);
  const id = kind === 'earning' ? 'prog-currency' : 'prog-rewardCurrency';
  const message =
    kind === 'reward' && rewardCurrencyConflict(form)
      ? text('prog.currency.mismatch', { spend: ltr(form.earningCurrency), reward: ltr(form.rewardCurrency) })
      : '';
  useEffect(() => {
    select.current?.setCustomValidity(message);
  }, [message]);
  return (
    <div className="field">
      <label htmlFor={id}>
        {text(kind === 'earning' ? 'prog.field.currency' : 'prog.field.rewardCurrency')}
      </label>
      <select
        ref={select}
        id={id}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? `${id}-error` : undefined}
        value={kind === 'earning' ? form.earningCurrency : form.rewardCurrency}
        onChange={(event) => {
          const currency = event.target.value as SpendCurrency;
          setForm((current) =>
            kind === 'earning'
              ? withEarningCurrency(current, currency)
              : { ...current, rewardCurrency: currency },
          );
        }}
      >
        {builder.currencies.map((currency) => (
          <option key={currency} value={currency}>
            {currency}
          </option>
        ))}
      </select>
      {message && (
        <p id={`${id}-error`} className="alert alert-error small" aria-live="polite">
          {message}
        </p>
      )}
    </div>
  );
}

/** Step 1: only the conditions of the chosen template. */
function EarningFields({
  form,
  set,
  setForm,
  builder,
}: {
  form: FormState;
  set: Set;
  setForm: SetForm;
  builder: Builder;
}) {
  const { text } = useDashboard();
  if (form.mechanic === 'stamps') {
    return (
      <>
        <div className="field">
          <label htmlFor="prog-qualifyingItem">{text('prog.field.qualifyingItem')}</label>
          <input
            id="prog-qualifyingItem"
            type="text"
            required
            maxLength={60}
            value={form.qualifyingItem}
            onChange={(event) => set('qualifyingItem', event.target.value)}
          />
        </div>
        <NumberField form={form} set={set} field="stampsPerItem" label="prog.field.stampsPerItem" />
        <NumberField form={form} set={set} field="threshold" label="prog.field.threshold.stamps" />
      </>
    );
  }
  if (form.mechanic === 'visits') {
    return (
      <>
        <CurrencyField form={form} setForm={setForm} builder={builder} kind="earning" />
        <AmountInput
          form={form}
          set={set}
          field="minSpend"
          label="prog.field.minSpend"
          hint="prog.field.minSpendHint"
        />
        <NumberField form={form} set={set} field="threshold" label="prog.field.threshold.visits" />
      </>
    );
  }
  return (
    <>
      <CurrencyField form={form} setForm={setForm} builder={builder} kind="earning" />
      <AmountInput form={form} set={set} field="unit" label="prog.field.unit" />
      <NumberField form={form} set={set} field="pointsPerUnit" label="prog.field.pointsPerUnit" />
      <NumberField form={form} set={set} field="threshold" label="prog.field.threshold.points" />
    </>
  );
}

function Radios<T extends string>({
  legend,
  name,
  value,
  options,
  onChange,
}: {
  legend: MessageKey;
  name: string;
  value: T;
  options: readonly (readonly [T, MessageKey])[];
  onChange: (value: T) => void;
}) {
  const { text } = useDashboard();
  return (
    <fieldset className="field">
      <legend>{text(legend)}</legend>
      {options.map(([option, label]) => (
        <label key={option} className="checkbox">
          <input type="radio" name={name} checked={value === option} onChange={() => onChange(option)} />
          <span>{text(label)}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Step 2: the reward, how it combines with other programs, returns, and the shops. */
function RewardAndShops({
  form,
  set,
  setForm,
  builder,
}: {
  form: FormState;
  set: Set;
  setForm: SetForm;
  builder: Builder;
}) {
  const { text } = useDashboard();
  const brand = builder.brands.find((row) => row.id === form.brandId);
  return (
    <>
      <Radios
        legend="prog.field.rewardKind"
        name="rewardKind"
        value={form.rewardKind}
        options={[
          ['item', 'prog.reward.item'],
          ['percent', 'prog.reward.percent'],
          ['amount', 'prog.reward.amount'],
        ]}
        onChange={(value) => set('rewardKind', value)}
      />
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
      {form.rewardKind === 'percent' && (
        <NumberField form={form} set={set} field="percent" label="prog.field.percent" />
      )}
      {form.rewardKind === 'amount' && (
        <>
          {!form.rewardFollowsSpend && (
            <CurrencyField form={form} setForm={setForm} builder={builder} kind="reward" />
          )}
          <AmountInput
            form={form}
            set={set}
            field="amount"
            label="prog.field.amount"
            hint={form.rewardFollowsSpend ? 'prog.field.amountFollowsSpend' : undefined}
          />
        </>
      )}
      <Radios
        legend="prog.field.sharing"
        name="sharing"
        value={form.sharing}
        options={[
          ['sharing', 'prog.sharing.sharing'],
          ['exclusive', 'prog.sharing.exclusive'],
        ]}
        onChange={(value) => set('sharing', value)}
      />
      <Radios
        legend="prog.field.returnPolicy"
        name="returnPolicy"
        value={form.returnPolicy}
        options={[
          ['honor_until_deadline', 'prog.return.honor'],
          ['pause_until_requalified', 'prog.return.pause'],
        ]}
        onChange={(value) => set('returnPolicy', value)}
      />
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
              {!shop.verified && <span className="small muted"> · {text('prog.field.shopUnverified')}</span>}
            </span>
          </label>
        ))}
      </fieldset>
    </>
  );
}

/** Step 3: the window in one explicit zone, the closing time, and the paid-coverage limit. */
function Schedule({ form, set, latest }: { form: FormState; set: Set; latest: string | null }) {
  const { text } = useDashboard();
  return (
    <>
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
    </>
  );
}

export function ProgramForm({
  builder,
  initial,
  editing,
  onSaved,
  onCancel,
  onChangeTemplate,
}: {
  builder: Builder;
  initial: FormState;
  editing: ProgramView | null;
  onSaved: (id: string) => void;
  onCancel: () => void;
  /** Back to the template step (new programs only). */
  onChangeTemplate: (() => void) | null;
}) {
  const { text, call, retailerId } = useDashboard();
  const save = useAction();
  const [form, setForm] = useState<FormState>(initial);
  const set: Set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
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
  const brand = builder.brands.find((row) => row.id === form.brandId);
  const shopNames = (brand?.shops ?? [])
    .filter((shop) => form.shopIds.includes(shop.id))
    .map((shop) => shop.name);
  const template = templateOf(form.mechanic);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save.run(async () => {
      const body = requestOf(form);
      if (!body) throw { code: 'program_invalid' };
      if (rewardCurrencyConflict(form))
        throw { code: 'program_invalid', details: { problems: ['reward_currency_mismatch'] } };
      const result = editing
        ? await call<Detail>('PUT', `/v1/retailers/${retailerId}/programs/${editing.id}`, {
            ...body,
            draftRevision: editing.draftRevision,
          })
        : await call<Detail>('POST', `/v1/retailers/${retailerId}/programs`, body);
      onSaved(result.program.id);
    });
  };

  return (
    <div className="program-builder">
      <form className="card stack" onSubmit={submit} aria-labelledby="builder-title">
        <h2 id="builder-title">{text(editing ? 'prog.builder.edit' : 'prog.builder.title')}</h2>
        <p className="row">
          <span className="chip chip-info">
            {text('prog.template.selected', { template: text(`prog.template.${template}` as MessageKey) })}
          </span>
          {onChangeTemplate && (
            <button type="button" className="link-button" onClick={onChangeTemplate}>
              {text('prog.template.change')}
            </button>
          )}
        </p>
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
        <fieldset className="builder-step">
          <legend>{text('prog.step.conditions')}</legend>
          <EarningFields form={form} set={set} setForm={setForm} builder={builder} />
        </fieldset>
        <fieldset className="builder-step">
          <legend>{text('prog.step.reward')}</legend>
          <RewardAndShops form={form} set={set} setForm={setForm} builder={builder} />
        </fieldset>
        <fieldset className="builder-step">
          <legend>{text('prog.step.schedule')}</legend>
          <Schedule form={form} set={set} latest={latest} />
        </fieldset>
        <p className="small muted">{text('prog.step.preview')}</p>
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
