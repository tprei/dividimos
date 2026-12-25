import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const GLOBALS = fileURLToPath(new URL("../src/app/globals.css", import.meta.url));
const ROOT = fileURLToPath(new URL("..", import.meta.url));

const PAIRS = [
  ["text-body-compact", "text-[15px]"],
  ["text-body-emphasis", "text-[17px]"],
  ["text-intro-support", "text-[12.5px]"],
  ["text-landing-avatar", "text-[11.5px]"],
  ["text-landing-detail", "text-[13.5px]"],
  ["text-landmark-heading", "text-[clamp(27px,6vw,40px)]"],
  ["text-auth-panel-title", "text-[22px]"],
  ["text-auth-story-title", "text-[28px]"],
  ["text-auth-story-title-short", "text-[25px]"],
  ["text-auth-story-title-tiny", "text-[23px]"],
  ["text-auth-story-title-wide", "text-[34px]"],
  ["text-auth-story-body-tiny", "text-[14.5px]"],
  ["text-apple-label/6", "text-[20.64px]/6"],
  ["text-apple-label-compact", "text-[18.92px]"],
  ["text-google-label/6", "text-[16.8px]/6"],
  ["text-google-label-compact", "text-[15.4px]"],
  ["text-auth-note", "text-[11px]"],
  ["text-wizard-index", "text-[11px]"],
  ["text-receipt-avatar", "text-[9.5px]"],
  ["text-landing-feature-title", "text-[15.5px]"],
  ["text-avatar-initials-hidden", "text-[0px]"],
  ["font-apple-sign-in", "font-[family-name:system-ui]"],
  ["font-google-sign-in", "font-[family-name:var(--font-google-sans)]"],
  ["rounded-tight", "rounded-[0.25rem]"],
  ["rounded-control", "rounded-[0.5rem]"],
  ["rounded-panel", "rounded-[0.75rem]"],
  ["rounded-r-panel", "rounded-r-[0.75rem]"],
  ["rounded-l-panel", "rounded-l-[0.75rem]"],
  ["rounded-br-tight", "rounded-br-[0.25rem]"],
  ["rounded-tl-tight", "rounded-tl-[0.25rem]"],
  ["rounded-landing-control", "rounded-[10px]"],
  ["rounded-intro-control", "rounded-[14px]"],
  ["rounded-group-mark", "rounded-[28%]"],
  ["shadow-intro-cta", "shadow-[0_4px_0_var(--cta-edge)]"],
  ["shadow-intro-cta-pressed", "shadow-[0_2px_0_var(--cta-edge)]"],
  ["shadow-sign-in", "shadow-[0_3px_0_var(--obj-edge)]"],
  ["shadow-sign-in-pressed", "shadow-[0_2px_0_var(--obj-edge)]"],
  ["shadow-intro-object", "shadow-[0_6px_0_var(--obj-shadow)]"],
];

async function compileDeclarations(classes) {
  const source = readFileSync(GLOBALS, "utf8").replace(
    '@import "tailwindcss" source("..");',
    '@import "tailwindcss" source(none);',
  );
  const css = `${source}\n@source inline(${JSON.stringify(classes.join(" "))});\n`;
  const result = await postcss([tailwind({ base: ROOT })]).process(css, { from: GLOBALS });
  const declarations = new Map();
  result.root.walkRules((rule) => {
    const name = rule.selector.replace(/\\(.)/g, "$1");
    if (!name.startsWith(".") || !classes.includes(name.slice(1))) return;
    const body = rule.nodes
      .filter((node) => node.type === "decl")
      .map((decl) => `${decl.prop}: ${decl.value}`);
    declarations.set(name.slice(1), body);
  });
  return declarations;
}

test("a class written outside src never reaches the stylesheet", async () => {
  const css = readFileSync(GLOBALS, "utf8");
  const result = await postcss([tailwind({ base: ROOT, optimize: false })]).process(css, { from: GLOBALS });
  assert.match(result.css, /\.flex \{/);
  assert.doesNotMatch(result.css, /987\.5px/, "w-[987.5px] appears only in this test file");
});

test("each named utility emits exactly the declarations of the bracket value it replaced", async () => {
  const declarations = await compileDeclarations(PAIRS.flat());
  for (const [named, bracket] of PAIRS) {
    const namedBody = declarations.get(named);
    const bracketBody = declarations.get(bracket);
    assert.ok(namedBody && namedBody.length > 0, `${named} generated no declarations`);
    assert.ok(bracketBody && bracketBody.length > 0, `${bracket} generated no declarations`);
    assert.deepEqual(namedBody, bracketBody, `${named} differs from ${bracket}`);
  }
});
