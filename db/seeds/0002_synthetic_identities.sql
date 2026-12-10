-- Synthetic users, fake-provider identities, a verified phone and role assignments for local
-- development and integration tests. Invented names only; phone numbers are in the
-- +1 202 555 01xx block reserved for fictional use. Idempotent. Mirrors SYNTHETIC_PERSONAS and
-- SYNTHETIC_PHONES in packages/db/src/fixtures.ts. The seed command refuses to run unless
-- APP_ENV is local or test and the target is a permitted local database.

INSERT INTO users (id, display_name, is_synthetic) VALUES
  ('00000000-0000-4000-8000-0000000d0001', 'Synthetic Owner A', true),
  ('00000000-0000-4000-8000-0000000d0002', 'Synthetic Manager A', true),
  ('00000000-0000-4000-8000-0000000d0003', 'Synthetic Cashier A', true),
  ('00000000-0000-4000-8000-0000000d0004', 'Synthetic Owner B', true),
  ('00000000-0000-4000-8000-0000000d0005', 'Synthetic Cashier B', true),
  ('00000000-0000-4000-8000-0000000d0006', 'Synthetic Customer 1', true),
  ('00000000-0000-4000-8000-0000000d0007', 'Synthetic Customer 2', true),
  ('00000000-0000-4000-8000-0000000d0008', 'Synthetic Phone Customer', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO linked_identities (id, user_id, method, issuer, subject, linked_at) VALUES
  ('00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-0000000d0001', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-owner-a', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f0002', '00000000-0000-4000-8000-0000000d0002', 'apple',
   'https://fake-idp.tornaki.invalid', 'synthetic-manager-a', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f0003', '00000000-0000-4000-8000-0000000d0003', 'facebook',
   'https://fake-idp.tornaki.invalid', 'synthetic-cashier-a', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f0004', '00000000-0000-4000-8000-0000000d0004', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-owner-b', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f0005', '00000000-0000-4000-8000-0000000d0005', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-cashier-b', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f0006', '00000000-0000-4000-8000-0000000d0006', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-customer-1', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f0007', '00000000-0000-4000-8000-0000000d0007', 'apple',
   'https://fake-idp.tornaki.invalid', 'synthetic-customer-2', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f0008', '00000000-0000-4000-8000-0000000d0008', 'phone',
   'https://fake-idp.tornaki.invalid', 'phone:+12025550101', '2026-12-01T00:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO verified_phones (id, user_id, e164, verified_via, verified_at) VALUES
  ('00000000-0000-4000-8000-0000000a0101', '00000000-0000-4000-8000-0000000d0007', '+12025550102',
   'whatsapp_code', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000a0102', '00000000-0000-4000-8000-0000000d0008', '+12025550101',
   'whatsapp_code', '2026-12-01T00:00:00Z')
ON CONFLICT (id) DO NOTHING;

-- Retailer A: owner; manager at Cedar Cup Shop 1; cashier at Cedar Cup Shops 1 and 2.
-- Retailer B: owner; cashier at Harbor Pages Shop 1.
INSERT INTO role_assignments (id, user_id, role, retailer_id, shop_id, granted_at) VALUES
  ('00000000-0000-4000-8000-0000000e0001', '00000000-0000-4000-8000-0000000d0001', 'owner',
   '00000000-0000-4000-8000-00000000a001', NULL, '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000e0002', '00000000-0000-4000-8000-0000000d0002', 'manager',
   '00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000c001', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000e0003', '00000000-0000-4000-8000-0000000d0003', 'cashier',
   '00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000c001', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000e0004', '00000000-0000-4000-8000-0000000d0003', 'cashier',
   '00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000c002', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000e0005', '00000000-0000-4000-8000-0000000d0004', 'owner',
   '00000000-0000-4000-8000-00000000a002', NULL, '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000e0006', '00000000-0000-4000-8000-0000000d0005', 'cashier',
   '00000000-0000-4000-8000-00000000a002', '00000000-0000-4000-8000-00000000c004', '2026-12-01T00:00:00Z')
ON CONFLICT (id) DO NOTHING;
