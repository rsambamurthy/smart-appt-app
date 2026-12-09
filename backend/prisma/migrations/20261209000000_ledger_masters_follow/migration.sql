-- Hand-written: a connected association's chart of accounts and business partners follow Gold into Integrata Ledger.
-- Any insert or change to accounts or business_partners marks the association's link `masters_due`, so the next
-- ledger.sync run sends the chart and partners as they now stand before its entries (an account added, renamed or made
-- a control account in Gold after the switch-over reached Ledger only when an entry was refused, if at all).
CREATE FUNCTION ledger_masters_due() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ledger_links SET masters_due = true
   WHERE association_id = NEW.association_id AND status = 'CONNECTED' AND masters_due = false;
  RETURN NULL;
END $$;

CREATE TRIGGER accounts_ledger_masters AFTER INSERT OR UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION ledger_masters_due();
CREATE TRIGGER business_partners_ledger_masters AFTER INSERT OR UPDATE ON business_partners
  FOR EACH ROW EXECUTE FUNCTION ledger_masters_due();

-- Associations already switched over: send the chart and partners once more on the next run.
UPDATE ledger_links SET masters_due = true WHERE status = 'CONNECTED';
