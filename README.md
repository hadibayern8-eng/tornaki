# Tornaki

Tornaki is an international retail loyalty platform, launching first in Lebanon. Retailers sign up on a public landing page and use a web portal to run loyalty programs and offers across their brands and shops. Customers earn and collect rewards in an iOS and Android app or on a mobile web claim page. Cashiers issue a QR code for each purchase.

## Status

Two implementation phases are in place:

- **Phase 00, local foundation and CI:** a TypeScript workspace with an API, a worker, web and mobile apps, local PostgreSQL, migrations, synthetic fixtures and CI.
- **Phase 01, identity, tenants and permissions:** canonical users and linked identities, verified phone numbers, revocable sessions, server-side retailer and shop authorization, and English and Arabic sign-in screens. It runs with local fake providers; real providers are not connected.

Progress is tracked in [docs/delivery/status.md](docs/delivery/status.md).

## Quick start

Requires Node.js 24, Corepack and Docker.

```sh
corepack enable
pnpm install
pnpm local:up      # PostgreSQL, migrations and seed, API on :3000, worker
curl http://127.0.0.1:3000/v1/health/ready
```

All commands, environment variables and local fakes: [docs/operations/local-development.md](docs/operations/local-development.md).

## Where to start

- **Documentation index:** [docs/README.md](docs/README.md). Every topic links from here to its authoritative file.
- **Business rules:** [docs/product/business-flow.md](docs/product/business-flow.md)
- **Current state and next task:** [docs/delivery/handover.md](docs/delivery/handover.md)
- **Working rules for Claude Code:** [CLAUDE.md](CLAUDE.md)
- **Local development:** [docs/operations/local-development.md](docs/operations/local-development.md)

## Planned stack

TypeScript throughout: React Native for mobile, Next.js for web, NestJS for the API and worker, and managed PostgreSQL. It runs on AWS, starting with Docker Compose on Lightsail and moving to ECS on Fargate at scale. The full classification is in [docs/decisions/0001-technology-baseline.md](docs/decisions/0001-technology-baseline.md).
