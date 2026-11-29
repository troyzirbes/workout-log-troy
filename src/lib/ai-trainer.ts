import { z } from "zod";

export const TRAINER_MUSCLE_GROUPS = [
  "Chest",
  "Back & Posterior Neck",
  "Arms",
  "Shoulders & Lateral Neck",
  "Quads & Calves",
  "Glutes & Hamstrings",
] as const;

/** Body areas Gemini may tag on new exercises; each matches a body-map region. */
export const TRAINER_MUSCLE_AREAS = [
  "Upper chest", "Lower chest", "Chest", "Front shoulders", "Side shoulders", "Rear shoulders",
  "Upper traps", "Mid-back", "Lats", "Biceps", "Brachialis", "Triceps", "Forearms", "Core",
  "Obliques", "Lower-back stabilizers", "Quads", "Inner thighs", "Calves", "Glutes",
  "Side glutes", "Hamstrings",
] as const;

/** How long a trainer-added exercise keeps its flashing "New" label. */
export const NEW_EXERCISE_DAYS = 14;

export function isNewTrainerExercise(aiAddedAt: string | null | undefined, now = new Date()) {
  if (!aiAddedAt) return false;
  return now.getTime() - new Date(aiAddedAt).getTime() < NEW_EXERCISE_DAYS * 86_400_000;
}

export const trainerPlanSchema = z.object({
  summary: z.string().min(1),
  workouts: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        title: z.string().min(1),
        notes: z.string(),
        exercises: z
          .array(
            z.object({
              name: z.string().min(1),
              muscle_group: z.enum(TRAINER_MUSCLE_GROUPS),
              primary_muscles: z.array(z.enum(TRAINER_MUSCLE_AREAS)),
              supporting_muscles: z.array(z.enum(TRAINER_MUSCLE_AREAS)),
              sets: z
                .array(z.object({ reps: z.number().int().min(0), weight: z.number().min(0) }))
                .min(1),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});
export type TrainerPlan = z.infer<typeof trainerPlanSchema>;

/** Sunday (YYYY-MM-DD) starting the week that contains `date`. */
export function sundayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - dt.getUTCDay());
  return dt.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Planned workouts must land inside the Sunday–Saturday week being planned. */
export function isInWeek(date: string, weekStart: string) {
  return date >= weekStart && date <= addDays(weekStart, 6);
}

export function normalizeExerciseName(name: string) {
  return name.replace(/[✪➭]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Match a trainer-chosen name to an existing library exercise, ignoring symbols and case. */
export function findLibraryExercise<T extends { name: string }>(library: T[], name: string) {
  const key = normalizeExerciseName(name);
  return library.find((e) => normalizeExerciseName(e.name) === key);
}

/** Weekly Gemini spend (estimated credits) that triggers a confirmation. */
export const WEEKLY_CREDIT_GUARDRAIL = 1;
// google/gemini-3.8-flash list price in credits per token.
const INPUT_CREDITS_PER_TOKEN = 0.000003;
const OUTPUT_CREDITS_PER_TOKEN = 0.000015;

export function estimateCredits(inputTokens: number, outputTokens: number) {
  return inputTokens * INPUT_CREDITS_PER_TOKEN + outputTokens * OUTPUT_CREDITS_PER_TOKEN;
}

export function isOverGuardrail(spentThisWeek: number) {
  return spentThisWeek >= WEEKLY_CREDIT_GUARDRAIL;
}

/** Start (UTC midnight, Sunday) of the calendar week containing `now`. */
export function weekStartUtc(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.toISOString();
}

export type TrainerWeekPick =
  | { status: "none" }
  | { status: "exists"; reviewedWeek: string; plannedWeek: string }
  | { status: "ok"; reviewedWeek: string; plannedWeek: string };

/** Reviewed week = latest Sunday-start week with a Done workout (every exercise completed); planned week must be empty. */
export function pickTrainerWeek(workouts: { date: string; exercises: { completed: boolean }[] }[]): TrainerWeekPick {
  const done = workouts
    .filter((w) => w.exercises.length > 0 && w.exercises.every((e) => e.completed))
    .map((w) => w.date)
    .sort();
  const latest = done[done.length - 1];
  if (!latest) return { status: "none" };
  const reviewedWeek = sundayOf(latest);
  const plannedWeek = addDays(reviewedWeek, 7);
  const exists = workouts.some((w) => w.date >= plannedWeek);
  return { status: exists ? "exists" : "ok", reviewedWeek, plannedWeek };
}
