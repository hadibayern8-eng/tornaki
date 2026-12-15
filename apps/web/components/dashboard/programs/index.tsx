'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ProgramTemplateId } from '@tornaki/domain/programs';
import type { MessageKey } from '@tornaki/i18n';
import { useDashboard } from '../context';
import { NoRetailer } from '../overview';
import { ErrorNote, useAction } from '../shell';
import { ContactCard } from './contact-card';
import { PHASE_CHIP, emptyForm, formFromTerms, ltr, type Builder, type ProgramView } from './model';
import { ProgramDetail } from './program-detail';
import { ProgramForm } from './program-form';
import { TemplatePicker } from './template-picker';

/**
 * Loyalty programs (phase 03; business flow: Creating a loyalty program, Program template
 * catalog). Choose a template, configure its conditions, the reward and shops, the dates; preview
 * the customer terms; save a draft. Managers prepare drafts for their shops; the owner publishes
 * with MFA, corrects content and extends a live program within paid coverage. The server decides
 * every rule; this page shows its answers.
 */
type View =
  | { kind: 'list' }
  | { kind: 'choose'; template: ProgramTemplateId | null }
  | { kind: 'new'; template: ProgramTemplateId }
  | { kind: 'edit'; program: ProgramView }
  | { kind: 'detail'; id: string };

export function Programs() {
  const { text, call, retailerId, retailers, locale } = useDashboard();
  const [builder, setBuilder] = useState<Builder | null>(null);
  const [programs, setPrograms] = useState<ProgramView[] | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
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

  const content = () => {
    if (!builder || !programs) return !load.error && <p className="muted">{text('common.loading')}</p>;
    switch (view.kind) {
      case 'choose':
        return (
          <div className="stack">
            <TemplatePicker
              templates={builder.templates}
              selected={view.template}
              onChoose={(template) => setView({ kind: 'new', template })}
            />
            <div>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setView({ kind: 'list' })}
              >
                {text('prog.cancel')}
              </button>
            </div>
          </div>
        );
      case 'new':
      case 'edit':
        return (
          <ProgramForm
            key={view.kind === 'new' ? view.template : view.program.id}
            builder={builder}
            initial={
              view.kind === 'edit'
                ? formFromTerms(view.program, locale)
                : emptyForm(builder, view.template, locale)
            }
            editing={view.kind === 'edit' ? view.program : null}
            onSaved={(id) => {
              void reload();
              setView({ kind: 'detail', id });
            }}
            onCancel={() => setView({ kind: 'list' })}
            onChangeTemplate={
              view.kind === 'new' ? () => setView({ kind: 'choose', template: view.template }) : null
            }
          />
        );
      case 'detail':
        return (
          <ProgramDetail
            id={view.id}
            builder={builder}
            onBack={() => {
              void reload();
              setView({ kind: 'list' });
            }}
            onEdit={(program) => setView({ kind: 'edit', program })}
          />
        );
      case 'list':
        return (
          <div className="stack">
            <ContactCard builder={builder} onChange={() => void reload()} />
            <div>
              <button
                type="button"
                className="button button-primary"
                disabled={builder.brands.length === 0 || builder.templates.length === 0}
                onClick={() => setView({ kind: 'choose', template: null })}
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
                      {text(`prog.template.${program.template}` as MessageKey)} · {program.brand.name} ·{' '}
                      {program.phase === 'scheduled'
                        ? text('prog.list.starts', { date: ltr(program.terms.schedule.startDate) })
                        : text('prog.list.ends', { date: ltr(program.terms.schedule.endDate) })}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
    }
  };

  return (
    <>
      <h1>{text('prog.title')}</h1>
      <p className="muted">{text('prog.intro')}</p>
      <ErrorNote error={load.error} />
      {content()}
    </>
  );
}
