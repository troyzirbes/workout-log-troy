import { describe, expect, it } from "vitest";
import { findLibraryExercise, isInWeek, isNewTrainerExercise, pickTrainerWeek, sundayOf, trainerPlanSchema, type TrainerPlan } from "./ai-trainer";
import { coachCheckIn, describeWeek, getExactErrorMessage, parseGeminiPlan, splitPlanDays } from "./gemini-coach";

describe("AI trainer planning rules", () => {
  it("weeks run Sunday to Saturday", () => {
    expect(sundayOf("2026-12-05")).toBe("2026-11-29");
    expect(sundayOf("2026-11-29")).toBe("2026-11-29");
    expect(isInWeek("2026-12-12", "2026-12-06")).toBe(true);
    expect(isInWeek("2026-12-13", "2026-12-06")).toBe(false);
  });

  it("reuses library exercises instead of duplicating them", () => {
    const lib = [{ name: "✪ Flyes to Bench Press" }, { name: "Hammer Curls" }];
    expect(findLibraryExercise(lib, "flyes to bench press")?.name).toBe("✪ Flyes to Bench Press");
    expect(findLibraryExercise(lib, "  hammer curls  ")?.name).toBe("Hammer Curls");
    expect(findLibraryExercise(lib, "Zottman Curls")).toBeUndefined();
  });

  it("preserves compound and machine symbols when matching trimmed names case-insensitively", () => {
    const lib = [{ name: "✪ Flyes to Bench Press" }, { name: "➭ Leg Press Machine" }];
    expect(findLibraryExercise(lib, "  ✪ fLYES TO BENCH pRESS  ")).toBe(lib[0]);
    expect(findLibraryExercise(lib, "  ➭ leg press machine  ")).toBe(lib[1]);
    expect(findLibraryExercise(lib, "leg press machine")?.name).toBe("➭ Leg Press Machine");
  });

  it("new trainer exercises are flagged for 14 days", () => {
    const now = new Date("2026-12-20T00:00:00Z");
    expect(isNewTrainerExercise("2026-12-10T00:00:00Z", now)).toBe(true);
    expect(isNewTrainerExercise("2026-12-01T00:00:00Z", now)).toBe(false);
    expect(isNewTrainerExercise(null, now)).toBe(false);
  });
});

describe("parseGeminiPlan", () => {
  const plan = { summary: "Good week.", workouts: [{ date: "2026-12-06", title: "Chest", notes: "", exercises: [{ name: "Flat Dumbbell Bench Press", muscle_group: "Chest", primary_muscles: ["Chest"], supporting_muscles: ["Triceps"], sets: [{ reps: 10, weight: 40 }] }] }] };
  it.each(["```json", "```markdown", "```"])("strips %s fences and extracts the JSON object", (fence) => {
    const res = parseGeminiPlan(`Here you go!\n${fence}\n${JSON.stringify(plan)}\n\`\`\`\nEnjoy.`);
    expect(res.ok && res.plan.workouts[0]?.title).toBe("Chest");
  });
  it("returns the exact JSON.parse error message", () => {
    const text = '{"summary": }';
    let expected = "";
    try {
      JSON.parse(text);
    } catch (error) {
      expected = getExactErrorMessage(error);
    }
    const res = parseGeminiPlan(`\`\`\`json\n${text}\n\`\`\``);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe(expected);
  });
  it("returns the exact schema validation error message", () => {
    const invalid = { summary: "x", workouts: [] };
    const validation = trainerPlanSchema.safeParse(invalid);
    const res = parseGeminiPlan(JSON.stringify(invalid));
    expect(validation.success).toBe(false);
    expect(res.ok).toBe(false);
    if (!res.ok && !validation.success) expect(res.error).toBe(validation.error.message);
  });
  it("quietly fixes trailing commas and comments", () => {
    const sloppy = JSON.stringify(plan).replace('"Chest",', '"Chest", // header\n').replace("}]}]}", "},]},]} /* end */");
    const res = parseGeminiPlan(sloppy);
    expect(res.ok && res.plan.workouts[0]?.exercises[0]?.muscle_group).toBe("Chest");
  });
  it("accepts the complete coach schema", () => {
    const res = parseGeminiPlan(JSON.stringify(plan));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.plan).toEqual(plan);
  });
  it("keeps // inside text like URLs", () => {
    const res = parseGeminiPlan(JSON.stringify({ ...plan, summary: "See https://x.y" }));
    expect(res.ok && res.plan.summary).toBe("See https://x.y");
  });
  it("rejects a reply without the plan", () => {
    expect(parseGeminiPlan("Great job this week!").ok).toBe(false);
    expect(parseGeminiPlan(JSON.stringify({ summary: "x", workouts: [] })).ok).toBe(false);
  });
});

