'use client';

import { useCallback, useEffect, useState } from 'react';
import { rewardCurrencyMismatch } from '@tornaki/domain/programs';
import type { MessageKey } from '@tornaki/i18n';
import { useDashboard } from '../context';
import { ErrorNote, useAction } from '../shell';
import { PHASE_CHIP, ltr, type Builder, type Detail, type ProgramView } from './model';
import { TermsPreview } from './terms-preview';

/** A date and time in the program's own zone, in the dashboard language. */
function useStamp() {
  const { locale } = useDashboard();
  return (iso: string, zone: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: zone,
    }).format(new Date(iso));
}

/**
 * Live extension: the server's preview (which applies every check the extension itself applies)
 * is shown with both deadlines before the owner confirms.
 */
function ExtensionForm({ detail, onExtended }: { detail: Detail; onExtended: (next: Detail) => void }) {
  const { text, call, retailerId } = useDashboard();
  const stamp = useStamp();
  const extend = useAction();
  const program = detail.program;
  const [newEnd, setNewEnd] = useState('');
  const [preview, setPreview] = useState<{
    previousEndsAt: string;
    newEndsAt: string;
    outcome: string;
    timeZone: string;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <form
      className="card stack"
      aria-labelledby="extend-title"
      onSubmit={(event) => {
        event.preventDefault();
        void extend.run(async () => {
          setNotice(null);
          setPreview(
            await call('POST', `/v1/retailers/${retailerId}/programs/${program.id}/extension-preview`, {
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
                    `/v1/retailers/${retailerId}/programs/${program.id}/extend`,
                    { endDate: newEnd },
                  );
                  onExtended(result);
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
  );
}

/** Content corrections: name, description or emblem only; each is a new version. */
function CorrectionForm({
  programId,
  onCorrected,
}: {
  programId: string;
  onCorrected: (next: Detail) => void;
}) {
  const { text, call, retailerId } = useDashboard();
  const correct = useAction();
  const [correction, setCorrection] = useState({ name: '', description: '', reason: '' });
  return (
    <form
      className="card stack"
      aria-labelledby="correct-title"
      onSubmit={(event) => {
        event.preventDefault();
        void correct.run(async () => {
          onCorrected(
            await call<Detail>('POST', `/v1/retailers/${retailerId}/programs/${programId}/corrections`, {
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
  );
}

function VersionHistory({ detail }: { detail: Detail }) {
  const { text } = useDashboard();
  const stamp = useStamp();
  if (detail.versions.length === 0) return null;
  return (
    <section className="card" aria-labelledby="versions-title">
      <h3 id="versions-title">{text('prog.detail.versions')}</h3>
      <table className="data">
        <tbody>
          {detail.versions.map((version) => (
            <tr key={version.version}>
              <td dir="ltr">v{version.version}</td>
              <td>{text(`prog.version.${version.changeKind}` as MessageKey)}</td>
              <td>{stamp(version.createdAt, detail.program.terms.schedule.timeZone)}</td>
              <td>{version.reason ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function ProgramDetail({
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
  const { text, call, retailerId } = useDashboard();
  const [detail, setDetail] = useState<Detail | null>(null);
  const load = useAction();
  const publish = useAction();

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
  // Revision R15: a draft stored before the rule may pay a fixed discount in another currency
  // than its spend condition. It is shown exactly as stored, explained, and not offered for
  // publication (the server refuses it too). Published terms are history and are never flagged.
  const { earning, reward } = program.terms;
  const mismatch =
    program.status === 'draft' &&
    earning.mechanic !== 'stamps' &&
    reward.kind === 'discount' &&
    'currency' in reward &&
    rewardCurrencyMismatch(earning, reward)
      ? { spend: earning.currency, reward: reward.currency }
      : null;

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
        <span className="chip chip-neutral">{text(`prog.template.${program.template}` as MessageKey)}</span>
      </div>
      <p className="muted">{program.brand.name}</p>
      <TermsPreview terms={program.terms} shops={program.shops.map((shop) => shop.name)} />
      {mismatch && (
        <p className="alert alert-error" role="status">
          {text('prog.currency.mismatchDetail', {
            spend: ltr(mismatch.spend),
            reward: ltr(mismatch.reward),
          })}
        </p>
      )}
      {program.status === 'draft' && (
        <div className="row">
          <button type="button" className="button button-secondary" onClick={() => onEdit(program)}>
            {text('prog.builder.edit')}
          </button>
          {builder.canPublish && (
            <button
              type="button"
              className="button button-primary"
              disabled={publish.busy || mismatch !== null}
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
          <ExtensionForm detail={detail} onExtended={setDetail} />
          <CorrectionForm programId={program.id} onCorrected={setDetail} />
        </>
      )}
      <VersionHistory detail={detail} />
    </div>
  );
}
