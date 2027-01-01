import { strict as assert } from "node:assert";
import { Linter, RuleTester } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { visitStyleSinks } from "./style-candidates.mjs";

const languageOptions = {
  parser: tsParser,
  parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } },
};

export const ruleTester = new RuleTester({ languageOptions });

// The candidate groups each style sink yields, recorded by a probe rule.
export function sinkGroups(code) {
  const groups = [];
  const probe = {
    meta: { type: "problem", schema: [] },
    create: (context) => visitStyleSinks(context, (candidates) => groups.push(candidates)),
  };
  const messages = new Linter().verify(code, {
    plugins: { probe: { rules: { probe } } },
    languageOptions,
    rules: { "probe/probe": "error" },
  });
  assert.deepEqual(messages, []);
  return groups;
}

export function rawSinkGroups(code) {
  return sinkGroups(code).map((candidates) => candidates.map((candidate) => candidate.raw));
}
