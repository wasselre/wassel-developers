-- unified_records invokes this immutable, caller-context text-to-JSON parser.
-- Restoring its execute privilege fixes record loading without bypassing RLS
-- or activating any inherited application RPC, integration or AI capability.
grant execute on function public.try_jsonb(text) to authenticated;
