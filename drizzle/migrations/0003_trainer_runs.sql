CREATE TABLE public.trainer_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  est_credits numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.trainer_runs TO authenticated;
GRANT ALL ON public.trainer_runs TO service_role;
ALTER TABLE public.trainer_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner manages trainer runs" ON public.trainer_runs FOR ALL TO authenticated
  USING (public.is_owner()) WITH CHECK (public.is_owner());
CREATE INDEX trainer_runs_created_at_idx ON public.trainer_runs (created_at);