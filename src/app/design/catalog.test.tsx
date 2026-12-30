import { existsSync, readdirSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG } from "./catalog";
import { exampleRef } from "@/shared/ui/example";

const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const examplesOnDisk = readdirSync("src", { encoding: "utf8", recursive: true })
  .filter((entry) => entry.endsWith(".examples.tsx"))
  .map((entry) => `src/${entry}`)
  .sort();

const refs = CATALOG.flatMap((set) => set.examples.map((example) => exampleRef(set, example)));

const WITHOUT_EXAMPLES: Record<string, string> = {
  "src/shared/ui/pull-reveal.tsx": "Visible only while a finger is pulling.",
  "src/shared/ui/screen-header-actions.tsx": "Exports contexts and hooks, shown through the ScreenHeader examples.",
  "src/shared/ui/centered-screen.tsx": "A full-viewport main element, shown on the not-found and error pages.",
  "src/shared/ui/spotlight-dialog.tsx": "Needs the onboarding tour's mask and targets, shown in the tour.",
  "src/shared/ui/motion-provider.tsx": "Loads the animation features and renders nothing of its own.",
  "src/shared/ui/use-confirmation.tsx": "A hook, shown through the ConfirmationDialog examples.",
  "src/shared/ui/state-message.tsx": "The layout under EmptyState and SyncErrorState, shown through their examples.",
  "src/shared/ui/page-error.tsx": "A whole page that broke, shown through the SyncErrorState examples.",
  "src/shared/ui/public-page.tsx": "A page of text, shown on the terms, privacy and support pages.",
  "src/shared/ui/invite-page.tsx": "Only the scroll of a page outside the app, with nothing of its own to show.",
};

describe("UI catalog", () => {
  it("has one examples file on disk for every example set", () => {
    const expected = CATALOG.map((set) => set.source.replace(/\.tsx$/, ".examples.tsx")).sort();
    expect(expected).toEqual(examplesOnDisk);
  });

  it("covers every component under shared/ui, or says why not", () => {
    const components = readdirSync("src/shared/ui")
      .filter((entry) => entry.endsWith(".tsx") && !/\.(examples|test)\.tsx$/.test(entry))
      .map((entry) => `src/shared/ui/${entry}`);
    const covered = new Set(CATALOG.map((set) => set.source));
    expect(components.filter((component) => !covered.has(component)).sort()).toEqual(
      Object.keys(WITHOUT_EXAMPLES).sort(),
    );
  });

  it("points every example set at a component file that exists", () => {
    expect(CATALOG.map((set) => set.source).filter((source) => !existsSync(source))).toEqual([]);
  });

  it("uses slugs and ids that are safe in URLs", () => {
    const invalid = CATALOG.flatMap((set) => [set.slug, ...set.examples.map((example) => example.id)]).filter(
      (value) => !ID_PATTERN.test(value),
    );
    expect(invalid).toEqual([]);
  });

  it("names every slug after its component file, which is how the layout checks find it", () => {
    expect(CATALOG.filter((set) => set.slug !== basename(set.source, ".tsx")).map((set) => set.slug)).toEqual([]);
  });

  it("names every set after the component it documents", () => {
    const componentName = (slug: string) =>
      slug
        .split("-")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join("");
    expect(CATALOG.filter((set) => set.name !== componentName(set.slug)).map((set) => set.slug)).toEqual([]);
  });

  it("writes every useWhen as one sentence that starts with Use it", () => {
    expect(CATALOG.filter((set) => !/^Use it [^.;()]+\.$/.test(set.useWhen)).map((set) => set.slug)).toEqual([]);
  });

  it("gives every example set at least one example", () => {
    expect(CATALOG.filter((set) => set.examples.length === 0).map((set) => set.slug)).toEqual([]);
  });

  it("gives every example a unique ref", () => {
    expect(refs.filter((ref, index) => refs.indexOf(ref) !== index)).toEqual([]);
  });
});
