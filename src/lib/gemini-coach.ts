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
    notes: string | null;
    exercises: { name: string } | null;
    exercise_sets: { set_number: number; reps: number; weight: number }[];
  }[];
};

export async function pickWeek(supabase: Db): Promise<TrainerWeekPick> {
  const { data, error } = await supabase.from("workouts").select("date, workout_exercises(completed)");
  if (error) throw error;
  return pickTrainerWeek((data ?? []).map((w) => ({ date: w.date, exercises: w.workout_exercises ?? [] })));
}

export function describeWeek(rows: WeekRow[]) {
  return rows
    .map((w) => {
      const lines = [...w.workout_exercises]
        .sort((a, b) => a.position - b.position)
        .map((e) => {
          const sets = [...e.exercise_sets]
            .sort((a, b) => a.set_number - b.set_number)
            .map((s) => `${s.reps}x${s.weight}`)
            .join(", ");
          return `  - ${e.exercises?.name ?? "Exercise"}: ${sets || "no sets"} | completed: ${e.completed ? "yes" : "no"}\n    NOTES: ${e.notes || "none"}`;
        });
      return `${w.date} — ${w.title}${w.notes ? `\n  Notes: ${w.notes}` : ""}\n${lines.join("\n")}`;
    })
    .join("\n\n");
}

/**
 * Log-reading conventions repeated in every check-in, so the paste still works
 * when Troy opens a brand-new Gemini chat with no memory of the rules.
 */
export const COACH_READING = `How to read my log: every weight is the combined total in pounds for the whole exercise, regardless of equipment, 0 means bodyweight. The combined total is the only number I track: never halve or double it, and never add per-hand, per-side or per-dumbbell figures anywhere (not in the summary, not in notes, not in the JSON); I split the total myself when I load the weights. For "Stair Climber", reps = steps and weight = minutes. Names starting with ✪ are compound moves and ➭ are gym machines; I mostly train with dumbbells at home. The six headers are exactly: ${TRAINER_MUSCLE_GROUPS.join("; ")}. Core and oblique moves go under "Back & Posterior Neck".

My check-in lists each exercise's actual logged sets as reps x combined-total weight, completed: yes/no, and per-exercise NOTES.

What to do: compare the two weeks to calculate week-over-week progress in weights, reps, sets, completion and muscle balance. Review what got done and what was skipped in the most recent week. Use the most recent week as the basis for next week's exercises. Drive progression strictly from actual logged sets, reps, combined-total weights, completed: yes/no status, and per-exercise NOTES (form cues, fatigue, joint comfort, setup quirks, or requested bumps). Ignore any default direction flags; they are not evidence of performance or requested progression. Do not treat an incomplete exercise's prescribed sets as confirmed completed work. If either week has no logged workouts, say so rather than inventing a comparison. Use my library's exact names whenever possible (copy symbols, capitalization, and spacing identically). Add a new exercise only when it really helps, with a clear standard name. Rest days simply have no workout. Put form cues and rep ranges in each day's notes as newline-separated bullets in the format "- Exercise Name: ...", one per exercise. Write a concise, scannable summary using newline-formatted bullets: overview, Highlights, and Next Week Focus, with a blank line between sections and colons after the section headings. Encode line breaks as \\n inside JSON strings; do not write a 120–200 word paragraph.`;

/** Output contract repeated in every check-in so a fresh chat still replies in a shape the site can read. */
export const COACH_JSON_RULES = `Rules for the JSON:
1. "muscle_group" must be one of the six exact headers listed above.
2. "primary_muscles" (usually 1-2; 3 only for a multi-joint compound (✪) whose main movers genuinely number three) and "supporting_muscles" (0 or more) must ONLY use the exact body-area names listed above.
3. Repeat one object like { "reps": 10, "weight": 40 } inside "sets" for every prescribed set (e.g., 3 objects for 3 sets). Every exercise needs at least one set; reps are whole numbers and weights are plain numbers (no ranges, units, or text inside JSON; put rep ranges in "notes"). Every "weight" is the combined total, exactly as in my log; do not write per-hand or per-side splits.
4. Match exercise names case-insensitively after trimming whitespace so existing library exercises never duplicate. Preserve the existing library name, including ✪ and ➭ symbols, in the reply.
5. No trailing commas and no comments inside the JSON.
6. Only include dates inside the week I asked you to plan.
7. "summary" is a concise string of newline-formatted bullets with overview, Highlights, and Next Week Focus; encode line breaks as \\n, not literal unescaped newlines inside the JSON string.`;

export const COACH_REPLY_FORMAT = `Reply with ONE JSON code block using the schema below. Conversational text and a six-group Markdown trend scorecard are welcome before or after the JSON block, outside it. Keep the JSON block limited to the plan, with no commentary inside it. Avoid curly braces in surrounding commentary so the site can extract the single JSON object cleanly.`;

