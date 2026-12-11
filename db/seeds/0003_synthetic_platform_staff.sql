-- Synthetic platform staff for local development and integration tests (phase 02). Invented
-- names only. Idempotent. Mirrors the personas with platformRoles in SYNTHETIC_PERSONAS
-- (packages/db/src/fixtures.ts). The seed command refuses to run unless APP_ENV is local or
-- test and the target is a permitted local database. Real platform staff are granted by a
-- platform administrator through the API, never by a seed.

INSERT INTO users (id, display_name, is_synthetic) VALUES
  ('00000000-0000-4000-8000-0000000d0009', 'Synthetic Reviewer', true),
  ('00000000-0000-4000-8000-0000000d000a', 'Synthetic Reviewer 2', true),
  ('00000000-0000-4000-8000-0000000d000b', 'Synthetic Moderator', true),
  ('00000000-0000-4000-8000-0000000d000c', 'Synthetic Finance Operator', true),
  ('00000000-0000-4000-8000-0000000d000d', 'Synthetic Finance Approver', true),
  ('00000000-0000-4000-8000-0000000d000e', 'Synthetic Platform Admin', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO linked_identities (id, user_id, method, issuer, subject, linked_at) VALUES
  ('00000000-0000-4000-8000-0000000f0009', '00000000-0000-4000-8000-0000000d0009', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-reviewer', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f000a', '00000000-0000-4000-8000-0000000d000a', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-reviewer-2', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f000b', '00000000-0000-4000-8000-0000000d000b', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-moderator', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f000c', '00000000-0000-4000-8000-0000000d000c', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-finance-operator', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f000d', '00000000-0000-4000-8000-0000000d000d', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-finance-approver', '2026-12-01T00:00:00Z'),
  ('00000000-0000-4000-8000-0000000f000e', '00000000-0000-4000-8000-0000000d000e', 'google',
   'https://fake-idp.tornaki.invalid', 'synthetic-platform-admin', '2026-12-01T00:00:00Z')
ON CONFLICT (id) DO NOTHING;

-- Staff roles need 0004_retail_billing. On an older schema (a rollback rehearsal) the users and
-- identities above are still seeded and the roles are skipped.
DO $$
BEGIN
  IF to_regclass('public.platform_staff_assignments') IS NOT NULL THEN
    INSERT INTO platform_staff_assignments (id, user_id, role, granted_at) VALUES
      ('00000000-0000-4000-8000-0000001e0001', '00000000-0000-4000-8000-0000000d0009', 'verification_reviewer',
       '2026-12-01T00:00:00Z'),
      ('00000000-0000-4000-8000-0000001e0002', '00000000-0000-4000-8000-0000000d000a', 'verification_reviewer',
       '2026-12-01T00:00:00Z'),
      ('00000000-0000-4000-8000-0000001e0003', '00000000-0000-4000-8000-0000000d000b', 'moderator',
       '2026-12-01T00:00:00Z'),
      ('00000000-0000-4000-8000-0000001e0004', '00000000-0000-4000-8000-0000000d000c', 'finance_operator',
       '2026-12-01T00:00:00Z'),
      ('00000000-0000-4000-8000-0000001e0005', '00000000-0000-4000-8000-0000000d000d', 'finance_approver',
       '2026-12-01T00:00:00Z'),
      ('00000000-0000-4000-8000-0000001e0006', '00000000-0000-4000-8000-0000000d000e', 'platform_admin',
       '2026-12-01T00:00:00Z')
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
