import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { runTrainer, weeklyTrainerSpend } from "./ai-trainer.server";

export const planWeekWithTrainer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ confirmOverLimit: z.boolean().default(false) }).parse(d ?? {}))
  .handler(async ({ context, data }) => runTrainer(context.supabase, data.confirmOverLimit));

export const getTrainerSpend = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => ({ spentThisWeek: await weeklyTrainerSpend(context.supabase) }));
