'use client';

import { useState } from 'react';
import type { MessageKey } from '@tornaki/i18n';
import { CaseStatusChip } from '../ui/summaries';
import { useDashboard } from './context';
import { ErrorNote, useAction } from './shell';

export interface CaseView {
  id: string;
  subject: 'business' | 'brand' | 'shop';
  status: string;
  reason: string | null;
  required: string[];
  optional: string[];
  evidence: { id: string; requirementCode: string; scanStatus: string; byteSize: number }[];
}

const TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

const SCAN_CHIP: Record<string, string> = {
  clean: 'chip-success',
  quarantined: 'chip-info',
  rejected: 'chip-error',
};

/**
 * One verification case: its status and reviewer's note, each requested document with a
 * per-file upload state (a failed file can be retried on its own), and submit or resubmit.
 */
export function CaseCard({
  title,
  value,
  retailerId,
  onChange,
}: {
  title: string;
  value: CaseView;
  retailerId: string;
  onChange: () => void;
}) {
  const { text, call } = useDashboard();
  const { busy, error, run, setError } = useAction();
  const [uploading, setUploading] = useState<string | null>(null);
  const editable = value.status === 'draft' || value.status === 'info_requested';
  const latest = (code: string) => value.evidence.filter((item) => item.requirementCode === code).at(-1);

  const upload = (code: string, file: File | undefined) => {
    if (!file) return;
    if (!TYPES.includes(file.type)) return setError(text('error.evidence_type_unsupported'));
    if (file.size > 5 * 1024 * 1024) return setError(text('error.evidence_too_large'));
    setUploading(code);
    void run(async () => {
      try {
        await call('POST', `/v1/retailers/${retailerId}/cases/${value.id}/evidence`, {
          requirementCode: code,
          contentType: file.type,
          dataBase64: await toBase64(file),
        });
        onChange();
      } finally {
        setUploading(null);
      }
    });
  };

  const row = (code: string, required: boolean) => {
    const item = latest(code);
    return (
      <div className="requirement" key={code}>
        <div>
          <strong>{text(`req.${code}` as MessageKey)}</strong>
          <div className="row small">
            <span className="muted">{text(required ? 'ver.required' : 'ver.optional')}</span>
            {item && (
              <span className={`chip ${SCAN_CHIP[item.scanStatus] ?? 'chip-neutral'}`}>
                {text(`ver.scan.${item.scanStatus}` as MessageKey)}
              </span>
            )}
            {uploading === code && <span className="chip chip-info">{text('common.loading')}</span>}
          </div>
        </div>
        {editable && (
          <label className="button button-secondary button-small file-button">
            {text(item ? 'ver.replace' : 'ver.upload')}
            <input
              type="file"
              accept={TYPES.join(',')}
              disabled={busy}
              onChange={(event) => upload(code, event.target.files?.[0])}
            />
          </label>
        )}
      </div>
    );
  };

  return (
    <section className="card" aria-label={title}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        <CaseStatusChip locale={useDashboard().locale} status={value.status} />
      </div>
      {value.reason && (
        <p className={`alert ${value.status === 'rejected' ? 'alert-error' : 'alert-warning'}`}>
          <strong>{text('ver.reason')}: </strong>
          {value.reason}
        </p>
      )}
      {editable && <p className="small muted">{text('ver.fileHint')}</p>}
      <div>
        {value.required.map((code) => row(code, true))}
        {editable && value.status === 'info_requested' && value.optional.map((code) => row(code, false))}
      </div>
      <ErrorNote error={error} />
      {editable && (
        <button
          type="button"
          className="button button-primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await call('POST', `/v1/retailers/${retailerId}/cases/${value.id}/submit`);
              onChange();
            })
          }
        >
          {text(value.status === 'info_requested' ? 'ver.resubmit' : 'ver.submit')}
        </button>
      )}
      {value.status === 'rejected' && value.subject !== 'shop' && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await call('POST', `/v1/retailers/${retailerId}/cases/${value.id}/reopen`);
              onChange();
            })
          }
        >
          {text('ver.reopen')}
        </button>
      )}
    </section>
  );
}
