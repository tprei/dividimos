import { STORY_STEPS, type StoryStep } from "./story-step";

export interface TableRun {
  step: StoryStep;
  /** `start` holds the first frame, `run` plays, `done` shows the last frame because someone is playing with the table. */
  phase: "start" | "run" | "done";
  /** Goes up when the table can't move on from what is on screen and is laid again from scratch. */
  cuts: number;
}

export function firstTableRun(step: StoryStep): TableRun {
  return { step, phase: "start", cuts: 0 };
}

/** The next step carries on from the last one; any other jump lays the table again. */
export function nextTableRun(run: TableRun, step: StoryStep, active: boolean): TableRun {
  const phase = active ? "run" : "start";
  if (step === run.step) return run.phase === "start" && active ? { ...run, phase } : run;
  const follows = STORY_STEPS.indexOf(step) === STORY_STEPS.indexOf(run.step) + 1;
  return { step, phase, cuts: follows ? run.cuts : run.cuts + 1 };
}