/** Serialize the example so line breaks in strings can never become invalid JSON. */
export const COACH_REPLY_EXAMPLE = JSON.stringify({
  summary: "- Overview: concise week-over-week review\n\nHighlights:\n- Key logged progress and NOTES\n\nNext Week Focus:\n- Priorities based on the most recent week's performance and NOTES",
  workouts: [{
    date: "YYYY-MM-DD",
    title: "Chest A (Heavy Press)",
    notes: "- Flat Dumbbell Bench Press: form cues and rep ranges",
    exercises: [{
      name: "Flat Dumbbell Bench Press",
      muscle_group: "Chest",
      primary_muscles: ["Chest"],
      supporting_muscles: ["Front shoulders", "Triceps"],
      sets: [{ reps: 10, weight: 40 }],
    }],
  }],
}, null, 2);

/** Share two consecutive weeks ending with the latest Done-anchored week. */
export async function buildCoachMessage(supabase: Db, reviewedWeek: string, plannedWeek: string) {
  const [{ data: week, error: weekErr }, { data: library, error: libErr }] = await Promise.all([
    supabase
      .from("workouts")
      .select(
        "date, title, notes, workout_exercises(position, completed, notes, exercises(name), exercise_sets(set_number, reps, weight))",
      )
      .gte("date", addDays(reviewedWeek, -7))
      .lte("date", addDays(reviewedWeek, 6))
      .order("date"),
    supabase.from("exercises").select("name, muscle_group"),
  ]);
  if (weekErr) throw weekErr;
  if (libErr) throw libErr;
  const libraryText = TRAINER_MUSCLE_GROUPS.map(
    (g) => `${g}: ${(library ?? []).filter((e) => e.muscle_group === g).map((e) => e.name).join("; ")}`,
  ).join("\n");

  return coachCheckIn({
    reviewedWeek,
    plannedWeek,
    logText: describeWeek(((week ?? []) as unknown as WeekRow[]).filter((w) => isInWeek(w.date, reviewedWeek))),
    previousLogText: describeWeek(((week ?? []) as unknown as WeekRow[]).filter((w) => isInWeek(w.date, addDays(reviewedWeek, -7)))),
    libraryText,
  });
}

/** The full check-in text, assembled from parts so the repeated rules are testable without a database. */
export function coachCheckIn(o: { reviewedWeek: string; plannedWeek: string; logText: string; previousLogText?: string; libraryText: string }) {
  return `WEEKLY CHECK-IN — compare the last two weeks and plan next week from the most recent week.

${COACH_READING}

Previous week — comparison baseline (${addDays(o.reviewedWeek, -7)} to ${addDays(o.reviewedWeek, -1)}):

${o.previousLogText || "No workouts logged."}

Most recent week — basis for next week's plan (${o.reviewedWeek} to ${addDays(o.reviewedWeek, 6)}):

${o.logText || "No workouts logged."}

My exercise library by header:
${o.libraryText}

Plan next week from ${o.plannedWeek} (Sunday) to ${addDays(o.plannedWeek, 6)} (Saturday). ${COACH_REPLY_FORMAT}
${COACH_REPLY_EXAMPLE}
Body areas: ${TRAINER_MUSCLE_AREAS.join(", ")}.

${COACH_JSON_RULES}`;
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

/** Preserve the original message from Error instances and Error-like Supabase responses. */
export function getExactErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return String(error);
}

/** Remove bare, json-labelled, and markdown-labelled backtick fences before locating the JSON object. */
export function stripMarkdownCodeFences(text: string) {
  return text.replace(/```(?:json|markdown)?/gi, "");
}

/** Pull the JSON plan out of Gemini's pasted reply (code fences and chatter allowed). */
export function parseGeminiPlan(text: string): ParsedPlan {
  const withoutFences = stripMarkdownCodeFences(text);
  const start = withoutFences.indexOf("{");
  const end = withoutFences.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, error: "No plan found. Paste Gemini's whole reply, including the JSON block." };
  let raw: unknown;
  try {
    raw = JSON.parse(relaxJson(withoutFences.slice(start, end + 1)));
  } catch (error) {
    return { ok: false, error: getExactErrorMessage(error) };
  }
  const parsed = trainerPlanSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.message };
  return { ok: true, plan: parsed.data };
}

/** Save the review on the reviewed week and next week's workouts; rolls back new rows on failure. */
/** Split a plan's days into those inside the week being planned and those dated outside it. */
export function splitPlanDays(plan: TrainerPlan, plannedWeek: string) {
  return {
    kept: plan.workouts.filter((w) => isInWeek(w.date, plannedWeek)),
    skipped: plan.workouts.filter((w) => !isInWeek(w.date, plannedWeek)).map((w) => w.date).sort(),
  };
}

export async function saveGeminiPlan(supabase: Db, plan: TrainerPlan, reviewedWeek: string, plannedWeek: string) {
  const { kept: workouts, skipped } = splitPlanDays(plan, plannedWeek);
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
  return {
    workouts: createdWorkoutIds.length,
    newExercises,
    skipped,
    plannedFrom: plannedWeek,
    plannedTo: addDays(plannedWeek, 6),
  };
}
