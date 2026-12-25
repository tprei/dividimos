export const STORY_STEPS = ["eat", "scan", "pick", "settle"] as const;

export type StoryStep = (typeof STORY_STEPS)[number];
