-- Phase 04: a shop manager for Retailer B (Harbor Pages Shop 1), so the checkout journeys and the
-- outage receipt review have a same-shop manager on a retailer no earlier journey prepares.
-- Invented name only. Idempotent. Mirrors 'synthetic-manager-b' in packages/db/src/fixtures.ts.
-- The seed command refuses to run unless APP_ENV is local or test and the target is a permitted
-- local database.

INSERT INTO users (id, display_name, is_synthetic) VALUES
  ('00000000-0000-4000-8000-0000000d000f', 'Synthetic Manager B', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO linked_identities (id, user_id, method, issuer, subject, linked_at) VALUES
  ('00000000-0000-4000-8000-0000000f000f', '00000000-0000-4000-8000-0000000d000f', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-manager-b', '2026-12-01T00:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO role_assignments (id, user_id, role, retailer_id, shop_id, granted_at) VALUES
  ('00000000-0000-4000-8000-0000000e000f', '00000000-0000-4000-8000-0000000d000f', 'manager',
   '00000000-0000-4000-8000-00000000a002', '00000000-0000-4000-8000-00000000c004', '2026-12-01T00:00:00Z')
ON CONFLICT (id) DO NOTHING;
