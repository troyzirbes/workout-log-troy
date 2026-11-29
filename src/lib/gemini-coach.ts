import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  addDays,
  findLibraryExercise,
  isInWeek,
  pickTrainerWeek,
  TRAINER_MUSCLE_AREAS,
  TRAINER_MUSCLE_GROUPS,
  trainerPlanSchema,
  type TrainerPlan,
  type TrainerWeekPick,
} from "./ai-trainer";

type Db = SupabaseClient<Database>;

type WeekRow = {
  date: string;
  title: string;
  notes: string | null;
  workout_exercises: {
    position: number;
    completed: boolean;
    weight_direction: string;
    exercises: { name: string } | null;
    exercise_sets: { set_number: number; reps: number; weight: number }[];
  }[];
};

export async function pickWeek(supabase: Db): Promise<TrainerWeekPick> {
  const { data, error } = await supabase.from("workouts").select("date, workout_exercises(completed)");
  if (error) throw error;
  return pickTrainerWeek((data ?? []).map((w) => ({ date: w.date, exercises: w.workout_exercises ?? [] })));
}

function describeWeek(rows: WeekRow[]) {
  return rows
    .map((w) => {
      const lines = [...w.workout_exercises]
        .sort((a, b) => a.position - b.position)
        .map((e) => {
          const sets = [...e.exercise_sets]
            .sort((a, b) => a.set_number - b.set_number)
            .map((s) => `${s.reps}x${s.weight}`)
            .join(", ");
          return `  - ${e.exercises?.name ?? "Exercise"}: ${sets || "no sets"} | completed: ${e.completed ? "yes" : "no"} | next-time weight: ${e.weight_direction}`;
        });
      return `${w.date} — ${w.title}${w.notes ? `\n  Notes: ${w.notes}` : ""}\n${lines.join("\n")}`;
    })
    .join("\n\n");
}

/** Text Troy pastes into his own Gemini: last week's log, his library, and the reply format the site reads back. */
export async function buildCoachMessage(supabase: Db, reviewedWeek: string, plannedWeek: string) {
  const [{ data: week, error: weekErr }, { data: library, error: libErr }] = await Promise.all([
    supabase
      .from("workouts")
      .select(
        "date, title, notes, workout_exercises(position, completed, weight_direction, exercises(name), exercise_sets(set_number, reps, weight))",
      )
      .gte("date", reviewedWeek)
      .lte("date", addDays(reviewedWeek, 6))
      .order("date"),
    supabase.from("exercises").select("name, muscle_group"),
  ]);
  if (weekErr) throw weekErr;
  if (libErr) throw libErr;
  const libraryText = TRAINER_MUSCLE_GROUPS.map(
    (g) => `${g}: ${(library ?? []).filter((e) => e.muscle_group === g).map((e) => e.name).join("; ")}`,
  ).join("\n");

  return `WEEKLY CHECK-IN — please review last week and plan next week.

Last week (${reviewedWeek} to ${addDays(reviewedWeek, 6)}):

${describeWeek((week ?? []) as unknown as WeekRow[]) || "No workouts logged."}

My exercise library by header:
${libraryText}

Plan next week from ${plannedWeek} (Sunday) to ${addDays(plannedWeek, 6)} (Saturday). Reply with ONE JSON code block and nothing my site can't read inside it:
{
  "summary": "120-200 word review of last week",
  "workouts": [
    { "date": "YYYY-MM-DD", "title": "Day name", "notes": "form cues and rep ranges",
      "exercises": [
        { "name": "exact library name, or a new standard name",
          "muscle_group": one of ${TRAINER_MUSCLE_GROUPS.map((g) => `"${g}"`).join(", ")},
          "primary_muscles": [1-2 of the body areas below],
          "supporting_muscles": [body areas below],
          "sets": [ { "reps": 10, "weight": 40 } ] } ] } ]
}
Body areas: ${TRAINER_MUSCLE_AREAS.join(", ")}.`;
}

