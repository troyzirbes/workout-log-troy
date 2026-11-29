import { Sparkles } from "lucide-react";
import { isNewTrainerExercise } from "@/lib/ai-trainer";

export function NewExerciseBadge({ aiAddedAt }: { aiAddedAt?: string | null }) {
  if (!isNewTrainerExercise(aiAddedAt)) return null;
  return (
    <span
      className="inline-flex shrink-0 animate-pulse items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-foreground shadow-sm"
      title="Added by your Gemini trainer"
    >
      <Sparkles className="size-3" /> New
    </span>
  );
}
