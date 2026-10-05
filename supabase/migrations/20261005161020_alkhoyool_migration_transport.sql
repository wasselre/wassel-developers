CREATE TABLE alkhoyool_private.foundation_migration_payload (
  part_number integer PRIMARY KEY,
  sql_fragment text NOT NULL
);
REVOKE ALL ON TABLE alkhoyool_private.foundation_migration_payload FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE alkhoyool_private.foundation_migration_payload ENABLE ROW LEVEL SECURITY;
