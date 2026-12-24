// Policy tests for the style candidate scanner on its own, without any rule.
// A probe rule records the candidate groups each style sink yields; expected
// groups are written as literals. Run with:
//
//   node --test eslint-rules/style-candidates.test.mjs

import { strict as assert } from "node:assert";
import { Linter } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { test } from "node:test";
import { scanCandidates, visitStyleSinks } from "./style-candidates.mjs";

function sinkGroups(code) {
  const groups = [];
  const probe = {
    meta: { type: "problem", schema: [] },
    create(context) {
      return visitStyleSinks(context, (candidates) => {
        groups.push(candidates.map((candidate) => candidate.raw));
      });
    },
  };
  const messages = new Linter().verify(code, {
    plugins: { probe: { rules: { probe } } },
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } },
    },
    rules: { "probe/probe": "error" },
  });
  assert.deepEqual(messages, []);
  return groups;
}

function flat(groups) {
  return new Set(groups.flat());
}

test("scanCandidates splits tokens, variants, alpha and important markers", () => {
  const [first, second, third] = scanCandidates(
    "dark:hover:bg-primary/10 rounded-t-[0.75rem]! !border-2",
  );
  assert.deepEqual(first, {
    raw: "dark:hover:bg-primary/10",
    variants: ["dark", "hover"],
    utility: "bg-primary",
    alpha: "10",
    important: false,
    dynamic: false,
    start: 0,
    end: 24,
  });
  assert.equal(second.utility, "rounded-t-[0.75rem]");
  assert.equal(second.important, true);
  assert.equal(third.important, true);
  assert.equal(third.utility, "border-2");
});

test("scanCandidates keeps brackets, parens and quotes balanced", () => {
  const candidates = scanCandidates(
    "bg-[linear-gradient(90deg,var(--muted),var(--card))] data-[state=open]:flex min-[481px]:text-[13.5px]/6",
  );
  assert.equal(candidates.length, 3);
  assert.equal(candidates[1].variants[0], "data-[state=open]");
  const [size] = scanCandidates("min-[481px]:text-[13.5px]/6");
  assert.equal(size.variants[0], "min-[481px]");
  assert.equal(size.utility, "text-[13.5px]");
  assert.equal(size.alpha, "6");
});

test("sinks ignore forwarded props, CSS modules and non-style attributes", () => {
  const groups = sinkGroups(`
    import styles from "./a.module.css";
    const shell = "grid gap-2";
    export function A({ className }: { className?: string }) {
      return (
        <section data-config={shell} className={className}>
          <div className={styles.card} />
        </section>
      );
    }
  `);
  assert.deepEqual(groups, []);
});

test("an aliased cn scans its static arguments next to a forwarded prop", () => {
  const groups = sinkGroups(`
    import { cn as cx } from "@/shared/ui/cn";
    export function A({ className }: { className?: string }) {
      return <div className={cx(className, "grid", "gap-2")} />;
    }
  `);
  assert.deepEqual(groups, [["grid", "gap-2"]]);
});

test("a const conditional yields one group per branch", () => {
  const groups = sinkGroups(`
    import { clsx } from "clsx";
    const speed = cond ? "delay-100" : "delay-200";
    export const A = () => <div className={clsx("flex", speed)} />;
  `);
  assert.deepEqual(groups.map((group) => group.join(" ")).sort(), [
    "flex delay-100",
    "flex delay-200",
  ]);
});

test("as-const class maps and cva variants are read at their definition", () => {
  const mapped = sinkGroups(`
    const DOT = { busy: "bg-primary", idle: "bg-muted" } as const;
    export const A = ({ busy }: { busy: boolean }) => (
      <div className={DOT[busy ? "busy" : "idle"]} />
    );
  `);
  assert.deepEqual(flat(mapped), new Set(["bg-primary", "bg-muted"]));

  const variants = sinkGroups(`
    import { cva } from "class-variance-authority";
    const badge = cva("flex", { variants: { tone: { warn: "text-destructive" } } });
    export const A = () => <div className={badge({ tone: "warn" })} />;
  `);
  assert.deepEqual(flat(variants), new Set(["flex", "text-destructive"]));
});

test("clsx objects contribute their keys, never their values", () => {
  const groups = sinkGroups(`
    import { cn } from "@/shared/ui/cn";
    export const A = ({ open, mode }: { open: boolean; mode: string }) => (
      <div className={cn({ "opacity-100": open, sm: mode })} />
    );
  `);
  const classes = flat(groups);
  assert.ok(classes.has("opacity-100"));
  assert.ok(classes.has("sm"));
  assert.ok(!classes.has("mode"));
  assert.ok(!classes.has("open"));
});
