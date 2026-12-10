import type { ColumnType, Generated } from 'kysely';

/**
 * Row types for the tables created by db/migrations. Keep in step with the SQL:
 * the migration files are the source of truth for the schema.
 */
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;

export interface SchemaMigrationsTable {
  version: string;
  checksum: string;
  applied_at: Generated<Date>;
}

export interface RetailersTable {
  id: string;
  legal_name: string;
  is_synthetic: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface BrandsTable {
  id: string;
  retailer_id: string;
  name: string;
  created_at: Generated<Date>;
}

export interface ShopsTable {
  id: string;
  retailer_id: string;
  brand_id: string;
  name: string;
  time_zone: string;
  created_at: Generated<Date>;
}

export interface JobsTable {
  id: Generated<string>;
  kind: string;
  payload: ColumnType<unknown, string, string>;
  status: Generated<'queued' | 'running' | 'succeeded' | 'failed' | 'dead'>;
  run_at: Timestamp;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  locked_by: string | null;
  locked_until: Date | null;
  last_error: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface OutboxTable {
  id: Generated<string>;
  event_id: Generated<string>;
  topic: string;
  payload: ColumnType<unknown, string, string>;
  created_at: Generated<Date>;
  published_at: Date | null;
  attempts: Generated<number>;
}

export interface WorkerHeartbeatsTable {
  worker_id: string;
  started_at: Timestamp;
  last_beat_at: Timestamp;
  beats: ColumnType<string, number, number | string>;
}

export interface Database {
  schema_migrations: SchemaMigrationsTable;
  retailers: RetailersTable;
  brands: BrandsTable;
  shops: ShopsTable;
  jobs: JobsTable;
  outbox: OutboxTable;
  worker_heartbeats: WorkerHeartbeatsTable;
}
