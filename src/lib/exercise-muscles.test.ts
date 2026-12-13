import { describe, expect, it } from "vitest";
import { getExerciseMuscles, muscleKey, musclesWorked, registerSavedMuscles } from "@/lib/exercise-muscles";

describe("dumbbell side bend", () => {
  it("lists side abs as the primary target", () => {
    expect(getExerciseMuscles("Dumbbell Side Bend")?.primary).toEqual(["Obliques (side abs)"]);
  });

  it("shows obliques once, as a primary area, in a workout summary", () => {
    const worked = musclesWorked(["Dumbbell Side Bend"]);
    const obliques = worked.filter((m) => m.key === muscleKey("Obliques (side abs)"));
    expect(obliques).toHaveLength(1);
    expect(obliques[0]).toMatchObject({ label: "Obliques", primary: true });
  });
});

describe("EZ-curl bar bench press", () => {
  it.each([
    ["Incline", "Upper chest"],
    ["Flat", "Chest (middle fibers)"],
    ["Decline", "Lower chest"],
  ])("identifies the %s chest emphasis", (position, primary) => {
    const muscles = getExerciseMuscles(`  ${position.toUpperCase()} EZ-CURL BAR BENCH PRESS  `);
    expect(muscles?.primary).toEqual([primary]);
    expect(muscles?.supporting).toEqual(expect.arrayContaining(["Front shoulders", "Triceps"]));
  });
});

describe("trainer-added exercises", () => {
  it("use the muscle areas Gemini saved", () => {
    registerSavedMuscles([{ name: "✪ Zottman Curl", primary_muscles: ["Biceps"], supporting_muscles: ["Forearms"] }]);
    expect(getExerciseMuscles("Zottman Curl")).toEqual({ primary: ["Biceps"], supporting: ["Forearms"] });
  });

  it("never override built-in labels", () => {
    registerSavedMuscles([{ name: "Hammer Curls", primary_muscles: ["Quads"], supporting_muscles: [] }]);
    expect(getExerciseMuscles("Hammer Curls")?.primary).not.toEqual(["Quads"]);
  });
});
