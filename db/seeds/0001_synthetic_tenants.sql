-- Synthetic tenants for local development and integration tests. Invented names only.
-- Idempotent: running it again changes nothing. Mirrors packages/db/src/fixtures.ts.
-- The seed command refuses to run unless APP_ENV is local or test.

INSERT INTO retailers (id, legal_name, is_synthetic) VALUES
  ('00000000-0000-4000-8000-00000000a001', 'Synthetic Retailer A', true),
  ('00000000-0000-4000-8000-00000000a002', 'Synthetic Retailer B', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO brands (id, retailer_id, name) VALUES
  ('00000000-0000-4000-8000-00000000b001', '00000000-0000-4000-8000-00000000a001', 'Cedar Cup'),
  ('00000000-0000-4000-8000-00000000b002', '00000000-0000-4000-8000-00000000a001', 'Olive Crumb'),
  ('00000000-0000-4000-8000-00000000b003', '00000000-0000-4000-8000-00000000a002', 'Harbor Pages')
ON CONFLICT (id) DO NOTHING;

INSERT INTO shops (id, retailer_id, brand_id, name, time_zone) VALUES
  ('00000000-0000-4000-8000-00000000c001', '00000000-0000-4000-8000-00000000a001',
   '00000000-0000-4000-8000-00000000b001', 'Cedar Cup · Shop 1', 'Asia/Beirut'),
  ('00000000-0000-4000-8000-00000000c002', '00000000-0000-4000-8000-00000000a001',
   '00000000-0000-4000-8000-00000000b001', 'Cedar Cup · Shop 2', 'Asia/Beirut'),
  ('00000000-0000-4000-8000-00000000c003', '00000000-0000-4000-8000-00000000a001',
   '00000000-0000-4000-8000-00000000b002', 'Olive Crumb · Shop 1', 'Asia/Beirut'),
  ('00000000-0000-4000-8000-00000000c004', '00000000-0000-4000-8000-00000000a002',
   '00000000-0000-4000-8000-00000000b003', 'Harbor Pages · Shop 1', 'Asia/Beirut')
ON CONFLICT (id) DO NOTHING;