describe("getExactErrorMessage", () => {
  it("preserves Error and Supabase-style error messages", () => {
    expect(getExactErrorMessage(new Error("Validation failed exactly"))).toBe("Validation failed exactly");
    expect(getExactErrorMessage({ message: "duplicate key value violates unique constraint" })).toBe("duplicate key value violates unique constraint");
  });
});

describe("pickTrainerWeek", () => {
  const done = [{ completed: true }];
  const open = [{ completed: false }];
  it("reviews the latest week with a Done workout, even mid-week", () => {
    expect(pickTrainerWeek([{ date: "2026-11-24", exercises: done }, { date: "2026-11-29", exercises: done }, { date: "2026-12-01", exercises: open }]))
      .toEqual({ status: "ok", reviewedWeek: "2026-11-29", plannedWeek: "2026-12-06" });
  });
  it("ignores weeks with no Done workout", () => {
    expect(pickTrainerWeek([{ date: "2026-11-24", exercises: done }, { date: "2026-11-30", exercises: open }]))
      .toEqual({ status: "exists", reviewedWeek: "2026-11-22", plannedWeek: "2026-11-29" });
  });
  it("does nothing when the next week already has workouts", () => {
    expect(pickTrainerWeek([{ date: "2026-11-29", exercises: done }, { date: "2026-12-07", exercises: open }]).status).toBe("exists");
  });
  it("needs a Done workout", () => {
    expect(pickTrainerWeek([{ date: "2026-11-29", exercises: open }]).status).toBe("none");
  });
});

