import { describe, expect, it } from "vitest";
import { findLibraryExercise, isInWeek, isNewTrainerExercise, sundayOf } from "./ai-trainer";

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
