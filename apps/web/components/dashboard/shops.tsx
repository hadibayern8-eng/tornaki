'use client';

import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import type { CoordinateAxis, CoordinateInputProblem } from '@tornaki/domain/coordinates';
import { isolateLtr, type MessageKey } from '@tornaki/i18n';
import { CaseCard } from './case-card';
import { useDashboard } from './context';
import { OpeningHoursSection } from './opening-hours';
import { NoRetailer, useOverview } from './overview';
import {
  COORDINATE_AXES,
  EMPTY_SHOP,
  POS_PARKING,
  coordinateProblem,
  normalizedCoordinateText,
  shopRequestOf,
  type PosParking,
  type ShopForm,
} from './shop-model';
import { ErrorNote, useAction } from './shell';

const COORDINATE_PROBLEM: Record<CoordinateAxis, Record<CoordinateInputProblem, MessageKey>> = {
  latitude: {
    empty: 'shops.coordinate.empty',
    malformed: 'shops.coordinate.malformed',
    precision: 'shops.coordinate.precision',
    out_of_range: 'shops.latitude.range',
  },
  longitude: {
    empty: 'shops.coordinate.empty',
    malformed: 'shops.coordinate.malformed',
    precision: 'shops.coordinate.precision',
    out_of_range: 'shops.longitude.range',
  },
};

const COORDINATE_EXAMPLE: Record<CoordinateAxis, string> = { latitude: '33.8938', longitude: '35.5018' };

/**
 * One map-pin coordinate (owner decision 40, MI-05; docs/architecture/coding.md, "Coordinate input").
 * A text field, left to right, with the ordinary keyboard: the mobile decimal pads lack a minus sign,
 * which southern and western coordinates need. A refused value is explained beside the field and set
 * with `setCustomValidity`, so the browser blocks the submission; the submit handler checks again.
 * A valid value is rewritten in Western digits with `.` when the person leaves the field.
 */
function CoordinateField({
  axis,
  value,
  attempted,
  onChange,
  onInvalid,
  inputRef,
}: {
  axis: CoordinateAxis;
  value: string;
  attempted: boolean;
  onChange: (text: string) => void;
  onInvalid: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const { text } = useDashboard();
  const problem = coordinateProblem({ ...EMPTY_SHOP, [axis]: value }, axis);
  const validity = problem ? text(COORDINATE_PROBLEM[axis][problem]) : '';
  // A blank field is explained only once a submission was attempted; the browser blocks it regardless.
  const shown = problem === 'empty' && !attempted ? '' : validity;
  useEffect(() => {
    inputRef.current?.setCustomValidity(validity);
  }, [validity, inputRef]);
  const id = `shop-${axis}`;
  const describedBy = [`${id}-hint`, shown && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="field">
      <label htmlFor={id}>{text(axis === 'latitude' ? 'shops.latitude' : 'shops.longitude')}</label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="text"
        dir="ltr"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        required
        aria-invalid={shown ? true : undefined}
        aria-describedby={describedBy}
        value={value}
        onInvalid={onInvalid}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => onChange(normalizedCoordinateText(value, axis))}
      />
      <p id={`${id}-hint`} className="small muted">
        {text(axis === 'latitude' ? 'shops.latitude.hint' : 'shops.longitude.hint', {
          example: isolateLtr(COORDINATE_EXAMPLE[axis]),
        })}
      </p>
      {shown && (
        <p id={`${id}-error`} className="alert alert-error small" aria-live="polite">
          {shown}
        </p>
      )}
    </div>
  );
}

/** The three answers to "can staff suspend a bill in this shop's POS?" (owner decision 42). */
function PosParkingSelect({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string;
  value: PosParking;
  disabled?: boolean;
  onChange: (value: PosParking) => void;
}) {
  const { text } = useDashboard();
  return (
    <div className="field">
      <label htmlFor={id}>{text('shops.posParking')}</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value as PosParking)}
      >
        {POS_PARKING.map((option) => (
          <option key={option} value={option}>
            {text(`shops.posParking.${option}`)}
          </option>
        ))}
      </select>
      <p id={`${id}-hint`} className="small muted">
        {text('shops.posParking.hint')}
      </p>
    </div>
  );
}

