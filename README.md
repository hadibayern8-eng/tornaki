# Tornaki

Tornaki is an international retail loyalty platform, launching first in Lebanon. Retailers sign up on a public landing page and use a web portal to run loyalty programs and offers across their brands and shops. Customers earn and collect rewards in an iOS and Android app or on a mobile web claim page. Cashiers issue a QR code for each purchase.

## Status

| Phase | Scope | State |
|---|---|---|
| 00 | Local foundation and CI | Done |
| 01 | Identity, tenants and permissions | Done |
| 02 | Retailer onboarding, verification and subscription | Done |
| 03 | Loyalty programs and ledger | Accepted by the project owner |
| 04 | Checkout, web claim and settlement | Accepted by the project owner (December 22, 2026, at `0b8f549`) |
| 05 | Returns, rewards, complaints and wallet | Accepted by the project owner (December 23, 2026, at `e9586e7`) |
| 06 | Discovery, campaigns and reporting | Checkpoints 1 to 3 accepted; checkpoints 4 to 9 on hold while the app follows the approved mobile design ([current state](docs/delivery/status.md), [readiness review](docs/delivery/phase-06-readiness.md)) |
| 07 | Deployment, monitoring and recovery | Not started |
| 08 | End-to-end qualification and handover | Not started |

Everything runs locally with synthetic data. Sign-in, WhatsApp, payments, email, storage, malware scanning and accounting use local fakes. Nothing is deployed, and no real provider, physical device or production behavior has been verified. What must happen first is in [release readiness](docs/delivery/release-readiness.md).

The authoritative record, with evidence, is [docs/delivery/status.md](docs/delivery/status.md).

## Quick start

Requires Node.js 24, Corepack and Docker.

```sh
corepack enable
pnpm install
pnpm local:up      # PostgreSQL, migrations and seed, API on :3000, worker
curl http://127.0.0.1:3000/v1/health/ready
```

| Part | Start it |
|---|---|
| Website, retailer dashboard and shopper pages | `pnpm --filter @tornaki/web dev -- --port 3001`, then `http://localhost:3001/en/` |
| Customer and cashier app (Expo Go) | `pnpm --filter @tornaki/mobile start` |
| Checkout demonstration | [Steps and synthetic accounts](docs/operations/local-development.md#checkout-demonstration-phase-04) |

All commands, environment variables and local fakes: [docs/operations/local-development.md](docs/operations/local-development.md).

## Where to start

- **Documentation index:** [docs/README.md](docs/README.md). Every topic links from here to its authoritative file.
- **Business rules:** [docs/product/business-flow.md](docs/product/business-flow.md)
- **Current state and next task:** [docs/delivery/handover.md](docs/delivery/handover.md)
- **Working rules for Claude Code:** [CLAUDE.md](CLAUDE.md)
- **Local development:** [docs/operations/local-development.md](docs/operations/local-development.md)

## Planned stack

TypeScript throughout: React Native for mobile, Next.js for web, NestJS for the API and worker, and managed PostgreSQL. It runs on AWS, starting with Docker Compose on Lightsail and moving to ECS on Fargate at scale. The full classification is in [docs/decisions/0001-technology-baseline.md](docs/decisions/0001-technology-baseline.md).
