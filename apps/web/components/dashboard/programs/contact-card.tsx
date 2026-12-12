'use client';

import { useState } from 'react';
import { useDashboard } from '../context';
import { ErrorNote, useAction } from '../shell';
import type { Builder } from './model';

/** Contact details the business flow verifies before the first program goes live. */
export function ContactCard({ builder, onChange }: { builder: Builder; onChange: () => void }) {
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
