'use client';

import { useCallback, useEffect, useState } from 'react';
import { Checklist, CaseStatusChip, SubscriptionStatusChip } from '../ui/summaries';
import type { CaseView } from './case-card';
import { useDashboard } from './context';
import { ErrorNote } from './shell';

export interface OverviewData {
  retailer: {
    id: string;
    legalName: string;
    tradeName: string | null;
    countryCode: string | null;
    taxRegistered: boolean | null;
  };
  eligibility: {
    billingSupported: boolean;
    activationSupported: boolean;
    verificationPolicy: { legalStatus: string } | null;
  };
  business: CaseView | null;
  brands: { id: string; name: string; thirdPartyBrand: boolean; verification: CaseView | null }[];
  shops: {
    id: string;
    name: string;
    brandId: string;
    lifecycle: string;
    profileStatus: string;
    profileReason: string | null;
    /** Whether staff can suspend a bill in the shop's POS (owner decision 42). */
    posParking: 'supported' | 'unsupported' | 'unknown';
    address: string | null;
    city: string | null;
    verification: CaseView | null;
  }[];
  subscription: { status: string; plan: string; paymentPendingConfirmation: boolean } | null;
  checklist: Record<
    'planSelected' | 'businessSubmitted' | 'brandCreated' | 'shopSubmitted' | 'shopApproved' | 'paid',
    boolean
  >;
}

/** Load the selected retailer's overview; reload() after any change. */
export function useOverview() {
  const { call, retailerId, errorText } = useDashboard();
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!retailerId) return;
    try {
      setData(await call<OverviewData>('GET', `/v1/retailers/${retailerId}/overview`));
      setError(null);
    } catch (failure) {
      setError(errorText(failure));
    }
  }, [call, retailerId, errorText]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

export function NoRetailer() {
  const { text, locale } = useDashboard();
  return (
    <div className="card">
      <p>{text('dash.noRetailer')}</p>
      <a className="button button-primary" href={`/${locale}/register/`}>
        {text('dash.register')}
      </a>
    </div>
  );
}

export function Banners({ subscription }: { subscription: OverviewData['subscription'] }) {
  const { text, locale, retailerId } = useDashboard();
  if (!subscription) return null;
  return (
    <>
      {subscription.paymentPendingConfirmation && (
        <p className="alert alert-warning" role="status">
          {text('dash.banner.pending')}
        </p>
      )}
      {subscription.status === 'frozen' && !subscription.paymentPendingConfirmation && (
        <div className="alert alert-error banner" role="status">
          <span>{text('dash.banner.frozen')}</span>
          <a
            className="button button-primary button-small"
            href={`/${locale}/dashboard/subscription/?retailer=${retailerId}`}
          >
            {text('dash.banner.payNow')}
          </a>
        </div>
      )}
    </>
  );
}

export function Overview() {
  const { text, locale, retailers, retailerId } = useDashboard();
  const { data, error } = useOverview();
  if (retailers.length === 0) return <NoRetailer />;
  const role = retailers.find((row) => row.id === retailerId)?.role;
  if (role && role !== 'owner') {
    return (
      <>
        <h1>{text('dash.title')}</h1>
        <p className="muted">
          <a href={`/${locale}/dashboard/staff/?retailer=${retailerId}`}>{text('dash.nav.staff')}</a>
        </p>
      </>
    );
  }
  return (
    <>
      <h1>{data?.retailer.tradeName ?? data?.retailer.legalName ?? text('dash.title')}</h1>
      <ErrorNote error={error} />
      {data && (
        <>
          <Banners subscription={data.subscription} />
          <div className="grid-2">
            <section className="card" aria-labelledby="setup-title">
              <h2 id="setup-title" style={{ marginBlockStart: 0 }}>
                {text('dash.checklist.title')}
              </h2>
              <Checklist
                locale={locale}
                items={[
                  { key: 'dash.checklist.plan', done: data.checklist.planSelected },
                  { key: 'dash.checklist.business', done: data.checklist.businessSubmitted },
                  { key: 'dash.checklist.brand', done: data.checklist.brandCreated },
                  { key: 'dash.checklist.shop', done: data.checklist.shopSubmitted },
                  { key: 'dash.checklist.approved', done: data.checklist.shopApproved },
                  { key: 'dash.checklist.paid', done: data.checklist.paid },
                ]}
              />
              <p className="small muted" style={{ marginBlockStart: 'var(--space-4)' }}>
                {text('dash.checklist.note')}
              </p>
            </section>
            <section className="card" aria-labelledby="status-title">
              <h2 id="status-title" style={{ marginBlockStart: 0 }}>
                {text('sub.status')}
              </h2>
              <dl className="facts">
                <dt>{text('dash.nav.subscription')}</dt>
                <dd>
                  {data.subscription ? (
                    <SubscriptionStatusChip locale={locale} status={data.subscription.status} />
                  ) : (
                    text('sub.noSubscription')
                  )}
                </dd>
                <dt>{text('ver.business')}</dt>
                <dd>
                  {data.business ? <CaseStatusChip locale={locale} status={data.business.status} /> : '—'}
                </dd>
                {data.shops.map((shop) => (
                  <div key={shop.id} style={{ display: 'contents' }}>
                    <dt>{shop.name}</dt>
                    <dd>
                      {shop.verification ? (
                        <CaseStatusChip locale={locale} status={shop.verification.status} />
                      ) : (
                        '—'
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              {data.eligibility.verificationPolicy && (
                <p className="small muted">{text('dash.legalPending')}</p>
              )}
              {!data.eligibility.activationSupported && (
                <p className="alert alert-info">{text('register.notEligible')}</p>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}
