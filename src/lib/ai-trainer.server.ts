import { generateChatCompletion, GatewayError } from "@lovable.dev/ai-gateway";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  addDays,
  estimateCredits,
  isOverGuardrail,
  weekStartUtc,
  findLibraryExercise,
  isInWeek,
  sundayOf,
  TRAINER_MUSCLE_AREAS,
  TRAINER_MUSCLE_GROUPS,
  trainerPlanSchema,
  type TrainerPlan,
} from "./ai-trainer";

type Db = SupabaseClient<Database>;

export type TrainerResult =
  | { ok: true; reviewedWeek: string; plannedWeek: string; workouts: number; newExercises: string[] }
  | { ok: false; error: string }
  | { ok: false; needsConfirm: true; spentThisWeek: number };

export async function weeklyTrainerSpend(supabase: Db) {
  const { data, error } = await supabase.from("trainer_runs").select("est_credits").gte("created_at", weekStartUtc());
  if (error) throw error;
  return (data ?? []).reduce((sum, r) => sum + Number(r.est_credits), 0);
}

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

const MODEL = "google/gemini-3.8-flash";

const planJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "workouts"],
  properties: {
    summary: { type: "string" },
    workouts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["date", "title", "notes", "exercises"],
        properties: {
          date: { type: "string", description: "YYYY-MM-DD" },
          title: { type: "string" },
          notes: { type: "string" },
          exercises: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "muscle_group", "primary_muscles", "supporting_muscles", "sets"],
              properties: {
                name: { type: "string" },
                muscle_group: { type: "string", enum: [...TRAINER_MUSCLE_GROUPS] },
                primary_muscles: { type: "array", items: { type: "string", enum: [...TRAINER_MUSCLE_AREAS] } },
                supporting_muscles: { type: "array", items: { type: "string", enum: [...TRAINER_MUSCLE_AREAS] } },
                sets: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["reps", "weight"],
                    properties: { reps: { type: "integer" }, weight: { type: "number" } },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
} as const;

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

export async function runTrainer(supabase: Db, confirmOverLimit: boolean): Promise<TrainerResult> {
  const spentThisWeek = await weeklyTrainerSpend(supabase);
  if (isOverGuardrail(spentThisWeek) && !confirmOverLimit) return { ok: false, needsConfirm: true, spentThisWeek };

  const { data: latest, error: latestErr } = await supabase
    .from("workouts")
    .select("date")
    .order("date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestErr) throw latestErr;
  if (!latest) return { ok: false, error: "Log at least one week of workouts first." };

  const reviewedWeek = sundayOf(latest.date);
  const plannedWeek = addDays(reviewedWeek, 7);

  const [{ data: weekData, error: weekErr }, { data: library, error: libErr }] = await Promise.all([
    supabase
      .from("workouts")
      .select(
        "date, title, notes, workout_exercises(position, completed, weight_direction, exercises(name), exercise_sets(set_number, reps, weight))",
      )
      .gte("date", reviewedWeek)
      .lte("date", addDays(reviewedWeek, 6))
      .order("date"),
    supabase.from("exercises").select("id, name, muscle_group"),
  ]);
  if (weekErr) throw weekErr;
  if (libErr) throw libErr;

  const libraryText = TRAINER_MUSCLE_GROUPS.map(
    (g) => `${g}: ${(library ?? []).filter((e) => e.muscle_group === g).map((e) => e.name).join("; ")}`,
  ).join("\n");

  const system = `You are Troy's personal strength trainer. He trains mostly with dumbbells at home (exercises marked ➭ are gym machines, ✪ are compound moves).
Review last week and write next week's program. Return JSON only, matching the schema.
Rules:
- summary: a friendly review of last week for Troy in plain text (about 120-200 words): what got done, what was skipped (completed: no), progress, muscle balance, and the focus for next week.
- workouts: next week's sessions, dated between ${plannedWeek} (Sunday) and ${addDays(plannedWeek, 6)} (Saturday). Rest days simply have no workout.
- Prefer exercises from the library, using their exact names. You may add a new exercise when it genuinely helps; give it a clear standard name and the correct muscle_group.
- For every exercise give primary_muscles (1-2 main movers) and supporting_muscles (helpers) from the allowed areas; these drive the muscle labels and body map for new exercises.
- muscle_group must be one of the six headers; core/oblique moves go under "Back & Posterior Neck".
- weight is total pounds (both dumbbells combined, or the single dumbbell for one-dumbbell moves); use 0 for bodyweight. For "Stair Climber", reps = steps and weight = minutes.
- Use his "next-time weight" choices (up/same/down) and completion to set progression. Put form cues and ranges in each workout's notes.`;

  let plan: TrainerPlan;
  try {
    const res = await generateChatCompletion({
      model: MODEL,
      messages: [
        { role: "system", content: system },
        {
          role: "user",
          content: `Last week (${reviewedWeek} to ${addDays(reviewedWeek, 6)}):\n\n${describeWeek((weekData ?? []) as unknown as WeekRow[]) || "No workouts logged."}\n\nExercise library by header:\n${libraryText}`,
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: "trainer_plan", schema: planJsonSchema, strict: true },
      },
    });
    const inputTokens = res.usage?.prompt_tokens ?? 0;
    const outputTokens = res.usage?.completion_tokens ?? 0;
    const { error: runErr } = await supabase.from("trainer_runs").insert({
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      est_credits: estimateCredits(inputTokens, outputTokens),
    });
    if (runErr) console.error("Couldn't record trainer run", runErr);
    const content = res.choices?.[0]?.message?.content;
    const text = typeof content === "string" ? content : "";
    const parsed = trainerPlanSchema.safeParse(JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")));
    if (!parsed.success) {
      console.error("Trainer plan failed validation", parsed.error.issues);
      return { ok: false, error: "Gemini's plan came back incomplete. Please try again." };
    }
    plan = parsed.data;
  } catch (err) {
    if (err instanceof GatewayError) {
      console.error("Gemini request failed", err.code, err.httpStatus, err.ids);
      if (err.httpStatus === 402) return { ok: false, error: "Your workspace is out of AI credits. Add credits and try again." };
      if (err.httpStatus === 429) return { ok: false, error: "Gemini is busy right now. Please try again in a minute." };
      return { ok: false, error: "Couldn't reach Gemini. Please try again." };
    }
    if (err instanceof SyntaxError) return { ok: false, error: "Gemini's reply couldn't be read. Please try again." };
    throw err;
  }

  const workouts = plan.workouts.filter((w) => isInWeek(w.date, plannedWeek));
  if (workouts.length === 0) return { ok: false, error: "Gemini didn't plan any days for next week. Please try again." };

  // Save the review on last week (replacing any earlier one).
  const { error: reviewErr } = await supabase
    .from("week_reviews")
    .upsert({ week_start: reviewedWeek, summary: plan.summary, created_at: new Date().toISOString() }, { onConflict: "week_start" });
  if (reviewErr) throw reviewErr;

  const lib = [...(library ?? [])];
  const newExercises: string[] = [];
  const createdWorkoutIds: string[] = [];
  const createdExerciseIds: string[] = [];
  try {
    for (const w of workouts.sort((a, b) => a.date.localeCompare(b.date))) {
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
  } catch (err) {
    if (createdWorkoutIds.length) await supabase.from("workouts").delete().in("id", createdWorkoutIds);
    if (createdExerciseIds.length) await supabase.from("exercises").delete().in("id", createdExerciseIds);
    throw err;
  }

  return { ok: true, reviewedWeek, plannedWeek, workouts: createdWorkoutIds.length, newExercises };
}
