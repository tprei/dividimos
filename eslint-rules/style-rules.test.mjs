import "./loading-states.test.mjs";
// Policy tests for the style candidate scanner and the dividimos style rules.
// Bad examples must fail the rule and confounders must pass; both sides are
// written as literals, never derived from the rule's own output. Run with:
//
//   node --test eslint-rules/style-rules.test.mjs

import { strict as assert } from "node:assert";
import { Linter, RuleTester } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { test } from "node:test";
import { dividimos } from "./dividimos.mjs";
import { scanCandidates, visitStyleSinks } from "./style-candidates.mjs";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    parserOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      ecmaFeatures: { jsx: true },
    },
  },
});

test("no-arbitrary-timing flags property escapes and bracket utilities", () => {
  ruleTester.run("no-arbitrary-timing", dividimos.rules["no-arbitrary-timing"], {
    valid: [
      { code: "export const A = () => <div className=\"duration-300 delay-150 animate-pulse\" />;" },
      { code: "export const A = () => <div className={cn(base, \"ease-out\")} />;" },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = ({ speed }: { speed: string }) => <div className={cn(base, \`duration-\${speed}\`)} />;
        `,
      },
      { code: "const timing = \"[animation-duration:300ms]\";" },
    ],
    invalid: [
      {
        code: "export const A = () => <div className=\"intro-fade-up [animation-duration:300ms]\" />;",
        errors: [
          {
            message:
              "Move animation timing out of the class list ([animation-duration:300ms]): use the built-in duration/delay utilities, or a named animation class in src/app/globals.css that owns the timing.",
            line: 1,
            column: 54,
            endLine: 1,
            endColumn: 80,
          },
        ],
      },
      {
        code: "export const A = () => <div className=\"[transition-timing-function:linear]\" />;",
        errors: [{ message: /animation timing/, line: 1, column: 40, endColumn: 75 }],
      },
      {
        code: "export const A = () => <div className=\"ease-[cubic-bezier(0.2,0)]\" />;",
        errors: [{ message: /animation timing/, line: 1, column: 40, endColumn: 66 }],
      },
      {
        code: "export const A = () => <div className=\"duration-(--intro-ms)\" />;",
        errors: [{ message: /animation timing/, line: 1, column: 40, endColumn: 61 }],
      },
    ],
  });
});

test("no-arbitrary-timing follows aliases, maps and cva variants to their definition", () => {
  ruleTester.run("no-arbitrary-timing", dividimos.rules["no-arbitrary-timing"], {
    valid: [
      {
        code: `
          import { clsx } from "clsx";
          const speed = cond ? "delay-100" : "delay-200";
          export const A = () => <div className={clsx("flex", speed)} />;
        `,
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          const card = { rest: "duration-200", hover: "duration-500" } as const;
          export const A = ({ mode }: { mode: "rest" | "hover" }) => <div className={cn(card[mode])} />;
        `,
      },
    ],
    invalid: [
      {
        code: `
          import { clsx } from "clsx";
          const shell = "animate-in [animation-delay:90ms]";
          export const A = () => <div className={clsx("flex", shell)} />;
        `,
        errors: [{ message: /animation timing/, line: 3, column: 37 }],
      },
      {
        code: `
          import { cva } from "class-variance-authority";
          const badge = cva("flex", { variants: { tone: { warn: "delay-[600ms]" } } });
          export const A = () => <div className={badge({ tone: "warn" })} />;
        `,
        errors: [{ message: /animation timing/, line: 3, column: 66 }],
      },
    ],
  });
});

test("no-arbitrary-border-width flags only width, never paint brackets", () => {
  ruleTester.run("no-arbitrary-border-width", dividimos.rules["no-arbitrary-border-width"], {
    valid: [
      { code: "export const A = () => <div className=\"border border-2 divide-x-2\" />;" },
      { code: "export const A = () => <div className=\"border-[#ea4335] border-e-[--x]\" />;" },
      { code: "export const A = () => <div className=\"[border-color:red]\" />;" },
      { code: "export const A = () => <svg className=\"border\" strokeWidth={2} />;" },
    ],
    invalid: [
      {
        code: "export const A = () => <div className=\"border-[1.5px]\" />;",
        errors: [
          {
            message:
              "Use the border width scale instead of border-[1.5px]: border, border-0, border-2 and friends, whose tokens live in src/app/globals.css.",
            line: 1,
            column: 40,
            endLine: 1,
            endColumn: 54,
          },
        ],
      },
      {
        code: "export const A = () => <div className=\"border-s-[length:2px] divide-y-[3px]\" />;",
        errors: [
          { message: /border width scale/, line: 1, column: 40, endColumn: 61 },
          { message: /border width scale/, line: 1, column: 62, endColumn: 76 },
        ],
      },
      {
        code: "export const A = () => <div className=\"[border-inline-start-width:thin]\" />;",
        errors: [{ message: /border width scale/, line: 1, column: 40, endColumn: 72 }],
      },
    ],
  });
});

test("style sinks skip forwarded props and non-style strings", () => {
  ruleTester.run("no-arbitrary-timing", dividimos.rules["no-arbitrary-timing"], {
    valid: [
      {
        code: `
          const shell = "[animation-duration:1s]";
          export function A({ className }: { className?: string }) {
            return <section data-config={shell} className={className} />;
          }
        `,
      },
      {
        code: `
          import styles from "./a.module.css";
          export const A = () => <div className={styles.card} />;
        `,
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          function cnLocal(parts: string[]) { return parts.join(" "); }
          export const A = () => <div className={cnLocal(["[animation-duration:1s]"])} />;
        `,
      },
    ],
    invalid: [
      {
        code: `
          import { cn as cx } from "@/shared/ui/cn";
          export const A = () => <div className={cx("grid", "delay-[90ms]")} />;
        `,
        errors: [{ message: /animation timing/, line: 3, column: 62 }],
      },
    ],
  });
});

test("scanner reports interpolated utility pieces as dynamic candidates", () => {
  const [candidate] = scanCandidates("text-\u0001");
  assert.equal(candidate.dynamic, true);
  assert.equal(candidate.utility, "text-\u0001");
});

test("a forwarded prop argument still scans the static arguments", () => {
  ruleTester.run("no-arbitrary-timing", dividimos.rules["no-arbitrary-timing"], {
    valid: [
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export function A({ className }: { className?: string }) {
            return <div className={cn(className, "duration-200")} />;
          }
        `,
      },
    ],
    invalid: [
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export function A({ className }: { className?: string }) {
            return <div className={cn(className, "delay-[90ms]")} />;
          }
        `,
        errors: [{ message: /animation timing/, line: 4, column: 51 }],
      },
    ],
  });
});

