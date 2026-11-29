CREATE TABLE public.week_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start date NOT NULL UNIQUE,
  summary text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.week_reviews TO authenticated;
GRANT ALL ON public.week_reviews TO service_role;
ALTER TABLE public.week_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner manages week reviews" ON public.week_reviews FOR ALL TO authenticated
  USING (public.is_owner()) WITH CHECK (public.is_owner());
ALTER TABLE public.exercises ADD COLUMN ai_added_at timestamptz;