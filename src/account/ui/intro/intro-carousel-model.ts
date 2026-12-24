import { INTRO_SLIDES, LOGIN_SLIDE_TITLE } from "./intro-slides";
import type { IntroSceneStage } from "./scene-stage";

export const STORY_COUNT = INTRO_SLIDES.length;
export const LOGIN_INDEX = STORY_COUNT;
export const SLIDE_TITLES = [...INTRO_SLIDES.map((slide) => slide.title), LOGIN_SLIDE_TITLE];

export type CarouselPhase =
  | { kind: "settled" }
  | { kind: "moving" }
  | { kind: "returning" }
  | { kind: "dragging"; entered: boolean };

export function stageOf(slide: number, index: number, phase: CarouselPhase): IntroSceneStage {
  if (slide !== index) return "rest";
  if (phase.kind === "settled") return "play";
  if (phase.kind === "moving") return "ready";
  if (phase.kind === "dragging" && !phase.entered) return "ready";
  return "rest";
}
