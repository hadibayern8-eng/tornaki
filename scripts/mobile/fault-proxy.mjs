#!/usr/bin/env node
// Local test tool for the Android emulator evidence (owner decision 52, P05-09): a pass-through HTTP
// proxy in front of the local API that can delay or fail chosen requests, so the app meets a slow short
// code or a failed notices read exactly as on a poor network. Node standard library only; synthetic data
// only; never for production or a shared environment.
//
//   node scripts/mobile/fault-proxy.mjs <listenPort> <apiBaseUrl> <rulesFile>
//
// The rules file is read again for every request, so a flow can change it between steps:
//   { "delay": [{ "method": "POST", "pathEndsWith": "/code", "ms": 6000 }],
//     "failOnce": [{ "method": "GET", "pathStartsWith": "/v1/me/notices" }] }
// A failed request is answered 503 with no API error code (an unknown outcome for the app), once per rule.
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, request as forward } from 'node:http';

const [port, base, rulesFile] = process.argv.slice(2);
if (!port || !base || !rulesFile) {
  console.error('usage: fault-proxy.mjs <listenPort> <apiBaseUrl> <rulesFile>');
  process.exit(2);
}
const target = new URL(base);
const read = () => {
  try {
    return JSON.parse(readFileSync(rulesFile, 'utf8'));
  } catch {
    return {};
  }
};
const matches = (rule, method, path) =>
  (!rule.method || rule.method === method) &&
  (!rule.pathEndsWith || path.split('?')[0].endsWith(rule.pathEndsWith)) &&
  (!rule.pathStartsWith || path.startsWith(rule.pathStartsWith));

createServer((incoming, outgoing) => {
  const rules = read();
  const path = incoming.url ?? '/';
  const fail = (rules.failOnce ?? []).findIndex((rule) => matches(rule, incoming.method, path));
  if (fail >= 0) {
    rules.failOnce.splice(fail, 1);
    writeFileSync(rulesFile, JSON.stringify(rules));
    console.log(`fail ${incoming.method} ${path}`);
    incoming.resume();
    outgoing.writeHead(503, { 'content-type': 'application/json' }).end('{}');
    return;
  }
  const delay = (rules.delay ?? []).find((rule) => matches(rule, incoming.method, path))?.ms ?? 0;
  const proxied = forward(
    {
      host: target.hostname,
      port: target.port,
      method: incoming.method,
      path,
      headers: { ...incoming.headers, host: target.host },
    },
    (answer) => {
      setTimeout(() => {
        if (delay) console.log(`delayed ${incoming.method} ${path} by ${delay} ms`);
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(outgoing);
      }, delay);
    },
  );
  proxied.on('error', () => outgoing.writeHead(502).end());
  incoming.pipe(proxied);
}).listen(Number(port), () => console.log(`fault proxy on ${port} -> ${base}`));
