import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Folder where the API's local WhatsApp fake writes codes during browser tests. */
export const CODE_SINK_DIR = join(tmpdir(), 'tornaki-e2e-codes');

/** Folder where the API's local mailbox writes contact-email codes during browser tests (phase 03). */
export const MAILBOX_DIR = join(tmpdir(), 'tornaki-e2e-mailbox');
