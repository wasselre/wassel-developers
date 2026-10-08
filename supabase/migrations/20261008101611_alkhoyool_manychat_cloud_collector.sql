-- Durable read-collector continuation and a separate, initially disabled gate.
-- No reply changes, customer sends, general workers or operational ingest.
CREATE TABLE public.alkhoyool_manychat_collector (
  account_id text PRIMARY KEY CHECK(account_id='1569714'),
  enabled boolean NOT NULL DEFAULT false,
  heartbeat_at timestamptz,
  last_source_read_at timestamptz,
  last_cycle_at timestamptz,
  error_code text CHECK(error_code IN ('source_unavailable','database_unavailable','browser_release_unconfirmed','lease_lost')),
  checkpoint jsonb NOT NULL DEFAULT '{"version":1,"scanCursor":null,"scanActive":true,"pending":[]}',
  CHECK(checkpoint @> '{"version":1}' AND checkpoint ? 'pending' AND jsonb_typeof(checkpoint->'pending')='array'
    AND jsonb_array_length(checkpoint->'pending')<=100),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.alkhoyool_manychat_collector ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alkhoyool_manychat_collector FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,UPDATE ON public.alkhoyool_manychat_collector TO service_role;
INSERT INTO public.alkhoyool_manychat_collector(account_id) VALUES('1569714');
