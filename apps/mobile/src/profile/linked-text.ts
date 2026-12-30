import type { Ui } from '../customer-page';
import type { LinkedMethodView } from './account-access';

/** When it was linked: with the time where the account has two of one provider, which nothing else tells apart. */
export function linkedDate(ui: Ui, shown: LinkedMethodView, methods: readonly LinkedMethodView[]): string {
  const twin = methods.some(({ id, method }) => method === shown.method && id !== shown.id);
  return twin ? ui.date(shown.linkedAt) : ui.day(shown.linkedAt);
}

export function linkedText(ui: Ui, shown: LinkedMethodView, methods: readonly LinkedMethodView[]): string[] {
  const linked = ui.text('access.linked', { date: linkedDate(ui, shown, methods) });
  return shown.current ? [linked, ui.text('methods.current')] : [linked];
}
