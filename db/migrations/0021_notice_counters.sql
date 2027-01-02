-- 0021_notice_counters: whether an account has notices it has not seen (owner decision 87, Stage C8, C8-D07 and
-- C8-D08). Forward-only and additive: one table and one trigger. No existing table, column, row or index is changed.
-- The 0020 release runs on this schema unchanged: the trigger counts the notices its worker delivers, and it never
-- reads the table.
--
-- Counted, not dated: notices share times, and one with an earlier time can be committed later, so neither a time nor
-- a last row can tell what is new (docs/ux/audits/decision-86/readiness.md, section 1).

-- ---------------------------------------------------------------------------------------------------
-- 1. Two numbers for each account that ever had a notice: how many arrived, and how many of them the customer has
--    been shown. Neither goes back, whoever writes them. An account without a row has had none.
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE customer_notice_counters (
  customer_id uuid PRIMARY KEY REFERENCES users (id),
  arrived     bigint NOT NULL,
  seen        bigint NOT NULL DEFAULT 0,
  CONSTRAINT customer_notice_counters_order_check CHECK (seen >= 0 AND arrived >= seen)
);

CREATE FUNCTION customer_notice_counters_forward() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_id <> OLD.customer_id OR NEW.arrived < OLD.arrived OR NEW.seen < OLD.seen THEN
    RAISE EXCEPTION 'customer_notice_counters never go back' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER customer_notice_counters_forward BEFORE UPDATE ON customer_notice_counters
  FOR EACH ROW EXECUTE FUNCTION customer_notice_counters_forward();

-- ---------------------------------------------------------------------------------------------------
-- 2. Every stored notice counts once, in the transaction that stores it: both are committed, or neither. A delivery
--    that stores nothing (ON CONFLICT DO NOTHING) does not reach this trigger. Two notices of one account wait for
--    each other here, so a number is never visible before its notice. The row is the last one a delivery locks that
--    another delivery may want, so the wait cannot become a circle.
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION customer_notices_count() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO customer_notice_counters AS c (customer_id, arrived) VALUES (NEW.customer_id, 1)
  ON CONFLICT (customer_id) DO UPDATE SET arrived = c.arrived + 1;
  RETURN NULL;
END $$;

-- Waits for deliveries under way and holds new ones until this migration is committed; reading goes on. What was
-- stored before is counted below, and what comes after by the trigger: nothing twice, nothing left out.
LOCK TABLE customer_notices IN SHARE ROW EXCLUSIVE MODE;

CREATE TRIGGER customer_notices_count AFTER INSERT ON customer_notices
  FOR EACH ROW EXECUTE FUNCTION customer_notices_count();

-- The notices of before count as new, once: one mark too many is better than a pickup nobody noticed (C8-D07).
INSERT INTO customer_notice_counters (customer_id, arrived)
SELECT customer_id, count(*) FROM customer_notices GROUP BY customer_id;