describe("coachCheckIn", () => {
  it("shares two consecutive weeks and plans only the week after the most recent one", () => {
    const shared = coachCheckIn({ reviewedWeek: "2026-12-20", plannedWeek: "2026-12-27",
      previousLogText: "Earlier week: 10x180 | NOTES: tired",
      logText: "Latest week: 12x200 | NOTES: stronger", libraryText: "Chest:" });
    expect(shared).toContain("comparison baseline (2026-12-13 to 2026-12-19)");
    expect(shared).toContain("basis for next week's plan (2026-12-20 to 2026-12-26)");
    expect(shared).toContain("Earlier week: 10x180 | NOTES: tired");
    expect(shared).toContain("Latest week: 12x200 | NOTES: stronger");
    expect(shared).toContain("calculate week-over-week progress");
    expect(shared).toContain("Use the most recent week as the basis for next week's exercises");
    expect(shared).toContain("Plan next week from 2026-12-27 (Sunday) to 2027-01-02 (Saturday)");
  });
  it("identifies an empty comparison week without inventing progress", () => {
    const shared = coachCheckIn({ reviewedWeek: "2026-01-04", plannedWeek: "2026-01-11",
      previousLogText: "", logText: "Latest workout", libraryText: "Chest:" });
    expect(shared).toContain("comparison baseline (2025-12-28 to 2026-01-03):\n\nNo workouts logged.");
    expect(shared).toContain("say so rather than inventing a comparison");
    expect(shared).toContain("Latest workout");
  });
  it("includes personal notes beside the exercise in the shared week", () => {
    const logText = describeWeek([{ date: "2026-11-29", title: "Chest", notes: "Plan instructions", workout_exercises: [
      { position: 0, completed: true, notes: "Left shoulder felt tight.\nReduced weight.", exercises: { name: "Flat Dumbbell Bench Press" }, exercise_sets: [{ set_number: 1, reps: 10, weight: 40 }] },
      { position: 1, completed: false, notes: null, exercises: { name: "Flyes" }, exercise_sets: [] },
    ] }]);
    const shared = coachCheckIn({ reviewedWeek: "2026-11-29", plannedWeek: "2026-12-06", logText, libraryText: "Chest:" });
    expect(shared).toContain("Notes: Plan instructions");
    expect(shared).toContain("completed: yes\n    NOTES: Left shoulder felt tight.\nReduced weight.");
    expect(shared).toContain("Flyes: no sets | completed: no\n    NOTES: none");
    expect(logText.match(/NOTES:/g)).toHaveLength(2);
  });
  const text = coachCheckIn({
    reviewedWeek: "2026-11-29",
    plannedWeek: "2026-12-06",
    logText: "2026-11-29 — Chest A\n  - Flat Dumbbell Bench Press: 10x40 | completed: yes",
    libraryText: "Chest: Flat Dumbbell Bench Press",
  });

  it("shares weights as exact combined totals with no per-hand split", () => {
    const log = describeWeek([
      { date: "2026-11-29", title: "Chest A", notes: null, workout_exercises: [
        { position: 0, completed: true, notes: "Felt strong", exercises: { name: "Flat Dumbbell Bench Press" },
          exercise_sets: [{ set_number: 1, reps: 10, weight: 45 }, { set_number: 2, reps: 8, weight: 52.5 }] },
      ] },
    ]);
    expect(log).toContain("Flat Dumbbell Bench Press: 10x45, 8x52.5 |");
    expect(log).toContain("NOTES: Felt strong");
    expect(log).not.toMatch(/22\.5|26\.25|per hand|per side|each/i);
    expect(text).toContain("combined total in pounds");
    expect(text).toContain("never halve or double it");
    expect(text).not.toContain("per-hand weights in");
    const plan = parseGeminiPlan(JSON.stringify({ summary: "ok", workouts: [{ date: "2026-12-06", title: "Chest", notes: "", exercises: [
      { name: "Flat Dumbbell Bench Press", muscle_group: "Chest", primary_muscles: ["Chest"], supporting_muscles: [], sets: [{ reps: 10, weight: 52.5 }] }] }] }));
    expect(plan.ok && plan.plan.workouts[0]?.exercises[0]?.sets[0]?.weight).toBe(52.5);
  });

  it("repeats the log-reading conventions so a brand-new Gemini chat understands the paste", () => {
    expect(text).toContain("combined total in pounds");
    expect(text).toContain("reps = steps and weight = minutes");
    expect(text).toContain("Core and oblique moves go under \"Back & Posterior Neck\"");
    expect(text).toContain("✪");
    expect(text).toContain("➭");
  });

  it("repeats the JSON rules and the exact week to plan", () => {
    expect(text).toContain("No trailing commas and no comments inside the JSON.");
    expect(text).toContain("Only include dates inside the week I asked you to plan.");
    expect(text).toContain("2026-12-06 (Sunday) to 2026-12-12 (Saturday)");
    expect(text).toContain("usually 1-2; 3 only for a multi-joint compound");
    expect(text).toContain('{ "reps": 10, "weight": 40 }');
    expect(text).toContain('"muscle_group": "Chest"');
  });

  it("uses logged performance and NOTES instead of direction flags", () => {
    const rows = [{ date: "2026-11-29", title: "Chest", notes: null, workout_exercises: [
      { position: 0, completed: true, weight_direction: "same", notes: "Fatigued; keep the setup and protect my shoulder", exercises: { name: "✪ Flyes to Bench Press" }, exercise_sets: [{ set_number: 1, reps: 8, weight: 52.5 }] },
    ] }];
    const log = describeWeek(rows);
    const shared = coachCheckIn({ reviewedWeek: "2026-11-29", plannedWeek: "2026-12-06", logText: log, libraryText: "Chest:" });
    expect(log).toBe("2026-11-29 — Chest\n  - ✪ Flyes to Bench Press: 8x52.5 | completed: yes\n    NOTES: Fatigued; keep the setup and protect my shoulder");
    expect(shared).not.toMatch(/up\/same\/down|next-time weight|weight_direction|Remember what you learn/);
    expect(shared).toContain("Drive progression strictly from actual logged sets, reps, combined-total weights, completed: yes/no status, and per-exercise NOTES");
    expect(shared).toContain("Ignore any default direction flags");
  });

  it("provides a valid JSON example with scannable newline bullets", () => {
    const example = text.slice(text.indexOf('{\n  "summary"'), text.indexOf("\nBody areas:"));
    const raw = JSON.parse(example);
    expect(raw.summary).toBe("- Overview: concise week-over-week review\n\nHighlights:\n- Key logged progress and NOTES\n\nNext Week Focus:\n- Priorities based on the most recent week's performance and NOTES");
    expect(raw.workouts[0].notes).toBe("- Flat Dumbbell Bench Press: form cues and rep ranges");
    const parsed = parseGeminiPlan(example.replace("YYYY-MM-DD", "2026-12-06"));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.plan.summary.split("\n")).toEqual([
        "- Overview: concise week-over-week review", "", "Highlights:", "- Key logged progress and NOTES", "", "Next Week Focus:", "- Priorities based on the most recent week's performance and NOTES",
      ]);
    }
    expect(text).not.toContain('"summary": "120-200');
    expect(text).toContain("encode line breaks as \\n");
  });

  it("allows chat and a six-group scorecard around the single JSON plan", () => {
    expect(text).toContain("Conversational text and a six-group Markdown trend scorecard are welcome before or after the JSON block, outside it");
    const example = text.slice(text.indexOf('{\n  "summary"'), text.indexOf("\nBody areas:")).replace("YYYY-MM-DD", "2026-12-06");
    const reply = `Your two-week trend scorecard:\n| Group | Trend |\n| Chest | Improving |\n\n\`\`\`json\n${example}\n\`\`\`\nLet's discuss any setup concerns.`;
    const parsed = parseGeminiPlan(reply);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.plan.workouts[0]?.exercises[0]?.sets[0]?.weight).toBe(40);
  });

  it("says so when nothing was logged", () => {
    const empty = coachCheckIn({ reviewedWeek: "2026-11-29", plannedWeek: "2026-12-06", logText: "", libraryText: "Chest:" });
    expect(empty).toContain("No workouts logged.");
  });
});

describe("splitPlanDays", () => {
  const plan = {
    summary: "ok",
    workouts: [
      { date: "2026-12-06", title: "A", notes: "", exercises: [] },
      { date: "2026-12-13", title: "B", notes: "", exercises: [] },
      { date: "2026-12-12", title: "C", notes: "", exercises: [] },
    ],
  } as unknown as TrainerPlan;

  it("keeps days inside the planned week and reports days dated outside it", () => {
    const { kept, skipped } = splitPlanDays(plan, "2026-12-06");
    expect(kept.map((w) => w.date)).toEqual(["2026-12-06", "2026-12-12"]);
    expect(skipped).toEqual(["2026-12-13"]);
  });

  it("reports nothing skipped when every day is in the week", () => {
    expect(splitPlanDays(plan, "2026-12-06").skipped).toEqual(["2026-12-13"]);
    const clean = { ...plan, workouts: [plan.workouts[0]!] } as unknown as TrainerPlan;
    expect(splitPlanDays(clean, "2026-12-06").skipped).toEqual([]);
  });
});
