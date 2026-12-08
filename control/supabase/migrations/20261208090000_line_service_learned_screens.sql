-- The Wassel-line robot's memory of WhatsApp screens it did not know (control/whatsapp/lineService/screenHelper.mjs).
-- One row per (step, screen fingerprint, action, control). A row counts how often that action moved the robot forward
-- (successes) or left it on the same screen (failures). A row with 2+ successes and no failure, or approved by a
-- person, is used again without asking the model. Fingerprints are hashes of control ids and label words with digits
-- removed; `sample` keeps up to 12 masked labels so a person can see which screen it was. No number, code or PIN.
-- Applies only to wd-control. Forward only.

CREATE TABLE IF NOT EXISTS public.wa_learned_screens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  step text NOT NULL CHECK (step IN ('enter_number', 'type_code', 'type_pin', 'set_profile', 'link_device', 'resend_code')),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^fp1-[0-9a-f]{8}-[0-9]{1,4}$'),
  action text NOT NULL CHECK (action IN ('tap')), -- only taps are learned
  selector jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(selector) = 'object'),
  source text NOT NULL CHECK (source IN ('model', 'learned', 'person')),
  successes integer NOT NULL DEFAULT 0 CHECK (successes >= 0),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  approved boolean NOT NULL DEFAULT false,
  last_reason text CHECK (last_reason IS NULL OR char_length(last_reason) <= 200),
  sample jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sample) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (step, fingerprint, action, selector)
);

-- Taps only, also on a table left by an earlier version of this file: the CHECK is replaced on its own.
DELETE FROM public.wa_learned_screens WHERE action <> 'tap';
ALTER TABLE public.wa_learned_screens DROP CONSTRAINT IF EXISTS wa_learned_screens_action_check;
ALTER TABLE public.wa_learned_screens ADD CONSTRAINT wa_learned_screens_action_check CHECK (action = 'tap');

-- Lookups by (step, fingerprint) use the unique index above (its leading columns); no second index.

ALTER TABLE public.wa_learned_screens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_learned_screens FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.wa_learned_screens TO service_role;
GRANT USAGE ON SEQUENCE public.wa_learned_screens_id_seq TO service_role;

-- Model calls one order has used (screenHelper.mjs orderModelBudget, at most ORDER_MODEL_CALLS = 15).
ALTER TABLE public.wa_line_service_orders
  ADD COLUMN IF NOT EXISTS screen_model_calls integer NOT NULL DEFAULT 0 CHECK (screen_model_calls >= 0);
