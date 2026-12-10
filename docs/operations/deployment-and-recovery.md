# Environments, deployment and recovery

> **Authority.** This is an implementation contract derived from the [business flow](../product/business-flow.md). Where the two differ, the business flow governs business behavior.

Use local Compose for API, worker, PostgreSQL and isolated provider substitutes. Use separate credentials and synthetic seed data. Create reproducible infrastructure definitions. Deploy changes via versioned immutable images and migration checks; preserve rollback compatibility. Review provisioned service costs before paid actions.

| Stage | Deploy and verify |
|---|---|
| Launch | Lightsail, one server and encrypted managed PostgreSQL, S3, CloudFront/WAF, Lambda identity challenges, GuardDuty. Test TLS, DB-backed limits and wake-ups, backup age, receipt fallback and one-host outage. Founder/team coverage is best effort. |
| Growth | Redundant Lightsail application instances, ALB with HTTPS targets, HA database, on-demand mirrored staging. Roll one instance at a time. Drill instance loss and stage cutover. |
| Scale | ECR digest, independent ECS API/worker services, one-off migration task, ALB, RDS Multi-AZ, Valkey, private egress, staged rollback. Test degraded cache and Ireland full-service recovery. |

Track capacity at ~100 and ~1,000 retailers but move earlier when measured p95, ~70% tested saturation or retailer service obligations require it. Keep the (4) cost table as the planning reference. Do not substitute the earlier ECS-only budget.

Instrument checkout outcomes/latency, poll connections, database contention, OTP tier and quota, outbox age, payment reconciliation, SES bounces, push errors, restore age and synthetic failures. Also track cashier scan-to-confirmation latency (p95 against the proposed two-second target), replayed and duplicate claim attempts as a separate count from expired QRs and unexpected errors, the oldest queued job, WhatsApp send failures, open database connections against the pool limit, and failures by provider and operation. Grafana externally exercises dedicated synthetic tenants; Crashlytics tracks app releases. Follow master probe schedule: one checkout every minute, two every five minutes, landing/readiness every ten minutes from three regions. Alert ownership and a status communication path are required.

Runbook order: assess impact → protect confirmed state and pause unsafe promotions → inform affected shops of receipt fallback → recover service → reconcile pending POS sales, payments and held slots → verify synthetic and real aggregate signals → record incident and follow-up. During a Frankfurt-wide outage Launch/Growth may lose login and checkout until the primary returns. Ireland backups target 24-hour data freshness; full-service eight-hour recovery applies at Scale after a tested drill. Test keys, identity mappings, deletion replay, webhook dedup, DNS, cashier login and a settled purchase. Store redacted drill evidence outside production. No uptime promises from theoretical targets.

## Database redundancy by stage

Governing sections: business flow *Production release and recovery by stage*, *Recovery and monitoring* and *Recovery and paging*. Backup copies, failover standbys and read replicas each solve a different problem; none substitutes for another.

| Mechanism | What it protects against | Stage |
|---|---|---|
| Automated backups with point-in-time restore (7 days on Lightsail, 35 days on RDS) | Corruption, operator error and loss of the database, within the primary region | Launch onward |
| Daily encrypted dump to S3 in Ireland under a separate account | Loss of the primary region or account. Targets at most 24 hours of data loss. | Launch onward |
| High-availability standby with automatic failover | Failure of a database host, and of an availability zone on RDS. A standby copies corruption, so it is not a backup. | Growth (high-availability Lightsail PostgreSQL); Scale (RDS Multi-AZ) |
| Ireland as the full recovery region | Regional loss with full service restored; eight-hour target only after a tested drill | Scale |
| Read replica | Reporting load competing with checkout. It is not a failover target. | Deferred until reporting measurably slows checkout |

The Launch design provides recovery from backup only. Losing the server or database is an outage, with a restore target of about one hour and up to five minutes of data loss.

## Release rollback and runtime provider failures

A **release rollback** responds to an unhealthy deployment of Tornaki's own code. A **provider failure** is an external service misbehaving while Tornaki is healthy. Provider failures are handled in the application under [provider failure behavior](../architecture/integrations.md#provider-failure-behavior) and never trigger a rollback.

| Stage | Release rollback |
|---|---|
| Launch | Readiness checks gate the new containers. Roll back by redeploying the previous image digest with Docker Compose. Migrations are backward compatible, so the previous image runs on the new schema. |
| Growth | Roll one instance at a time behind the load balancer's health checks. Roll back by redeploying the previous image to each instance. |
| Scale | ECS deployment circuit breaker with automatic rollback to the previous task definition. One locked one-off migration task runs before traffic moves. Destructive schema changes wait until the previous version retires. |

When a provider degradation affects shoppers or cashiers, follow the incident runbook order above. The pause-unsafe-promotions step applies to provider outages as well as platform outages. Tests: OPS-02 for rollback; PRV-01 and BILL-04 for provider failures ([test strategy](../testing/test-strategy.md)).
