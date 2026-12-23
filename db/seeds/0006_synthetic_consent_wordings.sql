-- Synthetic brand-marketing consent wording, version 0, in English and Arabic (owner decision 61, D7 and D9;
-- docs/decisions/0022, section 5.2). For local development and automated tests only: seeds run only on
-- disposable databases, and the API refuses a `synthetic_v0` wording outside local and test, so this text
-- can never become production legal wording. Final wording and its legal approval: P06-D19.
-- Skipped on a database older than 0017 (upgrade tests seed an earlier schema first).
DO $$
BEGIN
  IF to_regclass('public.consent_wordings') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE $sql$
    INSERT INTO consent_wordings (id, wording_key, version, language, body, body_sha256, legal_status, delivery_channels)
    SELECT id::uuid, 'brand_marketing', 0, language, body, encode(sha256(convert_to(body, 'UTF8')), 'hex'),
           'synthetic_v0', ARRAY['push', 'in_app_list']
      FROM (VALUES
        ('00000000-0000-4000-8000-0000000c0001', 'en',
         'Send me offers and marketing updates from this brand through Tornaki notifications on my devices and the in-app updates list. I can turn this off at any time.'),
        ('00000000-0000-4000-8000-0000000c0002', 'ar',
         'أرسلوا لي العروض والتحديثات التسويقية من هذه العلامة التجارية عبر إشعارات تورناكي على أجهزتي وقائمة التحديثات داخل التطبيق. يمكنني إيقاف ذلك في أي وقت.')
      ) AS w(id, language, body)
    ON CONFLICT (id) DO NOTHING
  $sql$;
END $$;
