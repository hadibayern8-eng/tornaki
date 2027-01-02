#!/usr/bin/env node
// Local test tool for the Android emulator evidence (owner decision 89): the customer's phone, which an emulator
// cannot have. It stands between the app and the local API, remembers the purchase QR the API last issued, in memory
// only and never printed, and scans and claims it as a synthetic customer when a flow asks. Node standard library
// only; synthetic data only; never for production or a shared environment.
//
//   node scripts/mobile/scan-proxy.mjs <listenPort> <apiBaseUrl>
//   POST http://127.0.0.1:<listenPort>/__scan     (from a Maestro flow: http.post)
import { createServer, request as forward } from 'node:http';

const [port, base] = process.argv.slice(2);
if (!port || !base) {
  console.error('usage: scan-proxy.mjs <listenPort> <apiBaseUrl>');
  process.exit(2);
}
const target = new URL(base);
if (!['127.0.0.1', 'localhost'].includes(target.hostname)) {
  console.error('scan-proxy.mjs works with a local API only');
  process.exit(2);
}
let claimUrl = null;
let n = 0;

async function post(path, body, token) {
  const response = await fetch(new URL(path, target), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token
        ? { authorization: `Bearer ${token}`, 'idempotency-key': `scan-${Date.now()}-${(n += 1)}` }
        : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return response.json();
}
async function scan() {
  if (!claimUrl) throw new Error('no purchase QR yet');
  const { pendingToken } = await post('/v1/claims/scan', {
    qrToken: claimUrl.slice(claimUrl.indexOf('#t=') + 3),
  });
  const { accessToken } = await post('/v1/auth/sessions', {
    credential: 'fake-synthetic-customer-1',
    client: 'mobile',
  });
  await post('/v1/claims', { pendingToken }, accessToken);
}

createServer((incoming, outgoing) => {
  if (incoming.url === '/__scan') {
    scan().then(
      () => outgoing.writeHead(200).end('scanned'),
      (error) => {
        console.log(`scan failed: ${error.message}`);
        outgoing.writeHead(409).end(error.message);
      },
    );
    return;
  }
  const proxied = forward(
    {
      host: target.hostname,
      port: target.port,
      method: incoming.method,
      path: incoming.url,
      headers: { ...incoming.headers, host: target.host },
    },
    (answer) => {
      outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
      const chunks = [];
      answer.on('data', (chunk) => {
        chunks.push(chunk);
        outgoing.write(chunk);
      });
      answer.on('end', () => {
        outgoing.end();
        if (incoming.method !== 'POST') return;
        try {
          claimUrl = JSON.parse(Buffer.concat(chunks).toString('utf8')).qr?.claimUrl ?? claimUrl;
        } catch {
          // Not an answer with a QR.
        }
      });
    },
  );
  proxied.on('error', () => outgoing.writeHead(502).end());
  incoming.pipe(proxied);
}).listen(Number(port), () => console.log(`scan proxy on ${port} -> ${base}`));
