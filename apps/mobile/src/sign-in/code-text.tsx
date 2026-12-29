import { StyleSheet, Text } from 'react-native';
import { CATALOGS, countForm, isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import type { CodeStanding } from './challenge';
import { RESEND_WAIT_MS, waitText } from './resend-wait';

/** The page of a code in each state: its title, and its sentence with the masked number in it. */
export const CODE_PAGES: Record<CodeStanding, { title: MessageKey; body: MessageKey }> = {
  open: { title: 'verify.title', body: 'verify.body' },
  expired: { title: 'signIn.code.expired.title', body: 'signIn.code.ended.body' },
  locked: { title: 'signIn.code.locked.title', body: 'signIn.code.ended.body' },
  unconfirmed: { title: 'signIn.code.unconfirmed.title', body: 'signIn.code.unconfirmed.body' },
  notSent: { title: 'signIn.code.notSent.title', body: 'signIn.code.notSent.body' },
};

/** Seconds for the usual wait, a clock for the longer ones of the hourly and daily limits. */
export function waitingText(locale: Locale, ms: number): string {
  if (ms > RESEND_WAIT_MS) return t(locale, 'signIn.code.resendAfter', { time: isolateLtr(waitText(ms)) });
  const seconds = Math.ceil(ms / 1000);
  return t(locale, `verify.resendIn.${countForm(locale, seconds)}`, { seconds });
}

/** The sentence of a code's state, with the masked number set apart in it. */
export function CodeSentence({
  locale,
  standing,
  phone,
}: {
  locale: Locale;
  standing: CodeStanding;
  phone: string;
}) {
  const [before = '', after = ''] = CATALOGS[locale][CODE_PAGES[standing].body].split('{phone}');
  return (
    <>
      {before}
      <Text style={styles.phone}>{isolateLtr(phone)}</Text>
      {after}
    </>
  );
}

const styles = StyleSheet.create({ phone: { writingDirection: 'ltr', fontWeight: '700' } });
