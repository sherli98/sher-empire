CREATE TABLE security_audit_log (
  id BIGSERIAL PRIMARY KEY,
  event TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed','blocked','info')),
  actor TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}',
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only: rows can be added, never changed or removed.
CREATE FUNCTION security_audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'security_audit_log is append-only';
END;
$$;
CREATE TRIGGER security_audit_log_no_change
  BEFORE UPDATE OR DELETE ON security_audit_log
  FOR EACH ROW EXECUTE FUNCTION security_audit_log_immutable();
CREATE TRIGGER security_audit_log_no_truncate
  BEFORE TRUNCATE ON security_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION security_audit_log_immutable();
