'use client';

import type { ProgramTemplateId } from '@tornaki/domain/programs';
import type { MessageKey } from '@tornaki/i18n';
import { Gift, Receipt, StampIcon, Star } from '../../ui/icons';
import { useDashboard } from '../context';

/**
 * The first builder step: one card per Basic template the plan offers (business flow: Program
 * template catalog). Each card is a radio, so the choice works with the keyboard and a screen
 * reader; the icons are decorative.
 */
const VISUAL: Record<ProgramTemplateId, () => React.JSX.Element> = {
  item_stamp_card: StampIcon,
  visit_card: Receipt,
  spend_target: Star,
};

export function TemplatePicker({
  templates,
  selected,
  onChoose,
}: {
  templates: { id: ProgramTemplateId }[];
  selected: ProgramTemplateId | null;
  onChoose: (template: ProgramTemplateId) => void;
}) {
  const { text } = useDashboard();
  return (
    <fieldset className="card template-picker">
      <legend>
        <h2>{text('prog.template.title')}</h2>
      </legend>
      <p className="muted">{text('prog.template.intro')}</p>
      <div className="template-grid">
        {templates.map(({ id }) => {
          const Icon = VISUAL[id];
          return (
            <label key={id} className={`template-card${selected === id ? ' is-selected' : ''}`}>
              <input
                type="radio"
                name="template"
                value={id}
                checked={selected === id}
                onChange={() => onChoose(id)}
              />
              <span className="template-icon">
                <Icon />
                {id === 'visit_card' && (
                  <span className="template-badge">
                    <Gift />
                  </span>
                )}
              </span>
              <span className="template-name">{text(`prog.template.${id}` as MessageKey)}</span>
              <span className="template-summary">{text(`prog.template.${id}.summary` as MessageKey)}</span>
              <span className="template-example small muted">
                {text(`prog.template.${id}.example` as MessageKey)}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
