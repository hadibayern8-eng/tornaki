#!/usr/bin/env node
// Runs the Maestro mobile flows (owner decision 26) against Tornaki in Expo Go on Android or iOS.
// One flow file serves both platforms; this script supplies the platform's Expo Go app ID and the
// Metro URL, waits (bounded) for Metro, and on Android maps the emulator's port 8081 to the host.
//
// Usage: node scripts/mobile/run-maestro.mjs <android|ios> [flow files...]
// Defaults: flow apps/mobile/e2e/smoke.yaml; output in .local/maestro/<platform>.
// Environment: MAESTRO_DEVICE (adb serial or simulator UDID), METRO_PORT (8081),
//              MAESTRO_OUTPUT (output folder), METRO_TIMEOUT_SECONDS (120).
// Needs Metro started with: pnpm --filter @tornaki/mobile start --localhost
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const EXPO_GO_APP_ID = { android: 'host.exp.exponent', ios: 'host.exp.Exponent' };

const [platform, ...flowArgs] = process.argv.slice(2);
if (!(platform in EXPO_GO_APP_ID)) {
  console.error('usage: node scripts/mobile/run-maestro.mjs <android|ios> [flow files...]');
  process.exit(2);
}

const port = Number(process.env.METRO_PORT ?? 8081);
const device = process.env.MAESTRO_DEVICE;
const output = resolve(process.env.MAESTRO_OUTPUT ?? `.local/maestro/${platform}`);
const flows = flowArgs.length > 0 ? flowArgs : ['apps/mobile/e2e/smoke.yaml'];
// The iOS Simulator shares the Mac's loopback; the Android emulator reaches it through adb reverse.
// The query parameters hide Expo Go's floating button and first-run developer menu.
const appUrl = `exp://127.0.0.1:${port}?__expo_disable_fab=1&__expo_disable_onboarding=1`;

async function waitForMetro() {
  const deadline = Date.now() + Number(process.env.METRO_TIMEOUT_SECONDS ?? 120) * 1000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/status`);
      if ((await response.text()).includes('packager-status:running')) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((done) => setTimeout(done, 2000));
  }
  console.error(`Metro did not answer on http://127.0.0.1:${port}/status in time.`);
  process.exit(1);
}

await waitForMetro();

if (platform === 'android') {
  const adb = ['reverse', `tcp:${port}`, `tcp:${port}`];
  const result = spawnSync('adb', device ? ['-s', device, ...adb] : adb, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

mkdirSync(output, { recursive: true });
const args = [
  ...(device ? ['--device', device] : []),
  'test',
  ...flows,
  '-e',
  `APP_ID=${EXPO_GO_APP_ID[platform]}`,
  '-e',
  `APP_URL=${appUrl}`,
  // Extra flow variables (phase 05 evidence flows): MAESTRO_ENV_CODE=… becomes -e CODE=….
  ...Object.entries(process.env)
    .filter(([name]) => name.startsWith('MAESTRO_ENV_'))
    .flatMap(([name, value]) => ['-e', `${name.slice('MAESTRO_ENV_'.length)}=${value}`]),
  '--format',
  'junit',
  '--output',
  resolve(output, 'junit.xml'),
  '--test-output-dir',
  output,
];

// On Windows maestro is a .bat file, which Node can only start through the shell; quote every
// argument so cmd.exe does not treat the & in the URL as a command separator.
const windows = process.platform === 'win32';
const child = spawn('maestro', windows ? args.map((arg) => `"${arg}"`) : args, {
  stdio: 'inherit',
  shell: windows,
});
child.on('exit', (code) => process.exit(code ?? 1));
