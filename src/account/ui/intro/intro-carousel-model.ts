import { INTRO_SLIDES, LOGIN_SLIDE_TITLE } from "./intro-slides";

export const STORY_COUNT = INTRO_SLIDES.length;
export const LOGIN_INDEX = STORY_COUNT;
export const SLIDE_TITLES = [...INTRO_SLIDES.map((slide) => slide.title), LOGIN_SLIDE_TITLE];

export type CarouselPhase = "settled" | "moving" | "returning" | "dragging";
