import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { runTrainer, weeklyTrainerSpend } from "./ai-trainer.server";

export const planWeekWithTrainer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => runTrainer(context.supabase));

export const getTrainerSpend = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => ({ spentThisWeek: await weeklyTrainerSpend(context.supabase) }));
