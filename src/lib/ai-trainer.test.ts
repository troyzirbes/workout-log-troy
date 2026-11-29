import { describe, expect, it } from "vitest";
import { estimateCredits, findLibraryExercise, isInWeek, isNewTrainerExercise, isOverGuardrail, sundayOf, weekStartUtc } from "./ai-trainer";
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

describe("weekly credit guardrail", () => {
  it("estimates a run from text in and out at Gemini's list price", () => {
    expect(estimateCredits(490, 1004)).toBeCloseTo(0.01653, 4);
  });
  it("flags once a week's Gemini use reaches 1 credit", () => {
    expect(isOverGuardrail(0.99)).toBe(false);
    expect(isOverGuardrail(1)).toBe(true);
  });
  it("weeks reset on Sunday", () => {
    expect(weekStartUtc(new Date("2026-12-02T15:00:00Z"))).toBe("2026-11-29T00:00:00.000Z");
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