/** The setting of an existing shop. It decides new sales only. */
function PosParkingForm({
  shopId,
  retailerId,
  saved,
  onSaved,
}: {
  shopId: string;
  retailerId: string;
  saved: PosParking;
  onSaved: () => Promise<void>;
}) {
  const { text, call } = useDashboard();
  const [value, setValue] = useState(saved);
  const [done, setDone] = useState(false);
  const action = useAction();
  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        setDone(false);
        void action.run(async () => {
          await call('POST', `/v1/retailers/${retailerId}/shops/${shopId}/pos-parking`, {
            posParking: value,
          });
          setDone(true);
          await onSaved();
        });
      }}
    >
      <PosParkingSelect
        id={`pos-parking-${shopId}`}
        value={value}
        disabled={action.busy}
        onChange={(next) => {
          setDone(false);
          setValue(next);
        }}
      />
      <ErrorNote error={action.error} />
      {done && (
        <p className="alert alert-success" role="status">
          {text('shops.posParking.saved')}
        </p>
      )}
      <button type="submit" className="button button-secondary" disabled={action.busy || value === saved}>
        {text('shops.posParking.save')}
      </button>
    </form>
  );
}

const LIFECYCLE_CHIP: Record<string, string> = {
  draft: 'chip-neutral',
  pending_verification: 'chip-warning',
  active: 'chip-success',
  rejected: 'chip-error',
  removed: 'chip-neutral',
};

