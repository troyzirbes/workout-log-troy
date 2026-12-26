import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getExactErrorMessage } from "@/lib/gemini-coach";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function WorkoutExerciseNotes({ id, workoutId, name, initialNotes }: {
  id: string;
  workoutId: string;
  name: string;
  initialNotes: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(initialNotes ?? "");
  const qc = useQueryClient();
  const save = useMutation({
    // Serialize keystrokes so a slower earlier write never replaces newer text.
    scope: { id: `exercise-notes-${id}` },
    mutationFn: async (notes: string) => {
      const { error } = await supabase.from("workout_exercises")
        .update({ notes: notes.trim() ? notes : null }).eq("id", id).select("id").single();
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workout", workoutId] });
    },
  });

  return (
    <div className="mt-3">
      <Button variant="link" size="sm" className="h-auto px-0 py-1"
        aria-expanded={open} aria-controls={`notes-${id}`}
        onClick={() => setOpen(!open)}>
        NOTES
      </Button>
      {!open && text && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{text}</p>}
      {open && (
        <Textarea id={`notes-${id}`} aria-label={`Notes for ${name}`}
          className="mt-2" placeholder="How did this exercise feel? Anything Gemini should know?"
          value={text} onChange={(event) => {
            const next = event.target.value;
            setText(next);
            save.mutate(next);
          }} />
      )}
      <p role="status" className="mt-1 text-xs text-muted-foreground">
        {save.isPending ? "Saving notes…" : save.isSuccess ? "Notes saved" : open ? "Saves automatically · included in Share w/Gemini" : ""}
      </p>
      {save.isError && (
        <div role="alert" className="text-sm text-destructive">
          Notes not saved: {getExactErrorMessage(save.error)}
          <Button variant="link" size="sm" onClick={() => save.mutate(text)}>Retry</Button>
        </div>
      )}
    </div>
  );
}