/** Remove line and block comments and trailing commas outside strings, so small JSON slips still parse. */
export function relaxJson(text: string) {
  let out = "";
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inStr) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

export type ParsedPlan = { ok: true; plan: TrainerPlan } | { ok: false; error: string };

/** Pull the JSON plan out of Gemini's pasted reply (code fences and chatter allowed). */
export function parseGeminiPlan(text: string): ParsedPlan {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, error: "No plan found. Paste Gemini's whole reply, including the JSON block." };
  let raw: unknown;
  try {
    raw = JSON.parse(relaxJson(text.slice(start, end + 1)));
  } catch {
    return { ok: false, error: "The plan's JSON couldn't be read. Ask Gemini to resend it as one JSON code block." };
  }
  const parsed = trainerPlanSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `The plan is missing something${issue ? ` (${issue.path.join(".")}: ${issue.message})` : ""}. Ask Gemini to fix it and resend.` };
  }
  return { ok: true, plan: parsed.data };
}

/** Save the review on the reviewed week and next week's workouts; rolls back new rows on failure. */
export async function saveGeminiPlan(supabase: Db, plan: TrainerPlan, reviewedWeek: string, plannedWeek: string) {
  const workouts = plan.workouts.filter((w) => isInWeek(w.date, plannedWeek));
  if (workouts.length === 0) {
    throw new Error(`None of the plan's days fall in ${plannedWeek} – ${addDays(plannedWeek, 6)}.`);
  }
  const { data: library, error: libErr } = await supabase.from("exercises").select("id, name, muscle_group");
  if (libErr) throw libErr;

  const lib = [...(library ?? [])];
  const newExercises: string[] = [];
  const createdWorkoutIds: string[] = [];
  const createdExerciseIds: string[] = [];
  try {
    for (const w of [...workouts].sort((a, b) => a.date.localeCompare(b.date))) {
      const { data: saved, error } = await supabase
        .from("workouts")
        .insert({ date: w.date, title: w.title, notes: w.notes || null })
        .select("id")
        .single();
      if (error) throw error;
      createdWorkoutIds.push(saved.id);

      for (const [position, ex] of w.exercises.entries()) {
        let match = findLibraryExercise(lib, ex.name);
        if (!match) {
          const { data: created, error: exErr } = await supabase
            .from("exercises")
            .insert({
              name: ex.name.trim(),
              muscle_group: ex.muscle_group,
              ai_added_at: new Date().toISOString(),
              primary_muscles: ex.primary_muscles.length ? ex.primary_muscles : null,
              supporting_muscles: ex.supporting_muscles.filter((m) => !ex.primary_muscles.includes(m)),
            })
            .select("id, name, muscle_group")
            .single();
          if (exErr) throw exErr;
          createdExerciseIds.push(created.id);
          newExercises.push(created.name);
          lib.push(created);
          match = created;
        }
        const { data: entry, error: entryErr } = await supabase
          .from("workout_exercises")
          .insert({ workout_id: saved.id, exercise_id: match.id, position })
          .select("id")
          .single();
        if (entryErr) throw entryErr;
        const { error: setsErr } = await supabase.from("exercise_sets").insert(
          ex.sets.map((s, i) => ({ workout_exercise_id: entry.id, set_number: i + 1, reps: s.reps, weight: s.weight })),
        );
        if (setsErr) throw setsErr;
      }
    }
    const { error: reviewErr } = await supabase
      .from("week_reviews")
      .upsert({ week_start: reviewedWeek, summary: plan.summary, created_at: new Date().toISOString() }, { onConflict: "week_start" });
    if (reviewErr) throw reviewErr;
  } catch (err) {
    if (createdWorkoutIds.length) await supabase.from("workouts").delete().in("id", createdWorkoutIds);
    if (createdExerciseIds.length) await supabase.from("exercises").delete().in("id", createdExerciseIds);
    throw err;
  }
  return { workouts: createdWorkoutIds.length, newExercises };
}
