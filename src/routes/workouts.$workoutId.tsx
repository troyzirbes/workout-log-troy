import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  DndContext, MouseSensor, TouchSensor, KeyboardSensor,
  closestCenter, useSensor, useSensors, type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import {
  ArrowLeft,
  ArrowDown,
  CheckCircle2,
  ArrowRight,
  ArrowUp,
  Pencil,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Trash2,
} from "lucide-react";

import { isNewTrainerExercise } from "@/lib/ai-trainer";
import { NewExerciseBadge } from "@/components/NewExerciseBadge";
import { AppShell } from "@/components/AppShell";
import { AnatomyMap } from "@/components/AnatomyMap";
import { SortableExercise } from "@/components/SortableExercise";
import { ExerciseFeelingCues } from "@/components/ExerciseFeelingCues";
import { WorkoutExerciseNotes } from "@/components/WorkoutExerciseNotes";
import { nextExercisePosition, reorderExercises } from "@/lib/exercise-order";
import { getExerciseMuscles, musclesWorked } from "@/lib/exercise-muscles";
import { supabase } from "@/integrations/supabase/client";
import {
  exercisesQuery,
  groupExercisesByMuscleGroup,
  isStairClimber,
  workoutDetailQuery,
  type LastPerformance,
  type WeightDirection,
  type WorkoutExercise,
} from "@/lib/workout-queries";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";

