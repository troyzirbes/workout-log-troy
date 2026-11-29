import { describe, expect, it } from "vitest";
import { findLibraryExercise, isInWeek, isNewTrainerExercise, sundayOf } from "./ai-trainer";
import { parseGeminiPlan } from "./gemini-coach";
import { pickTrainerWeek } from "./ai-trainer";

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
    expect(findLibraryExercise(lib, "Zottman Curls")).toBeUndefined();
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
  it("reads a pasted reply with chatter and code fences around the JSON", () => {
    const res = parseGeminiPlan("Here you go!\n```json\n" + JSON.stringify(plan) + "\n```\nEnjoy.");
    expect(res.ok && res.plan.workouts[0]?.title).toBe("Chest");
  });
  it("quietly fixes trailing commas and comments", () => {
    const sloppy = JSON.stringify(plan).replace('"Chest",', '"Chest", // header\n').replace("}]}]}", "},]},]} /* end */");
    const res = parseGeminiPlan(sloppy);
    expect(res.ok && res.plan.workouts[0]?.exercises[0]?.muscle_group).toBe("Chest");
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