test("a const class map with an as-const assertion is followed", () => {
  ruleTester.run("no-arbitrary-timing", dividimos.rules["no-arbitrary-timing"], {
    valid: [
      {
        code: `
          const DOT = { busy: "delay-200", idle: "delay-100" } as const;
          export const A = ({ busy }: { busy: boolean }) => (
            <div className={DOT[busy ? "busy" : "idle"]} />
          );
        `,
      },
    ],
    invalid: [
      {
        code: `
          const DOT = { busy: "delay-[90ms]", idle: "delay-100" } as const;
          export const A = ({ busy }: { busy: boolean }) => (
            <div className={DOT[busy ? "busy" : "idle"]} />
          );
        `,
        errors: [{ message: /animation timing/, line: 2, column: 32 }],
      },
    ],
  });
});

test("clsx objects contribute their keys, never their values", () => {
  ruleTester.run("no-arbitrary-timing", dividimos.rules["no-arbitrary-timing"], {
    valid: [
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = ({ mode }: { mode: string }) => (
            <div className={cn({ sm: mode })} />
          );
        `,
      },
    ],
    invalid: [
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = ({ open }: { open: boolean }) => (
            <div className={cn({ "delay-[90ms]": open })} />
          );
        `,
        errors: [{ message: /animation timing/, line: 4, column: 35 }],
      },
    ],
  });
});

test("template candidates carry exact file offsets", () => {
  const seen = [];
  const probe = {
    meta: { type: "problem", schema: [] },
    create(context) {
      return visitStyleSinks(context, (candidates) => {
        for (const candidate of candidates) seen.push([candidate.raw, candidate.start, candidate.end]);
      });
    },
  };
  const linter = new Linter();
  const code = 'export const A = () => <div className={`flex delay-[90ms]`} />;';
  linter.verify(code, {
    plugins: { probe: { rules: { probe } } },
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        ecmaFeatures: { jsx: true },
      },
    },
    rules: { "probe/probe": "error" },
  });
  const index = code.indexOf("delay-[90ms]");
  assert.deepEqual(seen.find(([raw]) => raw === "delay-[90ms]"), [
    "delay-[90ms]",
    index,
    index + "delay-[90ms]".length,
  ]);
});

