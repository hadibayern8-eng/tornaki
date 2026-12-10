# Tornaki

Tornaki is an international retail loyalty platform, launching first in Lebanon. Retailers sign up on a public landing page and use a web portal to run loyalty programs and offers across their brands and shops. Customers earn and collect rewards in an iOS and Android app or on a mobile web claim page. Cashiers issue a QR code for each purchase.

## Status

No application code yet. The repository holds the project documentation, imported December 10, 2026. Progress is tracked in [docs/delivery/status.md](docs/delivery/status.md).

## Where to start

- **Documentation index:** [docs/README.md](docs/README.md). Every topic links from here to its authoritative file.
- **Business rules:** [docs/product/business-flow.md](docs/product/business-flow.md)
- **Current state and next task:** [docs/delivery/handover.md](docs/delivery/handover.md)
- **Working rules for Claude Code:** [CLAUDE.md](CLAUDE.md)

## Planned stack

TypeScript throughout: React Native for mobile, Next.js for web, NestJS for the API and worker, and managed PostgreSQL. It runs on AWS, starting with Docker Compose on Lightsail and moving to ECS on Fargate at scale. The full classification is in [docs/decisions/0001-technology-baseline.md](docs/decisions/0001-technology-baseline.md).
