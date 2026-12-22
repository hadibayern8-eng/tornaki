-- Phase 05: a cashier and a manager at Cedar Cup Shop 2 (shared programs across shops, LED-01 and
-- collection at another participating shop), and a platform support agent for escalated reward
-- complaints (owner decision 51, D13). Invented names only. Idempotent. Mirrors 'synthetic-cashier-a2',
-- 'synthetic-manager-a2' and 'synthetic-support' in packages/db/src/fixtures.ts. The seed command refuses
-- to run unless APP_ENV is local or test and the target is a permitted local database.

INSERT INTO users (id, display_name, is_synthetic) VALUES
  ('00000000-0000-4000-8000-0000000d0010', 'Synthetic Cashier A2', true),
  ('00000000-0000-4000-8000-0000000d0011', 'Synthetic Manager A2', true),
  ('00000000-0000-4000-8000-0000000d0012', 'Synthetic Support Agent', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO linked_identities (id, user_id, method, issuer, subject, linked_at) VALUES
  ('00000000-0000-4000-8000-0000000f0010', '00000000-0000-4000-8000-0000000d0010', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-cashier-a2', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f0011', '00000000-0000-4000-8000-0000000d0011', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-manager-a2', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f0012', '00000000-0000-4000-8000-0000000d0012', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-support', '2026-12-01T00:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO role_assignments (id, user_id, role, retailer_id, shop_id, granted_at) VALUES
  ('00000000-0000-4000-8000-0000000e0010', '00000000-0000-4000-8000-0000000d0010', 'cashier',
   '00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000c002', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000e0011', '00000000-0000-4000-8000-0000000d0011', 'manager',
   '00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000c002', '2026-12-01T00:00:00Z')
ON CONFLICT (id) DO NOTHING;

-- The support role needs 0013_returns_rewards_complaints. On an older schema (an upgrade or rollback
-- rehearsal) the users and identities above are still seeded and the role is skipped.
DO $$
BEGIN
  IF to_regclass('public.reward_complaints') IS NOT NULL THEN
    INSERT INTO platform_staff_assignments (id, user_id, role, granted_at) VALUES
      ('00000000-0000-4000-8000-0000001e0012', '00000000-0000-4000-8000-0000000d0012', 'support_agent',
       '2026-12-01T00:00:00Z')
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