test("no-conflicting-utilities flags duplicates and shadowed slots, allows overrides", () => {
  ruleTester.run("no-conflicting-utilities", dividimos.rules["no-conflicting-utilities"], {
    valid: [
      { code: 'export const A = () => <div className="px-2 p-4" />;' },
      { code: 'import clsx from "clsx";\nexport const A = () => <div className={clsx("px-2", "p-4")} />;' },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = () => <div className={cn("p-4", "px-2")} />;
        `,
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = ({ compact }: { compact: boolean }) => (
            <div className={cn("px-2", compact && "p-4")} />
          );
        `,
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export function A({ className }: { className?: string }) {
            return <div className={cn("flex items-center", className)} />;
          }
        `,
      },
      { code: 'export const A = () => <div className="size-12 w-8 text-2xl/9" />;' },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = () => <div className={cn("text-2xl", "leading-9")} />;
        `,
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          const LINK = "min-h-11 px-2 font-bold text-obj-primary-ink";
          export const A = () => (
            <a className={cn(LINK, "flex justify-start text-obj-ink-soft hover:text-obj-ink")} />
          );
        `,
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          const TRIGGERS = {
            field: "flex w-full border bg-card px-3 text-base outline-none",
            chip: "inline-flex rounded-full border px-4 text-sm outline-none",
          } as const;
          export const A = ({ variant, shortcut }: { variant: "field" | "chip"; shortcut: boolean }) => (
            <button
              className={cn(
                TRIGGERS[variant],
                variant === "chip" &&
                  (shortcut ? "border-dashed bg-card hover:border-primary/50" : "border-primary bg-primary"),
              )}
            />
          );
        `,
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = ({ compact }: { compact: boolean }) => (
            <p className={cn("text-pretty leading-5 font-semibold", compact ? "text-sm" : "text-base")} />
          );
        `,
      },
    ],
    invalid: [
      {
        code: 'export const A = () => <div className="w-4 w-6" />;',
        errors: [
          {
            message:
              "Two utilities compete for the same slot: w-4 and w-6 are both present; keep only the one you want.",
          },
        ],
      },
      {
        code: 'export const A = () => <div className="rounded-sm rounded-md" />;',
        errors: [{ message: /same slot: rounded-sm and rounded-md/ }],
      },
      {
        code: 'export const A = () => <div className="font-bold font-bold" />;',
        errors: [{ message: "Duplicate utility font-bold in one class list; keep one." }],
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = () => <div className={cn("px-2", "p-4")} />;
        `,
        errors: [{ message: /same slot: px-2 and p-4/ }],
      },
      {
        code: 'export const A = () => <div className="w-4 w-6" />;',
        errors: [{ message: /same slot: w-4 and w-6/ }],
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = () => <div className={cn("text-primary-text", "text-card-foreground")} />;
        `,
        errors: [{ message: /same slot: text-primary-text and text-card-foreground/ }],
      },
      {
        code: `
          import { cn } from "@/shared/ui/cn";
          export const A = () => <div className={cn("text-2xl", "text-lg")} />;
        `,
        errors: [{ message: /same slot: text-2xl and text-lg/ }],
      },
    ],
  });
});

test("no-arbitrary-layer flags bracket z-index escapes", () => {
  ruleTester.run("no-arbitrary-layer", dividimos.rules["no-arbitrary-layer"], {
    valid: [
      { code: 'export const A = () => <div className="z-50 z-auto isolate" />;' },
      { code: 'export const A = () => <div className="relative z-spotlight" />;' },
      { code: 'const layer = "z-[100]";' },
    ],
    invalid: [
      {
        code: 'export const A = () => <div className="fixed inset-0 z-[100]" />;',
        errors: [{ message: /named stacking layer instead of z-\[100\]/ }],
      },
      {
        code: 'export const A = () => <div className="z-(--layer-x)" />;',
        errors: [{ message: /named stacking layer instead of z-\(--layer-x\)/ }],
      },
      {
        code: 'export const A = () => <div className="[z-index:999]" />;',
        errors: [{ message: /named stacking layer instead of \[z-index:999\]/ }],
      },
    ],
  });
});

test("no-important-utility flags forced utilities and only them", () => {
  ruleTester.run("no-important-utility", dividimos.rules["no-important-utility"], {
    valid: [
      { code: 'export const A = () => <div className="bg-card text-card-foreground shadow-lg" />;' },
      { code: 'const note = "text-2xl!";' },
      {
        code:
          'export const A = ({ hidden }: { hidden: boolean }) => <div className={!hidden ? "bg-card" : "hidden"} />;',
      },
      {
        code: "export const A = ({ value }: { value?: string }) => <div title={value!}>Placeholder!</div>;",
      },
    ],
    invalid: [
      {
        code: 'export const A = () => <div className="!bg-card" />;',
        errors: [
          {
            message:
              "Drop the ! from !bg-card and fix the cascade or ownership instead of forcing it: source order, specificity, or the owning recipe in src/app/globals.css must decide the winner.",
            line: 1,
            column: 40,
            endLine: 1,
            endColumn: 48,
          },
        ],
      },
      {
        code: 'export const A = () => <div className="bg-card!" />;',
        errors: [
          {
            message: /Drop the ! from bg-card! and fix the cascade/,
            line: 1,
            column: 40,
            endLine: 1,
            endColumn: 48,
          },
        ],
      },
      {
        code: 'export const A = () => <div className="hover:border-primary!" />;',
        errors: [{ message: /fix the cascade or ownership/, line: 1, column: 40, endColumn: 61 }],
      },
    ],
  });
});

test("no-manual-overlay flags hand-built fixed covers and raw dialog roles", () => {
  ruleTester.run("no-manual-overlay", dividimos.rules["no-manual-overlay"], {
    valid: [
      {
        code: `
          import { motion } from "framer-motion";
          export const A = () => <motion.div className="absolute inset-0" />;
        `,
      },
      {
        code: 'export const A = () => <header className="fixed top-0 inset-x-0 z-10" />;',
      },
      {
        code: 'export const A = () => <section className="fixed inset-x-0 top-app-viewport" />;',
      },
      {
        code: 'export const A = () => <div role="alert" />;',
      },
    ],
    invalid: [
      {
        code: 'export const A = () => <div className="fixed inset-0 z-spotlight" />;',
        errors: [{ message: /Hand-built overlay/ }],
      },
      {
        code: 'export const A = () => <div className="inset-x-0 inset-y-0 fixed" />;',
        errors: [{ message: /Hand-built overlay/ }],
      },
      {
        code: 'export const A = () => <div className="fixed top-0 right-0 bottom-0 left-0" />;',
        errors: [{ message: /Hand-built overlay/ }],
      },
      {
        code: 'export const A = () => <div role="dialog" aria-label="x" />;',
        errors: [{ message: /role="dialog" re-implements/ }],
      },
      {
        code: 'export const A = () => <dialog open />;',
        errors: [{ message: /native dialog element/ }],
      },
    ],
  });
});

test("no-manual-switch flags hand-built switch roles and foreign Switch imports", () => {
  ruleTester.run("no-manual-switch", dividimos.rules["no-manual-switch"], {
    valid: [
      {
        code: 'export const A = ({ on }: { on: boolean }) => <button type="button" aria-pressed={on} onClick={() => {}} />;',
      },
      {
        code: 'export const A = ({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) => <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />;',
      },
      { code: 'export const A = () => <div role="dialog" aria-label="Folha" />;' },
      { code: 'export const A = () => <div role="radiogroup" aria-label="Modo" />;' },
      {
        code: 'import { Switch as SwitchPrimitive } from "@base-ui/react/switch";\nexport const A = () => <SwitchPrimitive.Root />;',
        filename: "src/shared/ui/switch.tsx",
      },
      {
        code: 'export const A = () => <div role="switch" aria-checked="true" />;',
        filename: "src/shared/ui/switch.tsx",
      },
    ],
    invalid: [
      {
        code: 'export const A = () => <button type="button" role="switch" aria-checked="true" />;',
        errors: [{ message: /role="switch" re-implements/ }],
      },
      {
        code: 'export const A = () => <div role={"switch"} aria-checked="true" />;',
        errors: [{ message: /role="switch" re-implements/ }],
      },
      {
        code: 'import { Switch as SwitchPrimitive } from "@base-ui/react/switch";\nexport const A = () => <SwitchPrimitive.Root />;',
        errors: [{ message: /owned by src\/shared\/ui\/switch\.tsx/ }],
      },
      {
        code: 'import { Thumb } from "@base-ui/react/switch/thumb";\nexport const A = () => <Thumb />;',
        errors: [{ message: /owned by src\/shared\/ui\/switch\.tsx/ }],
      },
    ],
  });
});

test("no-manual-tabs flags tab roles and foreign Tabs imports", () => {
  ruleTester.run("no-manual-tabs", dividimos.rules["no-manual-tabs"], {
    valid: [
      { code: 'export const A = () => <nav><a href="/conversas">Conversas</a></nav>;' },
      { code: 'export const A = () => <button type="button" tabIndex={-1}>Fechar</button>;' },
      { code: 'export const A = () => <div role="radiogroup" aria-label="Modo" />;' },
      { code: 'import { Checkbox } from "@base-ui/react/checkbox";\nexport const A = () => <Checkbox />;' },
    ],
    invalid: [
      {
        code: 'export const A = () => <div role="tablist" aria-label="Filtro"><button type="button" role="tab">Todas</button></div>;',
        errors: [{ message: /tab semantics/ }, { message: /tab semantics/ }],
      },
      {
        code: 'import { Tabs } from "@base-ui/react/tabs";\nexport const A = () => <Tabs />;',
        errors: [{ message: /no owner wrapper yet/ }],
      },
      {
        code: 'import { TabPanel } from "@base-ui/react/tabs/panel";\nexport const A = () => <TabPanel />;',
        errors: [{ message: /no owner wrapper yet/ }],
      },
    ],
  });
});

test("no-raw-color flags paint attributes, style properties and class payloads", () => {
  ruleTester.run("no-raw-color", dividimos.rules["no-raw-color"], {
    valid: [
      { code: 'export const A = () => <svg><rect fill="currentColor" stroke="none" /></svg>;' },
      { code: 'export const A = () => <svg><rect fill="url(#gradient)" stroke="url(#hatch)" /></svg>;' },
      {
        code: 'export const A = () => <svg><mask id="m"><rect fill="white" /><circle fill="black" r="2" /></mask></svg>;',
      },
      {
        code: 'import { PAINT } from "./palette";\nexport const A = () => <svg><rect fill={PAINT} /></svg>;',
      },
      {
        code: 'export const A = () => <div style={{ backgroundColor: "var(--surface)", borderColor: "var(--line)" }} />;',
      },
      {
        code: 'export const A = () => <div className="whitespace-nowrap bg-paper text-[13.5px]" />;',
      },
      { code: 'export const A = () => <svg><path d="M0 0h4v4H0z" width="4" height="4" /></svg>;' },
    ],
    invalid: [
      {
        code: 'export const A = () => <svg><rect fill="#EA4335" /></svg>;',
        errors: [{ message: /Raw color #EA4335 in the fill attribute/ }],
      },
      {
        code: 'export const A = () => <svg><rect stroke="rgba(0,0,0,.5)" /></svg>;',
        errors: [{ message: /Raw color rgba\(0,0,0,\.5\) in the stroke attribute/ }],
      },
      {
        code: 'export const A = () => <div className="bg-[#fff]" />;',
        errors: [{ message: /Raw color #fff in bg-\[#fff\]/ }],
      },
      {
        code: 'export const A = () => <svg><linearGradient id="g"><stop stopColor="#fff" /></linearGradient></svg>;',
        errors: [{ message: /Raw color #fff in the stopColor attribute/ }],
      },
      {
        code: 'export const A = () => <svg><rect fill="white" /></svg>;',
        errors: [{ message: /Raw color white in the fill attribute/ }],
      },
      {
        code: 'export const A = () => <div style={{ background: "linear-gradient(to right, #fff, transparent)" }} />;',
        errors: [{ message: /Raw color #fff in the background style property/ }],
      },
      {
        code: 'export const A = () => <svg><rect fill="var(--x, #fff)" /></svg>;',
        errors: [{ message: /Raw color #fff in the fill attribute/ }],
      },
      {
        code: 'const INK = "#082b15";\nexport const A = () => <svg><rect fill={INK} /></svg>;',
        errors: [{ message: /Raw color #082b15 in the fill attribute/ }],
      },
      {
        code: 'export const A = ({ ink }: { ink: boolean }) => <svg><rect fill={ink ? "#000" : "none"} /></svg>;',
        errors: [{ message: /Raw color #000 in the fill attribute/ }],
      },
    ],
  });
});

test("no-default-palette flags stock palette utilities and passes named tokens", () => {
  ruleTester.run("no-default-palette", dividimos.rules["no-default-palette"], {
    valid: [
      { code: 'export const GREETING = "bg-white means nothing here";' },
      { code: 'export const A = () => <div className="whitespace-nowrap grayscale" />;' },
      { code: 'export const A = () => <div className="bg-paper text-primary-foreground" />;' },
      { code: 'export const A = () => <div className="bg-transparent text-current border-inherit" />;' },
      { code: 'export const A = () => <div className="ring-offset-2 decoration-4 shadow-lg text-[13.5px]" />;' },
      { code: 'export const A = () => <div className="bg-google-surface text-contact-warning" />;' },
    ],
    invalid: [
      {
        code: 'export const A = () => <div className="text-amber-600" />;',
        errors: [{ message: /Stock palette color text-amber-600/ }],
      },
      { code: 'export const A = () => <div className="bg-white" />;', errors: [{ message: /bg-white/ }] },
      {
        code: 'export const CHIP_CLASS = "rounded-full bg-black/40";',
        errors: [{ message: /bg-black\/40/, line: 1, column: 41 }],
      },
      {
        code: 'export const TRIGGER_CLASSES = { field: "bg-card", chip: "bg-white" } as const;\nexport const A = () => <div className={TRIGGER_CLASSES.chip} />;',
        errors: [{ message: /bg-white/ }],
      },
      {
        code: 'export const A = () => <div className="bg-black/40" />;',
        errors: [{ message: /Stock palette color bg-black\/40/ }],
      },
      {
        code: 'export const A = () => <div className="dark:text-amber-400" />;',
        errors: [{ message: /Stock palette color dark:text-amber-400/ }],
      },
      {
        code: 'export const A = () => <div className="from-blue-900/50" />;',
        errors: [{ message: /Stock palette color from-blue-900\/50/ }],
      },
    ],
  });
});

test("no-arbitrary-type flags bracket sizes, leading, tracking and families", () => {
  ruleTester.run("no-arbitrary-type", dividimos.rules["no-arbitrary-type"], {
    valid: [
      { code: 'export const A = () => <p className="text-base/5 text-sm fine-only:text-sm text-body-compact" />;' },
      { code: 'export const A = () => <p className="text-[color:var(--x)] font-[550] leading-6 tracking-tight" />;' },
      { code: 'export const A = () => <p className="font-google-sign-in text-landmark-heading" />;' },
    ],
    invalid: [
      { code: 'export const A = () => <p className="text-[15px]/6" />;', errors: [{ message: /text-\[15px\]\/6/ }] },
      { code: 'export const A = () => <p className="md:text-[clamp(27px,6vw,40px)]" />;', errors: [{ message: /clamp/ }] },
      { code: 'export const A = () => <p className="text-(length:--size)" />;', errors: [{ message: /text-\(length:--size\)/ }] },
      { code: 'export const A = () => <p className="leading-[1.55]" />;', errors: [{ message: /leading-\[1\.55\]/ }] },
      { code: 'export const A = () => <p className="tracking-[-0.02em]" />;', errors: [{ message: /tracking/ }] },
      { code: 'export const A = () => <p className="font-[family-name:system-ui]" />;', errors: [{ message: /family-name/ }] },
      { code: 'export const A = () => <p className="[letter-spacing:0.1em]" />;', errors: [{ message: /letter-spacing/ }] },
    ],
  });
});

test("no-arbitrary-radius flags bracket radii on every side", () => {
  ruleTester.run("no-arbitrary-radius", dividimos.rules["no-arbitrary-radius"], {
    valid: [
      { code: 'export const A = () => <div className="rounded-full rounded-lg rounded-panel rounded-br-tight" />;' },
      { code: 'export const A = () => <rect rx="4" className="rounded-control" />;' },
    ],
    invalid: [
      { code: 'export const A = () => <div className="rounded-[0.75rem]" />;', errors: [{ message: /rounded-\[0\.75rem\]/ }] },
      { code: 'export const A = () => <div className="rounded-tl-[0.25rem]" />;', errors: [{ message: /rounded-tl/ }] },
      { code: 'export const A = () => <div className="rounded-(--r)" />;', errors: [{ message: /rounded-\(--r\)/ }] },
      { code: 'export const A = () => <div className="[border-top-left-radius:3px]" />;', errors: [{ message: /border-top-left-radius/ }] },
    ],
  });
});

test("no-fill-tone-text flags fill colors used as text", () => {
  ruleTester.run("no-fill-tone-text", dividimos.rules["no-fill-tone-text"], {
    valid: [
      { code: 'export const A = () => <div className="text-primary-text text-primary-foreground bg-primary border-success" />;' },
      { code: 'export const A = () => <div className="text-success-text text-warning-foreground text-destructive" />;' },
    ],
    invalid: [
      { code: 'export const A = () => <div className="size-4 text-primary" />;', errors: [{ message: /text-primary is a fill color/ }] },
      { code: 'export const A = () => <div className="text-success/80" />;', errors: [{ message: /text-success\/80 is a fill color/ }] },
      { code: 'export const A = () => <div className="hover:text-warning" />;', errors: [{ message: /hover:text-warning is a fill color/ }] },
    ],
  });
});

test("no-arbitrary-shadow flags bracket shadows and shadow filters", () => {
  ruleTester.run("no-arbitrary-shadow", dividimos.rules["no-arbitrary-shadow"], {
    valid: [
      { code: 'export const A = () => <div className="shadow-sm shadow-none shadow-sign-in drop-shadow-lg" />;' },
    ],
    invalid: [
      { code: 'export const A = () => <div className="shadow-[0_2px_0_var(--cta-edge)]" />;', errors: [{ message: /shadow-\[0_2px/ }] },
      { code: 'export const A = () => <div className="active:drop-shadow-[0_1px_0_red]" />;', errors: [{ message: /drop-shadow/ }] },
      { code: 'export const A = () => <div className="[box-shadow:0_0_0_1px_var(--x)]" />;', errors: [{ message: /box-shadow/ }] },
    ],
  });
});

test("no-static-inline-style flags constant members and keeps measured ones", () => {
  ruleTester.run("no-static-inline-style", dividimos.rules["no-static-inline-style"], {
    valid: [
      { code: "export const A = ({ x }: { x: number }) => <div style={{ left: x }} />;" },
      { code: "export const A = ({ n }: { n: number }) => <div style={{ width: `${n}%` }} />;" },
      { code: "export const A = ({ on, n }: { on: boolean; n: number }) => <div style={{ opacity: on ? n : 0 }} />;" },
      { code: 'import { motion } from "framer-motion";\nexport const A = () => <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} />;' },
      { code: 'import { POSE } from "./pose";\nexport const A = () => <div style={POSE} />;' },
      { code: 'export const A = () => <Toaster toastOptions={{ style: { background: "var(--card)" } }} />;' },
    ],
    invalid: [
      {
        code: 'export const A = () => <div style={{ visibility: "hidden" }} />;',
        errors: [{ message: /static visibility: "hidden"/, line: 1, column: 38 }],
      },
      {
        code: 'export const A = ({ x }: { x: number }) => <div style={{ x, touchAction: "pan-y" }} />;',
        errors: [{ message: /static touchAction: "pan-y"/ }],
      },
      {
        code: "export const A = ({ on }: { on: boolean }) => <g style={{ opacity: on ? 1 : 0 }} />;",
        errors: [{ message: /static opacity: on \? 1 : 0/ }],
      },
      {
        code: 'const LAYER = { transform: "scale(0)" };\nexport const A = () => <div style={LAYER} />;',
        errors: [{ message: /static transform: "scale\(0\)"/, line: 1 }],
      },
      {
        code: 'const BASE = { whiteSpace: "nowrap" };\nexport const A = ({ w }: { w: number }) => <div style={{ ...BASE, width: w }} />;',
        errors: [{ message: /static whiteSpace: "nowrap"/ }],
      },
      {
        code: "export const A = () => <text style={{ marginTop: -12 }} />;",
        errors: [{ message: /static marginTop: -12/ }],
      },
    ],
  });
});

test("no-static-cssom-style flags literal style writes and keeps computed ones", () => {
  ruleTester.run("no-static-cssom-style", dividimos.rules["no-static-cssom-style"], {
    valid: [
      { code: "export function f(node: HTMLElement, t: number) { node.style.opacity = t.toFixed(3); }" },
      { code: "export function f(node: HTMLElement, h: number) { node.style.height = `${h}px`; }" },
      { code: 'const KEY = "--h";\nexport function f(node: HTMLElement, h: number) { node.style.setProperty(KEY, `${h}px`); }' },
      { code: 'export function f(node: HTMLElement) { node.style.removeProperty("--x"); }' },
      { code: 'export function f(node: HTMLElement) { node.dataset.visible = "true"; }' },
    ],
    invalid: [
      {
        code: 'export function f(node: HTMLElement) { node.style.visibility = "hidden"; }',
        errors: [{ message: /Static value written to node\.style\.visibility/ }],
      },
      {
        code: 'export function f(node: HTMLElement) { node.style["height"] = "auto"; }',
        errors: [{ message: /Static value written to node\.style\["height"\]/ }],
      },
      {
        code: 'export function f(node: HTMLElement) { node.style.cssText = "color: red"; }',
        errors: [{ message: /node\.style\.cssText/ }],
      },
      {
        code: 'export function f(node: HTMLElement) { node.style.setProperty("visibility", "visible"); }',
        errors: [{ message: /node\.style\.setProperty with static arguments/ }],
      },
    ],
  });
});

test("import-direction lets a context import only from the contexts before it", () => {
  const at = (path) => `/repo/src/${path}`;
  ruleTester.run("import-direction", dividimos.rules["import-direction"], {
    valid: [
      { code: 'import { a } from "@/groups/domain/group";', filename: at("expenses/application/x.ts") },
      { code: 'import { a } from "../domain/y";', filename: at("expenses/application/x.ts") },
      { code: 'import { a } from "@/store/app-store";', filename: at("groups/ui/x.tsx") },
      { code: 'import { a } from "@/rooms/application/rooms-slice";', filename: at("store/app-store.ts") },
      { code: 'import { a } from "@/marketing/ui/hero";', filename: at("app/page.tsx") },
      { code: 'import { z } from "zod/mini";', filename: at("shared/kernel/wire.ts") },
    ],
    invalid: [
      {
        code: 'import { a } from "@/expenses/domain/y";',
        filename: at("groups/application/x.ts"),
        errors: [{ message: /groups may not import expenses/ }],
      },
      {
        code: 'import { a } from "../../rooms/domain/y";',
        filename: at("ledger/domain/x.ts"),
        errors: [{ message: /ledger may not import rooms/ }],
      },
      {
        code: 'const y = () => import("@/shell/ui/y");',
        filename: at("account/ui/x.tsx"),
        errors: [{ message: /account may not import shell/ }],
      },
      {
        code: 'import { a } from "@/people/domain/person";',
        filename: at("shared/ui/x.tsx"),
        errors: [{ message: /shared\/ui may not import people/ }],
      },
      {
        code: 'import { a } from "@/store/app-store";',
        filename: at("groups/application/groups-slice.ts"),
        errors: [{ message: /groups may not import store/ }],
      },
      {
        code: 'import { a } from "../src/groups/application/read-group";',
        filename: at("store/app-store.ts"),
        errors: [{ message: /store builds the store from slices/ }],
      },
    ],
  });
});
test("layer-direction keeps rules free of the network, the store and the screens", () => {
  const at = (path) => `/repo/src/${path}`;
  ruleTester.run("layer-direction", dividimos.rules["layer-direction"], {
    valid: [
      { code: 'import { a } from "@/ledger/domain/fold";', filename: at("groups/domain/x.ts") },
      { code: 'import type { Database } from "@/shared/backend/database";', filename: at("groups/domain/x.ts") },
      { code: 'import { a } from "@/store/app-store";', filename: at("groups/application/x.ts") },
      { code: 'import { a } from "../application/y";', filename: at("groups/ui/x.tsx") },
      { code: 'import { a } from "@/groups/server/y";', filename: at("app/api/x/route.ts") },
    ],
    invalid: [
      {
        code: 'import { a } from "../infrastructure/y";',
        filename: at("groups/domain/x.ts"),
        errors: [{ message: /A domain file may not import from infrastructure/ }],
      },
      {
        code: 'import { a } from "@/store/app-store";',
        filename: at("groups/domain/x.ts"),
        errors: [{ message: /A domain file may not import from store/ }],
      },
      {
        code: 'import { a } from "@/groups/application/y";',
        filename: at("groups/infrastructure/x.ts"),
        errors: [{ message: /An? infrastructure file may not import from application/ }],
      },
      {
        code: 'import type { A } from "@/expenses/server/y";',
        filename: at("expenses/ui/x.tsx"),
        errors: [{ message: /A ui file may not import from server/ }],
      },
      {
        code: 'import { a } from "../ui/y";',
        filename: at("groups/application/x.ts"),
        errors: [{ message: /An? application file may not import from ui/ }],
      },
    ],
  });
});

test("a conditional argument yields the base alone and the base plus the branch", () => {
  const groups = [];
  const probe = {
    meta: { type: "problem", schema: [] },
    create(context) {
      return visitStyleSinks(context, (candidates) => {
        groups.push(candidates.map((candidate) => candidate.raw));
      });
    },
  };
  const linter = new Linter();
  linter.verify(
    `
      import { cn } from "@/shared/ui/cn";
      export const A = ({ compact }: { compact: boolean }) => (
        <div className={cn("duration-200", compact && "delay-100")} />
      );
    `,
    {
      plugins: { probe: { rules: { probe } } },
      languageOptions: {
        parser: tsParser,
        parserOptions: {
          ecmaVersion: "latest",
          sourceType: "module",
          ecmaFeatures: { jsx: true },
        },
      },
      rules: { "probe/probe": "error" },
    },
  );
  assert.deepEqual(groups.sort(), [
    ["duration-200"],
    ["duration-200", "delay-100"],
  ]);
});

test("no-inline-platform-mock keeps toasts, haptics, links and the router in the shared mocks", () => {
  ruleTester.run("no-inline-platform-mock", dividimos.rules["no-inline-platform-mock"], {
    valid: [
      { code: 'vi.mock("react-hot-toast");' },
      { code: 'vi.mock("@/shared/device/haptics");' },
      { code: 'vi.mock("@/shared/device/haptics", { spy: true });' },
      { code: 'vi.mock("@capacitor/haptics", () => ({ Haptics: { impact: vi.fn() } }));' },
      { code: 'vi.mock("next/navigation", () => import("@/test/history-navigation"));' },
      { code: 'vi.mock("next/navigation", () => ({ usePathname: () => place.pathname }));' },
      { code: 'vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));' },
      { code: 'vi.mock("@/expenses/application/save-expense", () => ({ createExpense: vi.fn() }));' },
      { code: 'import toast from "react-hot-toast"; expect(toast.error).toHaveBeenCalled();' },
    ],
    invalid: [
      {
        code: 'vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }));',
        errors: [{ message: /Use the shared mock/ }],
      },
      {
        code: 'vi.mock("@/shared/device/haptics", async () => ({ haptics: { tap: vi.fn() } }));',
        errors: [{ message: /Use the shared mock/ }],
      },
      {
        code: 'vi.doMock("react-hot-toast", function () { return { default: vi.fn() }; });',
        errors: [{ message: /Use the shared mock/ }],
      },
      { code: 'vi.mock("server-only", () => ({}));', errors: [{ message: /Use the shared mock/ }] },
      { code: 'vi.mock("server-only");', errors: [{ message: /Use the shared mock/ }] },
      {
        code: 'vi.mock(import("react-hot-toast"), () => ({ default: vi.fn() }));',
        errors: [{ message: /Use the shared mock/ }],
      },
      { code: 'vi.mock("./haptics", () => ({ haptics: { tap } }));', errors: [{ message: /Use the shared mock/ }] },
      {
        code: "const nav = vi.hoisted(() => ({ useRouter: () => router })); vi.mock('next/navigation', () => nav);",
        errors: [{ message: /Use the shared mock/ }],
      },
      {
        code: 'vi.mock("next/link", () => ({ default: ({ children }) => <a>{children}</a> }));',
        errors: [{ message: /Use the shared mock/ }],
      },
      {
        code: 'vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/app" }));',
        errors: [{ message: /Use the shared mock/ }],
      },
      {
        code: 'vi.mock("next/navigation", async (original) => { const real = await original(); return { ...real, useRouter: () => router }; });',
        errors: [{ message: /Use the shared mock/ }],
      },
    ],
  });
});

test("no-sample-literal flags whole samples and allows builders and single values", () => {
  const signedIn =
    '{ id: "u1", handle: "ana", name: "Ana", avatarUrl: null, isBot: false, email: "a@b.c", onboarded: true, notificationPreferences: {} }';
  const group =
    '{ group, dmState: "normal", dmCounterparty: null, members: [], balances: [], guests: [], settlements: [], recentExpenses: [], expenseCount: 0, lastEventId: 0, unreadCount: 0, lastMessage: null, lastActivityAt: null, pairwiseEdges: [], archivedAt: null }';
  const version =
    '{ expenseId: "e1", versionNo: 2, authorId: "u1", createdAt: at, occurredOn: day, title: "Jantar", merchantName: null, expenseType: "itemized", totalCents: 9_000, serviceFeeBasisPoints: 0, fixedFeeCents: 0, discountCents: 0, payload, changeSummary }';
  const message = /Build sample data with signedInUser or snapshot/;
  ruleTester.run("no-sample-literal", dividimos.rules["no-sample-literal"], {
    valid: [
      { code: 'const ana = signedInUser({ id: "u1", name: "Ana", onboarded: false });' },
      { code: 'const ana = { id: "u1", handle: "ana", name: "Ana", avatarUrl: null, isBot: false };' },
      { code: 'const viewer = { ...ana, email: "a@b.c", onboarded: true, notificationPreferences: {} };' },
      { code: 'const trip = snapshot("g1", { members, balances, pairwiseEdges: [], archivedAt: null });' },
      { code: 'const edited = makeExpenseVersion({ versionNo: 2, authorId: "u1", changeSummary });' },
      { code: `const nested = { email: "a@b.c", onboarded: true, notificationPreferences: {}, person: ${'{ id: "u1", handle: "ana", name: "Ana", avatarUrl: null, isBot: false }'} };` },
    ],
    invalid: [
      { code: `const ana = ${signedIn};`, errors: [{ message }] },
      { code: `useAppStore.setState({ me: ${signedIn} });`, errors: [{ message }] },
      { code: `const trip = ${group};`, errors: [{ message }] },
      { code: `const edited = ${version};`, errors: [{ message }] },
    ],
  });
});

test("no-middle-dot flags dots in copy and leaves comments alone", () => {
  ruleTester.run("no-middle-dot", dividimos.rules["no-middle-dot"], {
    valid: [
      { code: "// 6 pessoas \u00b7 4 contas\nexport const A = () => <p>6 pessoas, 4 contas</p>;" },
    ],
    invalid: [
      { code: "export const A = () => <p>6 pessoas \u00b7 4 contas</p>;", errors: [{ message: /middle dot/ }] },
      { code: 'export const label = "6 pessoas \u00b7 4 contas";', errors: [{ message: /middle dot/ }] },
      { code: "export const label = (n: number) => `${n} pessoas \u00b7 4 contas`;", errors: [{ message: /middle dot/ }] },
      { code: 'export const label = "6 pessoas \\u00b7 4 contas";', errors: [{ message: /middle dot/ }] },
    ],
  });
});
