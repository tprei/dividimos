// Policy tests for the repository style pass: stylesheet diagnostics, the
// balanced CSS value lexer and cross-file recipe grouping, all on throwaway
// fixtures (checked-in source is never modified). Run with:
//
//   node --test scripts/check-css-slop.test.mjs

import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  checkStylesheet,
  collectClassRecipes,
  findRepeatedRecipes,
  tokenizeCssValue,
} from "./check-css-slop.mjs";

test("tokenizeCssValue separates functions, strings, urls and atoms", () => {
  assert.deepEqual(
    tokenizeCssValue("linear-gradient(90deg, var(--muted), transparent) no-repeat").map((t) => t.kind),
    ["function", "open", "atom", "comma", "function", "open", "word", "close", "comma", "word", "close", "word"],
  );
  assert.deepEqual(
    tokenizeCssValue('url("img.png") center').map((t) => t.kind),
    ["url", "word"],
  );
  assert.equal(tokenizeCssValue('url("img.png")')[0].text, '"img.png"');
  assert.deepEqual(
    tokenizeCssValue("-0.5px 50% #fff").map((t) => t.text),
    ["-0.5px", "50%", "#fff"],
  );
  assert.deepEqual(
    tokenizeCssValue("oklch(0.78 0.16 75 / 30%)").map((t) => t.text),
    ["oklch", "(", "0.78", "0.16", "75", "/", "30%", ")"],
  );
});

test("checkStylesheet allows only the reduced-motion reset bangs", () => {
  const allowed = checkStylesheet(
    `@media (prefers-reduced-motion: reduce) {
  *,
  ::before,
  ::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
`,
    "fixtures/allowed.css",
  );
  assert.deepEqual(allowed, []);
});

test("checkStylesheet reports other bangs with rule, line and column", () => {
  const diagnostics = checkStylesheet(
    `.a {
  color: red !important;
}
@layer base {
  .b .c {
    display: none !important;
  }
}
`,
    "fixtures/bang.css",
  );
  assert.equal(diagnostics.length, 2);
  assert.equal(diagnostics[0].ruleId, "no-css-important");
  assert.equal(diagnostics[0].file, "fixtures/bang.css");
  assert.equal(diagnostics[0].line, 2);
  assert.equal(diagnostics[0].column, 3);
  assert.equal(diagnostics[1].line, 6);
  assert.match(diagnostics[0].message, /!important/);
});

test("checkStylesheet reports a bang outside the reset's exact shape", () => {
  const wrongSelector = checkStylesheet(
    `@media (prefers-reduced-motion: reduce) {
  * { animation-duration: 0.01ms !important; }
}
`,
    "fixtures/wrong-selector.css",
  );
  assert.equal(wrongSelector.length, 1);
  const wrongMedia = checkStylesheet(
    `@media (min-width: 600px) {
  *, ::before, ::after { scroll-behavior: auto !important; }
}
`,
    "fixtures/wrong-media.css",
  );
  assert.equal(wrongMedia.length, 1);
  const wrongValue = checkStylesheet(
    `@media (prefers-reduced-motion: reduce) {
  *, ::before, ::after { animation-duration: 5ms !important; }
}
`,
    "fixtures/wrong-value.css",
  );
  assert.equal(wrongValue.length, 1);
});

test("checkStylesheet flags fixed viewport covers unless they are inert", () => {
  const handBuilt = checkStylesheet(
    ".scrim {\n  position: fixed;\n  inset: 0;\n}\n",
    "fixtures/scrim.css",
  );
  assert.equal(handBuilt.length, 1);
  assert.equal(handBuilt[0].ruleId, "no-manual-overlay");
  assert.equal(handBuilt[0].line, 1);

  const artwork = checkStylesheet(
    ".fx {\n  position: fixed;\n  inset: 0;\n  pointer-events: none;\n}\n",
    "fixtures/fx.css",
  );
  assert.deepEqual(artwork, []);

  const chrome = checkStylesheet(
    ".bar {\n  position: fixed;\n  top: 0;\n  left: 0;\n  right: 0;\n}\n",
    "fixtures/bar.css",
  );
  assert.deepEqual(chrome, []);
});

test("checkStylesheet flags literal curves and shadow geometry in globals.css", () => {
  const diagnostics = checkStylesheet(
    `:root {
  --ease-intro-enter: cubic-bezier(0.22, 1, 0.36, 1);
}
.a {
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  animation-timing-function: cubic-bezier(0.55, 0, 0.25, 1);
}
.b {
  box-shadow: 0 2px 6px oklch(0.78 0.16 75 / 30%);
}
.c {
  box-shadow: var(--shadow-range-thumb);
}
.d {
  animation: intro-fade-up 0.32s cubic-bezier(0.22, 1, 0.36, 1);
}
`,
    "src/app/globals.css",
  );
  assert.deepEqual(
    diagnostics.map((d) => [d.ruleId, d.file, d.line, d.column]),
    [
      ["no-inline-effect", "src/app/globals.css", 5, 3],
      ["no-inline-effect", "src/app/globals.css", 6, 3],
      ["no-inline-effect", "src/app/globals.css", 9, 3],
      ["no-inline-effect", "src/app/globals.css", 15, 3],
    ],
  );
  assert.match(diagnostics[0].message, /--ease-\*/);
  assert.match(diagnostics[2].message, /--shadow-\*/);
});

