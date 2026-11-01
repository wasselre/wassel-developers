-- Infrastructure for the dedicated incoming-call reconciliation job only.
-- No job or recipient is activated by this migration. The separately reviewed
-- activation script requires an independent Vault secret and enabled routing.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
