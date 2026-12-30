import type { MessageKey } from '@tornaki/i18n';
import type { CleanupCause, Notice } from '../sign-in-flow';

/** What the next page says about a session that ended on this device. */
export const NOTICE_TEXT: Record<Notice, MessageKey> = {
  signInAgain: 'signIn.signInAgain',
  signedOutUnconfirmed: 'signIn.signedOut.unconfirmed',
  sessionNotSaved: 'signIn.sessionNotSaved',
  methodRemoved: 'signIn.methodRemoved',
  removalUnknown: 'signIn.removalUnknown',
};

/**
 * What the page of an unfinished cleanup says for each cause (owner decision 71B, C3-04). Its button only deletes
 * what is left on the device, so it reads "Try again" only where that is what the customer asked for: to sign out.
 */
export const CLEANUP_TEXT: Record<
  CleanupCause,
  { title: MessageKey; message: MessageKey; action: MessageKey }
> = {
  signIn: {
    title: 'signIn.cleanup.signIn.title',
    message: 'signIn.cleanup.signIn.message',
    action: 'signIn.cleanup.finish',
  },
  refresh: {
    title: 'signIn.cleanup.refresh.title',
    message: 'signIn.cleanup.refresh.message',
    action: 'signIn.cleanup.finish',
  },
  signOut: {
    title: 'signIn.cleanup.signOut.title',
    message: 'signIn.cleanup.signOut.message',
    action: 'signIn.retry',
  },
  other: {
    title: 'signIn.cleanup.other.title',
    message: 'signIn.cleanup.other.message',
    action: 'signIn.cleanup.finish',
  },
};