test("checkStylesheet allows effect token definitions, steps() and keyword easing", () => {
  const allowed = checkStylesheet(
    `:root {
  --ease-lights-bloom: cubic-bezier(0.55, 0, 0.25, 1);
  --shadow-range-thumb: 0 2px 6px oklch(0.78 0.16 75 / 30%);
}
.a {
  transition: opacity 0.25s ease;
  animation: intro-dot-fill linear forwards;
  animation-timing-function: steps(1, end);
  box-shadow: var(--shadow-range-thumb);
}
@keyframes k {
  0% {
    animation-timing-function: steps(2, jump-none);
  }
}
`,
    "src/app/globals.css",
  );
  assert.deepEqual(allowed, []);
});

test("checkStylesheet leaves component modules' own effects alone", () => {
  const moduleDiagnostics = checkStylesheet(
    `.thumb {
  box-shadow: 0 2px 6px oklch(0.78 0.16 75 / 30%);
  transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}
`,
    "src/components/x/x.module.css",
  );
  assert.deepEqual(moduleDiagnostics, []);
});

test("checkStylesheet turns parse failures into diagnostics", () => {
  const diagnostics = checkStylesheet(".a { color: red;", "fixtures/broken.css");
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].ruleId, "stylesheet-parse");
});

test("checkStylesheet flags stock palette colors inside @apply", () => {
  const diagnostics = checkStylesheet(
    ".a {\n  @apply rounded-lg bg-white text-black;\n}\n",
    "fixtures/apply-palette.css",
  );
  assert.equal(diagnostics.length, 2);
  assert.ok(diagnostics.every((d) => d.ruleId === "no-default-palette"));
  assert.equal(diagnostics[0].line, 2);
  assert.equal(diagnostics[0].column, 3);
  assert.match(diagnostics[0].message, /bg-white/);
  assert.match(diagnostics[1].message, /text-black/);
  const clean = checkStylesheet(
    ".a {\n  @apply rounded-lg bg-paper whitespace-nowrap;\n}\n",
    "fixtures/apply-clean.css",
  );
  assert.deepEqual(clean, []);
});

const TEN_TOKENS = "mx-auto flex min-h-dvh w-full max-w-lg flex-col items-center justify-center px-6 text-center";

test("findRepeatedRecipes groups identical blocks across files only", () => {
  const { recipes } = collectClassRecipes(
    `export function A() {
  return <main className="${TEN_TOKENS}">x</main>;
}
`,
    "src/a.tsx",
  );
  const { recipes: more } = collectClassRecipes(
    `export function B() {
  return <main className="${TEN_TOKENS}">y</main>;
}
`,
    "src/b.tsx",
  );
  const diagnostics = findRepeatedRecipes([...recipes, ...more]);
  assert.equal(diagnostics.length, 2);
  assert.ok(diagnostics.every((d) => d.ruleId === "no-repeated-class-recipe"));
  assert.equal(diagnostics[0].file, "src/a.tsx");
  assert.match(diagnostics[0].message, /src\/b\.tsx:2/);
});

test("findRepeatedRecipes ignores short blocks and single-file repeats", () => {
  const short = "flex items-center";
  const sameFile = collectClassRecipes(
    `export function A() {
  return <main className="${TEN_TOKENS}">x</main>;
}
export function B() {
  return <main className="${TEN_TOKENS}">y</main>;
}
`,
    "src/a.tsx",
  );
  const other = collectClassRecipes(
    `export function C() {
  return <main className="${short}">z</main>;
}
`,
    "src/c.tsx",
  );
  assert.deepEqual(findRepeatedRecipes([...sameFile.recipes, ...other.recipes]), []);
});

test("collectClassRecipes follows cva variants and cn aliases", () => {
  const source = `
import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";
const button = cva("inline-flex h-10 w-10 items-center justify-center rounded-full border", {
  variants: { tone: { solid: "bg-primary text-primary-foreground" } },
});
export function A({ active }: { active: boolean }) {
  return <div className={cn("grid gap-2 p-4 m-4 flex flex-col items-start justify-between rounded-tight", active && "border-4")} />;
}
`;
const { recipes } = collectClassRecipes(source, "src/d.tsx");
const texts = recipes.map((recipe) => recipe.text);
assert.ok(texts.includes("inline-flex h-10 w-10 items-center justify-center rounded-full border"));
assert.ok(texts.includes("bg-primary text-primary-foreground"));
assert.ok(texts.includes("grid gap-2 p-4 m-4 flex flex-col items-start justify-between rounded-tight"));
assert.ok(texts.some((text) => text.includes("grid gap-2 p-4") && text.includes("border-4")));
});

test("collectClassRecipes reports TypeScript parse failures", () => {
  const { diagnostics } = collectClassRecipes("export function A( {", "src/broken.tsx");
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].ruleId, "typescript-parse");
});