/** Business, brand and location verification, kept in separate labelled records (colors.md §6). */
export function Shops() {
  const { text, call, retailerId, retailers } = useDashboard();
  const { data, error, reload } = useOverview();
  const brand = useAction();
  const shop = useAction();
  const [brandName, setBrandName] = useState('');
  const [thirdParty, setThirdParty] = useState(false);
  const [form, setForm] = useState<ShopForm>(EMPTY_SHOP);
  const [attempted, setAttempted] = useState(false);
  const latitudeInput = useRef<HTMLInputElement>(null);
  const longitudeInput = useRef<HTMLInputElement>(null);
  const coordinateInputs = { latitude: latitudeInput, longitude: longitudeInput };
  const [rename, setRename] = useState<Record<string, string>>({});
  if (retailers.length === 0 || !retailerId) return <NoRetailer />;

  const addBrand = (event: FormEvent) => {
    event.preventDefault();
    void brand.run(async () => {
      await call('POST', `/v1/retailers/${retailerId}/brands`, {
        name: brandName,
        thirdPartyBrand: thirdParty,
      });
      setBrandName('');
      setThirdParty(false);
      await reload();
    });
  };

  const addShop = (event: FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    // Defensive: whatever the browser allowed through, a refused coordinate sends nothing.
    const body = shopRequestOf(form, {
      brandId: data?.brands[0]?.id,
      countryCode: data?.retailer.countryCode ?? 'LB',
      timeZone: 'Asia/Beirut',
    });
    if (!body) {
      const first = COORDINATE_AXES.find((axis) => coordinateProblem(form, axis) !== null);
      if (first) coordinateInputs[first].current?.focus();
      return;
    }
    void shop.run(async () => {
      await call('POST', `/v1/retailers/${retailerId}/shops`, body);
      setForm(EMPTY_SHOP);
      setAttempted(false);
      await reload();
    });
  };

  const field = (
    key: Exclude<keyof ShopForm, CoordinateAxis | 'posParking'>,
    label: MessageKey,
    required = true,
  ) => (
    <div className="field">
      <label htmlFor={`shop-${key}`}>{text(label)}</label>
      <input
        id={`shop-${key}`}
        type="text"
        required={required}
        value={form[key]}
        onChange={(event) => setForm({ ...form, [key]: event.target.value })}
      />
    </div>
  );

  return (
    <>
      <h1>{text('dash.nav.shops')}</h1>
      <ErrorNote error={error} />
      {data && (
        <div className="stack">
          <p className="small muted">{text('dash.legalPending')}</p>
          {data.business && (
            <CaseCard
              title={text('ver.business')}
              value={data.business}
              retailerId={retailerId}
              onChange={() => void reload()}
            />
          )}

          <h2>{text('shops.brands')}</h2>
          {data.brands.map((row) =>
            row.verification ? (
              <CaseCard
                key={row.id}
                title={`${text('ver.brand')} · ${row.name}`}
                value={row.verification}
                retailerId={retailerId}
                onChange={() => void reload()}
              />
            ) : null,
          )}
          <form className="card" onSubmit={addBrand}>
            <h3>{text('shops.addBrand')}</h3>
            <div className="field">
              <label htmlFor="brand-name">{text('shops.brandName')}</label>
              <input
                id="brand-name"
                type="text"
                required
                value={brandName}
                onChange={(event) => setBrandName(event.target.value)}
              />
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={thirdParty}
                onChange={(event) => setThirdParty(event.target.checked)}
              />
              <span>{text('shops.thirdParty')}</span>
            </label>
            <ErrorNote error={brand.error} />
            <button type="submit" className="button button-primary" disabled={brand.busy}>
              {text('shops.addBrand')}
            </button>
          </form>

          <h2>{text('shops.shops')}</h2>
          {data.shops.map((row) => (
            <div key={row.id} className="stack">
              <div className="row">
                <strong>{row.name}</strong>
                <span className={`chip ${LIFECYCLE_CHIP[row.lifecycle] ?? 'chip-neutral'}`}>
                  {text(`shops.lifecycle.${row.lifecycle}` as MessageKey)}
                </span>
                {row.profileStatus !== 'not_submitted' && (
                  <span
                    className={`chip ${row.profileStatus === 'approved' ? 'chip-success' : row.profileStatus === 'rejected' ? 'chip-error' : 'chip-warning'}`}
                  >
                    {text(`shops.profile.${row.profileStatus}` as MessageKey)}
                  </span>
                )}
              </div>
              {row.profileStatus === 'rejected' && (
                <form
                  className="toolbar"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void shop.run(async () => {
                      await call('POST', `/v1/retailers/${retailerId}/shops/${row.id}/name`, {
                        name: rename[row.id] ?? row.name,
                      });
                      await reload();
                    });
                  }}
                >
                  {row.profileReason && <p className="alert alert-warning">{row.profileReason}</p>}
                  <div className="field">
                    <label htmlFor={`rename-${row.id}`}>{text('shops.shopName')}</label>
                    <input
                      id={`rename-${row.id}`}
                      type="text"
                      value={rename[row.id] ?? row.name}
                      onChange={(event) => setRename({ ...rename, [row.id]: event.target.value })}
                    />
                  </div>
                  <button type="submit" className="button button-secondary">
                    {text('shops.rename')}
                  </button>
                </form>
              )}
              {row.lifecycle !== 'removed' && (
                <PosParkingForm
                  shopId={row.id}
                  retailerId={retailerId}
                  saved={row.posParking}
                  onSaved={reload}
                />
              )}
              {row.lifecycle !== 'removed' && <OpeningHoursSection retailerId={retailerId} shopId={row.id} />}
              {row.verification && (
                <CaseCard
                  title={`${text('ver.shop')} · ${row.name}`}
                  value={row.verification}
                  retailerId={retailerId}
                  onChange={() => void reload()}
                />
              )}
            </div>
          ))}
          {data.brands.length > 0 && (
            <form className="card" onSubmit={addShop}>
              <h3>{text('shops.addShop')}</h3>
              {!data.checklist.planSelected && <p className="alert alert-info">{text('shops.planNeeded')}</p>}
              {data.shops.filter((row) => row.lifecycle !== 'rejected').length > 0 && (
                <p className="alert alert-info">{text('shops.slotNeeded')}</p>
              )}
              <div className="field">
                <label htmlFor="shop-brand">{text('shops.brand')}</label>
                <select
                  id="shop-brand"
                  value={form.brandId}
                  onChange={(event) => setForm({ ...form, brandId: event.target.value })}
                >
                  {data.brands.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </div>
              {field('name', 'shops.shopName')}
              {field('addressLine', 'shops.address')}
              {field('city', 'shops.city')}
              {field('floorUnit', 'shops.floorUnit', false)}
              <p className="small muted">{text('shops.pinHint')}</p>
              <div className="grid-2">
                {COORDINATE_AXES.map((axis) => (
                  <CoordinateField
                    key={axis}
                    axis={axis}
                    value={form[axis]}
                    attempted={attempted}
                    inputRef={coordinateInputs[axis]}
                    onInvalid={() => setAttempted(true)}
                    onChange={(value) => setForm((current) => ({ ...current, [axis]: value }))}
                  />
                ))}
              </div>
              <PosParkingSelect
                id="shop-posParking"
                value={form.posParking}
                onChange={(posParking) => setForm({ ...form, posParking })}
              />
              <ErrorNote error={shop.error} />
              <button type="submit" className="button button-primary" disabled={shop.busy}>
                {text('shops.addShop')}
              </button>
            </form>
          )}
        </div>
      )}
    </>
  );
}
