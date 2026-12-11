'use client';

import { useState, type FormEvent } from 'react';
import type { MessageKey } from '@tornaki/i18n';
import { CaseCard } from './case-card';
import { useDashboard } from './context';
import { NoRetailer, useOverview } from './overview';
import { ErrorNote, useAction } from './shell';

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
  const [form, setForm] = useState({
    brandId: '',
    name: '',
    addressLine: '',
    city: '',
    floorUnit: '',
    latitude: '',
    longitude: '',
  });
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
    void shop.run(async () => {
      await call('POST', `/v1/retailers/${retailerId}/shops`, {
        brandId: form.brandId || data?.brands[0]?.id,
        name: form.name,
        timeZone: 'Asia/Beirut',
        addressLine: form.addressLine,
        city: form.city,
        countryCode: data?.retailer.countryCode ?? 'LB',
        latitude: Number(form.latitude),
        longitude: Number(form.longitude),
        floorUnit: form.floorUnit || undefined,
      });
      setForm({
        brandId: '',
        name: '',
        addressLine: '',
        city: '',
        floorUnit: '',
        latitude: '',
        longitude: '',
      });
      await reload();
    });
  };

  const field = (key: keyof typeof form, label: MessageKey, type = 'text', required = true) => (
    <div className="field">
      <label htmlFor={`shop-${key}`}>{text(label)}</label>
      <input
        id={`shop-${key}`}
        type={type}
        step={type === 'number' ? 'any' : undefined}
        required={required}
        dir={type === 'number' ? 'ltr' : undefined}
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
              {field('floorUnit', 'shops.floorUnit', 'text', false)}
              <p className="small muted">{text('shops.pinHint')}</p>
              <div className="grid-2">
                {field('latitude', 'shops.latitude', 'number')}
                {field('longitude', 'shops.longitude', 'number')}
              </div>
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
