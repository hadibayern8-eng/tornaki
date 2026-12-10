-- 0001_foundation: tenancy skeleton, durable job queue, outbox and worker heartbeats.
-- Phase 00 only. No business state: identities, roles, verification, billing, programs
-- and the loyalty ledger arrive with their own phases and migrations.

-- Tenancy skeleton (docs/architecture/overview.md: tenant = retailer, brand is
-- retailer-scoped, shop = one brand at one physical location). Composite unique keys
-- let later tables reference tenant-owned rows together with their retailer_id.
CREATE TABLE retailers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name   text NOT NULL CHECK (length(btrim(legal_name)) > 0),
  -- Synthetic records (fixtures, monitoring probes) are excluded from business reports.
  is_synthetic boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE brands (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id uuid NOT NULL REFERENCES retailers (id) ON DELETE RESTRICT,
  name        text NOT NULL CHECK (length(btrim(name)) > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT brands_retailer_id_id_key UNIQUE (retailer_id, id)
);

CREATE TABLE shops (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  retailer_id uuid NOT NULL,
  brand_id    uuid NOT NULL,
  name        text NOT NULL CHECK (length(btrim(name)) > 0),
  -- IANA zone for local business dates and opening hours; validated at the API boundary.
  time_zone   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shops_retailer_id_id_key UNIQUE (retailer_id, id),
  -- A shop's brand must belong to the same retailer.
  CONSTRAINT shops_brand_fkey FOREIGN KEY (retailer_id, brand_id)
    REFERENCES brands (retailer_id, id) ON DELETE RESTRICT
);

CREATE INDEX shops_brand_idx ON shops (retailer_id, brand_id);

-- Durable PostgreSQL job queue (approved for Launch; docs/decisions/0001).
CREATE TABLE jobs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL,
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  status       text NOT NULL DEFAULT 'queued'
                 CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'dead')),
  run_at       timestamptz NOT NULL DEFAULT now(),
  attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  locked_by    text,
  locked_until timestamptz,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Jobs due (docs/architecture/data-api.md, phase 00 row).
CREATE INDEX jobs_due_idx ON jobs (run_at) WHERE status = 'queued';

-- Transactional outbox, written in the same transaction as the business change.
CREATE TABLE outbox (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id     uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  topic        text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);

-- Unpublished outbox (docs/architecture/data-api.md, phase 00 row).
CREATE INDEX outbox_unpublished_idx ON outbox (id) WHERE published_at IS NULL;

-- Liveness record written by each worker process.
CREATE TABLE worker_heartbeats (
  worker_id    text PRIMARY KEY,
  started_at   timestamptz NOT NULL,
  last_beat_at timestamptz NOT NULL,
  beats        bigint NOT NULL DEFAULT 0 CHECK (beats >= 0)
);