export const Route = createFileRoute("/workouts/$workoutId")({
  head: () => ({
    meta: [
      { title: "Workout Details — Lift Log" },
      {
        name: "description",
        content: "Exercises, sets, reps and weights for this training session.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { property: "og:title", content: "Workout Details — Lift Log" },
      {
        property: "og:description",
        content: "Exercises, sets, reps and weights for this training session.",
      },
    ],
  }),
  component: WorkoutDetail,
});

function formatDate(value: string) {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

const DIRECTION_EMOJI: Record<WeightDirection, string> = {
  up: "⬆️",
  same: "➡️",
  down: "⬇️",
};

function LastTime({ last, timeSteps = false }: { last?: LastPerformance; timeSteps?: boolean }) {
  if (!last) {
    return (
      <p className="mt-1 text-xs text-muted-foreground">First time logging this one.</p>
    );
  }
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      Last time ({formatDate(last.date)}):{" "}
      {timeSteps
        ? last.sets.map((s) => `${s.weight} min · ${s.reps} steps`).join(" · ")
        : last.sets.map((s) => `${s.reps}×${s.weight}`).join(" · ")}
      <span className="ml-2" aria-label={`Weight direction: ${last.weightDirection}`}>
        {DIRECTION_EMOJI[last.weightDirection]} 🏋️
      </span>
    </p>
  );
}

const REST_SECONDS = 90;

function formatTime(totalSeconds: number) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function RestTimer() {
  const [secondsLeft, setSecondsLeft] = useState(REST_SECONDS);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (!running) return;
    if (secondsLeft <= 0) {
      setRunning(false);
      setFinished(true);
      return;
    }
    const id = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(id);
          setRunning(false);
          setFinished(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [running, secondsLeft]);

  const start = () => {
    setFinished(false);
    setRunning(true);
  };
  const pause = () => setRunning(false);
  const reset = () => {
    setRunning(false);
    setFinished(false);
    setSecondsLeft(REST_SECONDS);
  };

  return (
    <div
      className={cn(
        "fixed top-20 right-4 z-50 flex max-w-[16rem] items-center gap-3 rounded-2xl border p-3 shadow-lg backdrop-blur transition-colors",
        finished
          ? "border-success bg-success-soft/95"
          : "surface-soft border-border bg-background/95",
      )}
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
        <Timer className="size-4" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span
            className={cn(
              "font-display text-2xl font-semibold tabular-nums leading-none",
              finished ? "text-success" : "text-foreground",
            )}
          >
            {formatTime(secondsLeft)}
          </span>
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
            Rest
          </span>
        </div>
        {finished && (
          <p className="mt-1 text-xs font-medium text-success">Time's up — next set.</p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {!running ? (
          <Button size="icon" className="size-8" onClick={start} aria-label="Start timer">
            <Play className="size-4" />
          </Button>
        ) : (
          <Button size="icon" className="size-8" variant="secondary" onClick={pause} aria-label="Pause timer">
            <Pause className="size-4" />
          </Button>
        )}
        <Button size="icon" className="size-8" variant="outline" onClick={reset} aria-label="Reset timer">
          <RotateCcw className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function WorkoutDetail() {
  const { workoutId } = Route.useParams();
  const qc = useQueryClient();
  const detail = workoutDetailQuery(workoutId);
  const { data, isLoading } = useQuery(detail);
  const { data: exercises = [] } = useQuery(exercisesQuery);
  const [picked, setPicked] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [notes, setNotes] = useState("");
  const [orderError, setOrderError] = useState("");
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { delay: 180, tolerance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const workout = data?.workout;

  useEffect(() => {
    if (workout) {
      setTitle(workout.title);
      setDate(workout.date);
      setNotes(workout.notes ?? "");
    }
  }, [workout?.id, workout?.title, workout?.date, workout?.notes]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: detail.queryKey });
    qc.invalidateQueries({ queryKey: ["workouts"] });
  };

  const saveWorkout = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("workouts")
        .update({
          title: title.trim() || "Workout",
          date,
          notes: notes.trim() || null,
        })
        .eq("id", workoutId);
      if (error) throw error;
    },
    onSuccess: () => {
      setEditOpen(false);
      invalidate();
    },
  });

  const setEntryDirection = useMutation({
    mutationFn: async ({ id, direction }: { id: string; direction: WeightDirection }) => {
      const { error } = await supabase
        .from("workout_exercises")
        .update({ weight_direction: direction })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const setEntryCompleted = useMutation({
    mutationFn: async ({ id, completed }: { id: string; completed: boolean }) => {
      const { error } = await supabase
        .from("workout_exercises")
        .update({ completed })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: invalidate,
    onError: () => toast.error("Couldn't save exercise completion. Please try again."),
  });

  const saveOrder = useMutation({
    mutationFn: async (entries: WorkoutExercise[]) => {
      const results = await Promise.all(entries.map(async (entry) => {
        const { data: saved, error } = await supabase
          .from("workout_exercises")
          .update({ position: entry.position })
          .eq("workout_id", workoutId)
          .eq("id", entry.id)
          .select("id");
        if (error) throw error;
        if (saved?.length !== 1) throw new Error("Exercise order was not saved");
      }));
      return results;
    },
    onMutate: async (entries) => {
      setOrderError("");
      await qc.cancelQueries({ queryKey: detail.queryKey });
      qc.setQueryData<Awaited<ReturnType<typeof detail.queryFn>>>(detail.queryKey, (current) =>
        current ? { ...current, entries } : current,
      );
    },
    onError: () => setOrderError("Couldn't save the full exercise order. Please try again."),
    onSettled: invalidate,
  });

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id || saveOrder.isPending || !data) return;
    const reordered = reorderExercises(data.entries, String(active.id), String(over.id));
    if (reordered !== data.entries) saveOrder.mutate(reordered);
  };

  const addExercise = useMutation({
    mutationFn: async (exerciseId: string) => {
      const { error } = await supabase.from("workout_exercises").insert({
        workout_id: workoutId,
        exercise_id: exerciseId,
        position: nextExercisePosition(data?.entries ?? []),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setPicked("");
      invalidate();
    },
  });

  const removeExercise = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("workout_exercises").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const addSet = useMutation({
    mutationFn: async ({ id, next, name }: { id: string; next: number; name: string }) => {
      const stairs = isStairClimber(name);
      const { error } = await supabase
        .from("exercise_sets")
        .insert({
          workout_exercise_id: id,
          set_number: next,
          reps: stairs ? 100 : 8,
          weight: stairs ? 10 : 0,
        });
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const updateSet = useMutation({
    mutationFn: async ({
      id,
      field,
      value,
    }: {
      id: string;
      field: "reps" | "weight";
      value: number;
    }) => {
      const { error } = await supabase
        .from("exercise_sets")
        .update(field === "reps" ? { reps: value } : { weight: value })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const removeSet = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("exercise_sets").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  if (isLoading) {
    return (
      <AppShell>
        <p className="text-sm text-muted-foreground">Loading…</p>
      </AppShell>
    );
  }

  if (!workout) {
    return (
      <AppShell>
        <h1 className="text-2xl font-semibold">Workout not found</h1>
        <Link to="/" className="mt-4 inline-block text-sm text-primary underline">
          Back to workouts
        </Link>
      </AppShell>
    );
  }

  const entries = data.entries;
  const lastByExercise = data.lastByExercise;
  const used = new Set(entries.map((e) => e.exercise_id));
  const workedMuscles = musclesWorked(entries.map((e) => e.exercises.name));

  return (
    <AppShell>
      <Link
        to="/"
        className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> All workouts
      </Link>

      <RestTimer />

      <header className="surface-soft rounded-2xl border border-border p-5 transition-colors">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold">{workout.title}</h1>
          <Dialog open={editOpen} onOpenChange={setEditOpen}>
            <DialogTrigger asChild>
              <Button variant="secondary" size="sm">
                <Pencil className="size-4" /> Edit
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Edit workout</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="edit-date">Date</Label>
                  <Input
                    id="edit-date"
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit-title">Name</Label>
                  <Input
                    id="edit-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit-notes">Notes</Label>
                  <Textarea
                    id="edit-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
                <Button
                  className="w-full"
                  onClick={() => saveWorkout.mutate()}
                  disabled={saveWorkout.isPending}
                >
                  Save changes
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{formatDate(workout.date)}</p>
        {workout.notes && <p className="mt-3 text-sm">{workout.notes}</p>}

        {workedMuscles.length > 0 && (
          <div className="mt-5 grid gap-6 sm:grid-cols-[1fr_auto] sm:items-start">
            <div className="space-y-4">
              <span className="text-xs uppercase tracking-wide text-muted-foreground">
                Muscles worked
              </span>
              <div>
                <p className="mb-1.5 text-xs font-medium">Primary</p>
                <div className="flex flex-wrap gap-1.5">
                  {workedMuscles.filter((m) => m.primary).map((m) => (
                    <Badge key={m.key} variant="default">{m.label}</Badge>
                  ))}
                </div>
              </div>
              {workedMuscles.some((m) => !m.primary) && (
                <div>
                  <p className="mb-1.5 text-xs font-medium">Supporting</p>
                  <div className="flex flex-wrap gap-1.5">
                    {workedMuscles.filter((m) => !m.primary).map((m) => (
                      <Badge key={m.key} variant="outline">{m.label}</Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <AnatomyMap muscles={workedMuscles} />
          </div>
        )}
      </header>

      <div className="mt-8 flex flex-wrap items-center gap-2">
        <Select value={picked} onValueChange={setPicked}>
          <SelectTrigger className="w-64">
            <SelectValue placeholder="Add an exercise…" />
          </SelectTrigger>
          <SelectContent>
            {groupExercisesByMuscleGroup(
              exercises.filter((e) => !used.has(e.id)),
            ).map(([group, items]) => (
              <SelectGroup key={group}>
                <SelectLabel>{group}</SelectLabel>
                {items.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.name}{isNewTrainerExercise(e.ai_added_at) ? " ✨ New" : ""}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <Button disabled={!picked || saveOrder.isPending || addExercise.isPending || removeExercise.isPending} onClick={() => addExercise.mutate(picked)}>
          <Plus className="size-4" /> Add
        </Button>
        <Link
          to="/exercises"
          className="text-sm text-muted-foreground underline underline-offset-4"
        >
          Manage library
        </Link>
      </div>

      {orderError && <p role="alert" className="mt-4 text-sm text-destructive">{orderError}</p>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={entries.map((entry) => entry.id)} strategy={verticalListSortingStrategy}>
      <div className="mt-6 space-y-4" aria-label="Workout exercises" aria-busy={saveOrder.isPending}>
        {entries.length === 0 && (
          <div className="surface-soft rounded-2xl border border-border p-10 text-center text-sm text-muted-foreground">
            No exercises assigned to this workout yet.
          </div>
        )}

        {entries.map((entry) => {
          const muscles = getExerciseMuscles(entry.exercises.name);
          const stairs = isStairClimber(entry.exercises.name);
          return (
          <SortableExercise
            key={entry.id}
            id={entry.id}
            name={entry.exercises.name}
            disabled={saveOrder.isPending || addExercise.isPending || removeExercise.isPending}
            className={cn(
              "overflow-hidden rounded-2xl border transition-colors",
              entry.weight_direction === "up"
                ? "border-success bg-success-soft"
                : "surface-soft border-border",
              entry.completed && "ring-1 ring-success",
            )}
          >
            {(dragHandle) => <>
            <div className="flex items-center gap-2 border-b border-border px-3 py-1">
              {dragHandle}
              <span className="text-xs tabular-nums text-muted-foreground">{entry.position + 1}</span>
              <div className="ml-auto flex items-center gap-2 pr-2">
                <Checkbox
                  id={`${entry.id}-completed`}
                  checked={entry.completed}
                  disabled={setEntryCompleted.isPending}
                  onCheckedChange={(checked) =>
                    setEntryCompleted.mutate({ id: entry.id, completed: checked === true })
                  }
                />
                <Label htmlFor={`${entry.id}-completed`} className="cursor-pointer text-sm">
                  Completed as planned
                </Label>
                {entry.completed && <CheckCircle2 className="size-4 text-success" aria-label="Completed" />}
              </div>
            </div>
            <div className="grid gap-5 p-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="flex min-w-0 gap-3 sm:gap-4">
              {entry.exercises.gif_url ? (
                <img
                  src={entry.exercises.gif_url}
                  alt={`${entry.exercises.name} demonstration`}
                  loading="lazy"
                  className="size-16 shrink-0 rounded-xl object-cover sm:size-24"
                />
              ) : (
                <div className="flex size-16 shrink-0 items-center justify-center rounded-xl bg-muted text-center text-xs text-muted-foreground sm:size-24">
                  No demo
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-lg font-semibold">
                        {entry.exercises.name}
                      </h2>
                      <NewExerciseBadge aiAddedAt={entry.exercises.ai_added_at} />
                      {entry.weight_direction === "up" && (
                        <ArrowUp className="size-5 text-success" aria-label="Increase weights next time" />
                      )}
                      {entry.weight_direction === "same" && (
                        <ArrowRight className="size-5 text-muted-foreground" aria-label="Keep weights the same" />
                      )}
                      {entry.weight_direction === "down" && (
                        <ArrowDown className="size-5 text-warning" aria-label="Decrease weights next time" />
                      )}
                    </div>
                    {entry.exercises.muscle_group && (
                      <Badge variant="outline" className="mt-1">
                        {entry.exercises.muscle_group}
                      </Badge>
                    )}
                    {muscles && (
                      <dl className="mt-2 space-y-1 text-xs leading-relaxed text-muted-foreground">
                        <div>
                          <dt className="inline font-medium text-foreground">Primary: </dt>
                          <dd className="inline">{muscles.primary.join(" · ")}</dd>
                        </div>
                        {muscles.supporting.length > 0 && (
                          <div>
                            <dt className="inline font-medium text-foreground">Supporting: </dt>
                            <dd className="inline">{muscles.supporting.join(" · ")}</dd>
                          </div>
                        )}
                      </dl>
                    )}
                    <LastTime last={lastByExercise.get(entry.exercise_id)} timeSteps={stairs} />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove exercise from workout"
                    disabled={saveOrder.isPending || removeExercise.isPending}
                    onClick={() => removeExercise.mutate(entry.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>

                <div className="mt-3 space-y-2">
                  <WorkoutExerciseNotes id={entry.id} workoutId={workoutId}
                    name={entry.exercises.name} initialNotes={entry.notes ?? null} />
                  {entry.exercise_sets.length > 0 && (
                    <div className="grid grid-cols-[2rem_1fr_1fr_2.25rem] items-center gap-2 text-xs uppercase tracking-wide text-muted-foreground">
                      <span>Set</span>
                      <Label className="text-xs">{stairs ? "Steps" : "Reps"}</Label>
                      <Label className="text-xs">{stairs ? "Minutes" : "Weight"}</Label>
                      <span />
                    </div>
                  )}
                  {entry.exercise_sets.map((set) => (
                    <div
                      key={set.id}
                      className="grid grid-cols-[2rem_1fr_1fr_2.25rem] items-center gap-2"
                    >
                      <span className="text-sm font-medium">{set.set_number}</span>
                      <Input
                        type="number"
                        min={0}
                        defaultValue={set.reps}
                        aria-label={stairs ? "Steps" : "Reps"}
                        onBlur={(e) =>
                          updateSet.mutate({
                            id: set.id,
                            field: "reps",
                            value: Number(e.target.value) || 0,
                          })
                        }
                      />
                      <Input
                        type="number"
                        min={0}
                        step={stairs ? "1" : "0.5"}
                        defaultValue={set.weight}
                        aria-label={stairs ? "Minutes" : "Weight"}
                        onBlur={(e) =>
                          updateSet.mutate({
                            id: set.id,
                            field: "weight",
                            value: Number(e.target.value) || 0,
                          })
                        }
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Delete set"
                        onClick={() => removeSet.mutate(set.id)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-4">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        addSet.mutate({
                          id: entry.id,
                          next: entry.exercise_sets.length + 1,
                          name: entry.exercises.name,
                        })
                      }
                    >
                      <Plus className="size-4" /> Add set
                    </Button>
                    <RadioGroup
                      value={entry.weight_direction}
                      onValueChange={(value) =>
                        setEntryDirection.mutate({
                          id: entry.id,
                          direction: value as WeightDirection,
                        })
                      }
                      className="flex flex-wrap items-center gap-4"
                    >
                      <div className="flex items-center gap-2">
                        <RadioGroupItem value="up" id={`${entry.id}-up`} />
                        <Label htmlFor={`${entry.id}-up`} className="cursor-pointer text-sm">
                          ⬆️ Up
                        </Label>
                      </div>
                      <div className="flex items-center gap-2">
                        <RadioGroupItem value="same" id={`${entry.id}-same`} />
                        <Label htmlFor={`${entry.id}-same`} className="cursor-pointer text-sm">
                          ➡️ Same
                        </Label>
                      </div>
                      <div className="flex items-center gap-2">
                        <RadioGroupItem value="down" id={`${entry.id}-down`} />
                        <Label htmlFor={`${entry.id}-down`} className="cursor-pointer text-sm">
                          ⬇️ Down
                        </Label>
                      </div>
                    </RadioGroup>
                  </div>
                </div>
              </div>
            </div>
            <ExerciseFeelingCues name={entry.exercises.name} />
            </div>
            </>}
          </SortableExercise>
          );
        })}
      </div>
      </SortableContext>
      </DndContext>
    </AppShell>
  );
}
