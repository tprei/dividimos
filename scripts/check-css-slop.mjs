#!/usr/bin/env node
// Repository style pass. Stylesheet diagnostics parse real CSS through
// PostCSS; cross-file class-recipe checks parse product TS through the
// TypeScript compiler and share the candidate tokenizer with the ESLint rules
// in eslint-rules/. npm run lint runs this before ESLint on purpose: these are
// whole-repository diagnostics that per-file ESLint caching can never see.

import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import ts from "typescript";
import { DEFAULT_PALETTE_UTILITY } from "../eslint-rules/dividimos.mjs";
import { CLASS_ATTRIBUTE_NAMES, scanCandidates } from "../eslint-rules/style-candidates.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const IDENT_START = /[A-Za-z_\u0080-\uFFFF-]/;
const IDENT_PART = /[A-Za-z0-9_\u0080-\uFFFF-]/;

// Splits a declaration value into balanced tokens: function names, parens,
// quoted strings, url() arguments kept whole, identifiers, and the remaining
// atoms (numbers with units, hex colors, operators).
export function tokenizeCssValue(value) {
  const tokens = [];
  let i = 0;
  while (i < value.length) {
    const ch = value[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const start = i;
      i += 1;
      while (i < value.length && value[i] !== ch) {
        if (value[i] === "\\") i += 1;
        i += 1;
      }
      i += 1;
      tokens.push({ kind: "string", text: value.slice(start, i) });
      continue;
    }
    const isNegativeNumber = ch === "-" && /[\d.]/.test(value[i + 1] ?? "");
    if (!isNegativeNumber && IDENT_START.test(ch)) {
      const start = i;
      while (i < value.length && IDENT_PART.test(value[i])) i += 1;
      const name = value.slice(start, i);
      if (value[i] === "(") {
        if (name === "url") {
          i += 1;
          const argStart = i;
          let quote = null;
          while (i < value.length) {
            const c = value[i];
            if (quote) {
              if (c === "\\") i += 1;
              else if (c === quote) quote = null;
            } else if (c === '"' || c === "'") quote = c;
            else if (c === ")") break;
            i += 1;
          }
          i += 1;
          tokens.push({ kind: "url", text: value.slice(argStart, i - 1).trim() });
        } else {
          tokens.push({ kind: "function", text: name });
        }
        continue;
      }
      tokens.push({ kind: "word", text: name });
      continue;
    }
    if (ch === "(" || ch === ")" || ch === ",") {
      tokens.push({ kind: ch === "(" ? "open" : ch === ")" ? "close" : "comma", text: ch });
      i += 1;
      continue;
    }
    const start = i;
    while (i < value.length && !/[\s(),"']/.test(value[i])) i += 1;
    tokens.push({ kind: "atom", text: value.slice(start, i) });
  }
  return tokens;
}

const REDUCED_MOTION_SELECTOR = ["*", "::before", "::after"];
const ALLOWED_RESET_DECLARATIONS = new Set([
  "animation-duration:0.01ms",
  "animation-iteration-count:1",
  "transition-duration:0.01ms",
  "scroll-behavior:auto",
]);

// Motion curves and shadow geometry may only appear where they define a
// reusable token; the shared stylesheet references them through var().
const GLOBALS_STYLESHEET = "src/app/globals.css";
const TRANSITION_OR_ANIMATION_PROPERTY = /^(?:transition|animation)(?:-|$)/;

function inlineEffectDiagnostics(root, file) {
  if (file !== GLOBALS_STYLESHEET) return [];
  const diagnostics = [];
  root.walkDecls((decl) => {
    const prop = decl.prop.toLowerCase();
    if (prop.startsWith("--")) return;
    if (TRANSITION_OR_ANIMATION_PROPERTY.test(prop) && decl.value.includes("cubic-bezier(")) {
      diagnostics.push({
        ruleId: "no-inline-effect",
        file,
        line: decl.source.start.line,
        column: decl.source.start.column,
        message:
          "A literal cubic-bezier() curve in a transition or animation declaration bypasses the shared easing tokens. Define a --ease-* custom property in :root and reference it with var().",
      });
    }
    if (prop === "box-shadow" && /\d/.test(decl.value)) {
      diagnostics.push({
        ruleId: "no-inline-effect",
        file,
        line: decl.source.start.line,
        column: decl.source.start.column,
        message:
          "Literal geometry in a box-shadow declaration bypasses the shared shadow tokens. Define a --shadow-* custom property in :root and reference it with var().",
      });
    }
  });
  return diagnostics;
}

// Raw paint literals may only be defined in the palette owners: :root/.dark/
// @theme inline custom properties in the shared stylesheet and
// custom-property-only palette blocks in CSS modules. Every other value —
// paint, shorthand, gradients, shadows, var() fallbacks — must reference an
// owned variable.
const RAW_COLOR_FUNCTIONS = new Set([
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "hwb",
  "lab",
  "lch",
  "oklab",
  "oklch",
  "color",
]);
const HEX_COLOR_ATOM = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RAW_COLOR_KEYWORD = /^(?:white|black)$/i;
const MODULE_PALETTE_NAME = /^--[a-z0-9]+(?:-[a-z0-9]+)*$/;
const GLOBALS_PALETTE_SELECTORS = new Set([":root", ".dark"]);

// A color function counts as raw paint only when its arguments carry no
// var() reference; `rgb(var(--ink))` points at owned paint.
function isLiteralColorFunction(tokens, start) {
  let depth = 0;
  for (let i = start + 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.kind === "function" && token.text.toLowerCase() === "var") return false;
    if (token.kind === "open") depth += 1;
    if (token.kind === "close") {
      depth -= 1;
      if (depth === 0) return true;
    }
  }
  return true;
}

function rawColorTokenTexts(value) {
  const tokens = tokenizeCssValue(value);
  const raw = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.kind === "function" && RAW_COLOR_FUNCTIONS.has(token.text.toLowerCase())) {
      if (isLiteralColorFunction(tokens, i)) raw.add(`${token.text.toLowerCase()}()`);
      continue;
    }
    if (token.kind === "atom" && HEX_COLOR_ATOM.test(token.text)) {
      raw.add(token.text);
      continue;
    }
    if (token.kind === "word" && RAW_COLOR_KEYWORD.test(token.text)) raw.add(token.text.toLowerCase());
  }
  return [...raw];
}

function isGlobalsPaletteOwner(decl) {
  let ancestor = decl.parent;
  while (ancestor) {
    if (ancestor.type === "rule") {
      return ancestor.selector
        .split(",")
        .every((selector) => GLOBALS_PALETTE_SELECTORS.has(selector.trim()));
    }
    if (
      ancestor.type === "atrule" &&
      ancestor.name.toLowerCase() === "theme" &&
      ancestor.params.trim() === "inline"
    ) {
      return true;
    }
    ancestor = ancestor.parent;
  }
  return false;
}

function isModulePaletteOwner(decl) {
  const rule = decl.parent;
  if (!rule || rule.type !== "rule") return false;
  for (const node of rule.nodes ?? []) {
    if (node.type === "comment") continue;
    if (node.type !== "decl" || !node.prop.startsWith("--")) return false;
  }
  return MODULE_PALETTE_NAME.test(decl.prop);
}

function rawColorDiagnostics(root, file) {
  const diagnostics = [];
  const inModule = file.endsWith(".module.css");
  root.walkDecls((decl) => {
    const rawColors = rawColorTokenTexts(decl.value);
    if (rawColors.length === 0) return;
    if (decl.prop.startsWith("--")) {
      const owned = inModule
        ? isModulePaletteOwner(decl)
        : file === GLOBALS_STYLESHEET && isGlobalsPaletteOwner(decl);
      if (owned) return;
    }
    const source = inModule
      ? "this module's scene palette (a rule that declares only custom properties)"
      : `the palette owners in ${GLOBALS_STYLESHEET} (:root, .dark, and @theme inline blocks)`;
    diagnostics.push({
      ruleId: "no-raw-css-color",
      file,
      line: decl.source.start.line,
      column: decl.source.start.column,
      message: `Raw CSS color ${rawColors.join(", ")} in "${decl.prop}": lift the literal into ${source} as a descriptive custom property and reference it with var().`,
    });
  });
  return diagnostics;
}

function isReducedMotionReset(decl) {
  const key = `${decl.prop}:${decl.value.replace(/\s+/g, "").toLowerCase()}`;
  if (!ALLOWED_RESET_DECLARATIONS.has(key)) return false;
  const rule = decl.parent;
  if (!rule || rule.type !== "rule") return false;
  const selectors = rule.selector.split(",").map((part) => part.trim());
  if (selectors.length !== REDUCED_MOTION_SELECTOR.length) return false;
  for (let i = 0; i < selectors.length; i += 1) {
    if (selectors[i] !== REDUCED_MOTION_SELECTOR[i]) return false;
  }
  let ancestor = rule.parent;
  while (ancestor) {
    if (
      ancestor.type === "atrule" &&
      ancestor.name === "media" &&
      /prefers-reduced-motion:\s*reduce/.test(ancestor.params)
    ) {
      return true;
    }
    ancestor = ancestor.parent;
  }
  return false;
}

// Parses one stylesheet and reports its diagnostics. Parse failures come back
// as diagnostics so the CLI always fails loudly on broken CSS.
export function checkStylesheet(source, file) {
  let root;
  try {
    root = postcss.parse(source, { from: file });
  } catch (error) {
    return [
      {
        ruleId: "stylesheet-parse",
        file,
        line: error.line ?? 1,
        column: error.column ?? 1,
        message: `PostCSS could not parse this stylesheet: ${error.reason ?? error.message}`,
      },
    ];
  }
  const diagnostics = [];
  root.walkDecls((decl) => {
    if (decl.important && !isReducedMotionReset(decl)) {
      diagnostics.push({
        ruleId: "no-css-important",
        file,
        line: decl.source.start.line,
        column: decl.source.start.column,
        message:
          "!important wins by force instead of by cascade. Fix specificity or source order; the only allowed use is the prefers-reduced-motion reset in src/app/globals.css.",
      });
    }
  });
  diagnostics.push(...inlineEffectDiagnostics(root, file));
  diagnostics.push(...rawColorDiagnostics(root, file));
  root.walkAtRules("apply", (atRule) => {
    for (const candidate of scanCandidates(atRule.params)) {
      if (!DEFAULT_PALETTE_UTILITY.test(candidate.utility)) continue;
      diagnostics.push({
        ruleId: "no-default-palette",
        file,
        line: atRule.source.start.line,
        column: atRule.source.start.column,
        message: `Stock palette color ${candidate.raw} in @apply: name the role in src/app/globals.css (--color-<role>) and use the named utility instead.`,
      });
    }
  });
  root.walkRules((rule) => {
    const declarations = rule.nodes ?? [];
    const properties = new Map(
      declarations
        .filter((node) => node.type === "decl")
        .map((node) => [node.prop, node.value.replace(/\s+/g, "")]),
    );
    if (properties.get("position") !== "fixed") return;
    const covering =
      properties.get("inset") === "0" ||
      (properties.get("top") === "0" &&
        properties.get("bottom") === "0" &&
        properties.get("left") === "0" &&
        properties.get("right") === "0");
    if (!covering) return;
    if (properties.get("pointer-events") === "none") return;
    diagnostics.push({
      ruleId: "no-manual-overlay",
      file,
      line: rule.source.start.line,
      column: rule.source.start.column,
      message:
        "A fixed, viewport-covering rule outside the ui primitives is a hand-built overlay. Move the surface into src/components/ui/dialog.tsx; pointer-events: none marks artwork layers that may stay.",
    });
  });
  return diagnostics;
}

function isStyleFunctionImport(source, importedName) {
  if (/(^|\/)lib\/utils$/.test(source) || source === "@/lib/utils") return importedName === "cn";
  if (source === "clsx") return importedName === "clsx" || importedName === "default";
  if (source === "tailwind-merge")
    return importedName === "twMerge" || importedName === "default";
  if (source === "class-variance-authority")
    return importedName === "cva" || importedName === "default";
  return false;
}

function collectFileScope(sourceFile) {
  const styleFunctions = new Set();
  const cvaFunctions = new Set();
  const dynamicNames = new Set();
  const consts = new Map();
  const tainted = new Set();

  function importInfo(node) {
    const source = node.moduleSpecifier.text;
    const clause = node.importClause;
    if (!clause) return;
    const bindings = [];
    if (clause.name) bindings.push({ local: clause.name.text, imported: "default" });
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const spec of clause.namedBindings.elements) {
        bindings.push({ local: spec.name.text, imported: spec.propertyName?.text ?? spec.name.text });
      }
    } else if (clause.namedBindings) {
      bindings.push({ local: clause.namedBindings.name.text, imported: null });
    }
    for (const { local, imported } of bindings) {
      if (imported === null || /\.module\.(css|scss|sass)$/.test(source)) {
        dynamicNames.add(local);
        continue;
      }
      if (!isStyleFunctionImport(source, imported)) {
        dynamicNames.add(local);
        continue;
      }
      if (source === "class-variance-authority") cvaFunctions.add(local);
      else styleFunctions.add(local);
    }
  }

  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      importInfo(node);
      return;
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      if (consts.has(name) || tainted.has(name)) {
        consts.delete(name);
        tainted.add(name);
      } else if (
        node.initializer &&
        node.parent &&
        ts.isVariableDeclarationList(node.parent) &&
        (node.parent.flags & ts.NodeFlags.Const) !== 0
      ) {
        consts.set(name, node.initializer);
      }
      return;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      let name = null;
      if (ts.isIdentifier(node.left)) name = node.left.text;
      else if (ts.isPropertyAccessExpression(node.left) && ts.isIdentifier(node.left.expression))
        name = node.left.expression.text;
      if (name) {
        consts.delete(name);
        tainted.add(name);
      }
    }
    node.forEachChild(visit);
  }
  visit(sourceFile);

  for (const [name, init] of [...consts.entries()]) {
    if (init && ts.isIdentifier(init)) {
      if (styleFunctions.has(init.text) || cvaFunctions.has(init.text)) {
        consts.delete(name);
        if (cvaFunctions.has(init.text)) cvaFunctions.add(name);
        else styleFunctions.add(name);
      }
    }
  }
  return { styleFunctions, cvaFunctions, dynamicNames, consts, tainted };
}

function resolveBranches(node, scope, sourceFile) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text];
  }
  if (ts.isTemplateExpression(node)) return null;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node)) {
    return resolveBranches(node.expression, scope, sourceFile);
  }
  if (ts.isConditionalExpression(node)) {
    const alternatives = [];
    for (const branch of [node.whenTrue, node.whenFalse]) {
      const groups = resolveBranches(branch, scope, sourceFile);
      if (groups) alternatives.push(...groups);
    }
    return alternatives.length ? alternatives : null;
  }
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const right = resolveBranches(node.right, scope, sourceFile);
      return right ? [...right, ""] : null;
    }
    if (kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) {
      const alternatives = [];
      for (const side of [node.left, node.right]) {
        const groups = resolveBranches(side, scope, sourceFile);
        if (groups) alternatives.push(...groups);
      }
      return alternatives.length ? alternatives : null;
    }
    if (kind === ts.SyntaxKind.PlusToken) {
      const left = resolveBranches(node.left, scope, sourceFile);
      const right = resolveBranches(node.right, scope, sourceFile);
      if (!left || !right) return null;
      return left.flatMap((l) => right.map((r) => l + r));
    }
    return null;
  }
  if (ts.isArrayLiteralExpression(node)) {
    const sets = [];
    for (const element of node.elements) {
      const groups = ts.isSpreadElement(element)
        ? resolveBranches(element.expression, scope, sourceFile)
        : resolveBranches(element, scope, sourceFile);
      if (!groups) return null;
      sets.push(groups);
    }
    return combineSpace(sets);
  }
  if (ts.isObjectLiteralExpression(node)) {
    const sets = [];
    const singletons = [];
    for (const prop of node.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      const key = staticPropertyName(prop.name);
      if (key === null) continue;
      // clsx includes the KEY of a truthy entry, never the value's content.
      if (prop.initializer.kind === ts.SyntaxKind.TrueKeyword) {
        sets.push([key]);
        continue;
      }
      if (ts.isStringLiteral(prop.initializer) || ts.isNumericLiteral(prop.initializer)) {
        if (prop.initializer.text !== "" && prop.initializer.text !== "0") sets.push([key]);
        continue;
      }
      if (
        prop.initializer.kind === ts.SyntaxKind.FalseKeyword ||
        prop.initializer.kind === ts.SyntaxKind.NullKeyword
      ) {
        continue;
      }
      const groups = resolveBranches(prop.initializer, scope, sourceFile);
      if (groups) sets.push(groups.map((text) => (text.trim() ? key : "")));
      else singletons.push(key);
    }
    const combined = combineSpace(sets);
    if (combined.length === 0) return singletons.length ? singletons : null;
    return [...combined, ...singletons];
  }
  if (ts.isIdentifier(node)) {
    if (scope.dynamicNames.has(node.text)) return null;
    if (scope.styleFunctions.has(node.text) || scope.cvaFunctions.has(node.text)) return null;
    if (scope.tainted.has(node.text) || !scope.consts.has(node.text)) return null;
    return resolveBranches(scope.consts.get(node.text), scope, sourceFile);
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const object = node.expression;
    if (!ts.isIdentifier(object) || scope.dynamicNames.has(object.text)) return null;
    if (scope.tainted.has(object.text) || !scope.consts.has(object.text)) return null;
    const init = scope.consts.get(object.text);
    if (!init || !ts.isObjectLiteralExpression(init)) return null;
    const key = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isStringLiteral(node.argumentExpression)
        ? node.argumentExpression.text
        : null;
    if (key === null) {
      const alternatives = [];
      for (const prop of init.properties) {
        if (!ts.isPropertyAssignment(prop) || staticPropertyName(prop.name) === null) continue;
        const groups = resolveBranches(prop.initializer, scope, sourceFile);
        if (groups) alternatives.push(...groups);
      }
      return alternatives.length ? alternatives : null;
    }
    for (const prop of init.properties) {
      if (ts.isPropertyAssignment(prop) && staticPropertyName(prop.name) === key) {
        return resolveBranches(prop.initializer, scope, sourceFile);
      }
    }
    return null;
  }
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    const name = node.expression.text;
    if (scope.cvaFunctions.has(name)) {
      const branches = [];
      const [base, config] = node.arguments;
      if (base) {
        const groups = resolveBranches(base, scope, sourceFile);
        if (groups) branches.push(...groups);
      }
      if (config && ts.isObjectLiteralExpression(config)) {
        const variants = config.properties.find(
          (prop) =>
            ts.isPropertyAssignment(prop) && staticPropertyName(prop.name) === "variants",
        );
        if (variants && ts.isObjectLiteralExpression(variants.initializer)) {
          for (const slot of variants.initializer.properties) {
            if (!ts.isPropertyAssignment(slot) || !ts.isObjectLiteralExpression(slot.initializer))
              continue;
            for (const entry of slot.initializer.properties) {
              if (!ts.isPropertyAssignment(entry)) continue;
              const groups = resolveBranches(entry.initializer, scope, sourceFile);
              if (groups) branches.push(...groups);
            }
          }
        }
        const compounds = config.properties.find(
          (prop) =>
            ts.isPropertyAssignment(prop) && staticPropertyName(prop.name) === "compoundVariants",
        );
        if (compounds && ts.isObjectLiteralExpression(compounds.initializer)) {
          for (const entry of compounds.initializer.properties) {
            if (!ts.isPropertyAssignment(entry) || !ts.isObjectLiteralExpression(entry.initializer))
              continue;
            for (const prop of entry.initializer.properties) {
              if (!ts.isPropertyAssignment(prop)) continue;
              const key = staticPropertyName(prop.name);
              if (key !== "class" && key !== "className") continue;
              const groups = resolveBranches(prop.initializer, scope, sourceFile);
              if (groups) branches.push(...groups);
            }
          }
        }
      }
      return branches.length ? branches : null;
    }
    if (scope.styleFunctions.has(name)) {
      const sets = [];
      for (const arg of node.arguments) {
        const groups = resolveBranches(arg, scope, sourceFile);
        if (!groups) return null;
        sets.push(groups);
      }
      return combineSpace(sets);
    }
    return null;
  }
  return null;
}

function combineSpace(sets) {
  let groups = [""];
  for (const set of sets) {
    const next = [];
    for (const base of groups) {
      for (const option of set) {
        next.push(base ? `${base} ${option}`.trim() : option);
      }
    }
    groups = next;
    if (groups.length === 0) break;
  }
  return groups;
}

function staticPropertyName(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

function positionOf(node, sourceFile) {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: position.line + 1, column: position.character + 1 };
}

function recipeAt(text, node, sourceFile, file, recipes) {
  const tokens = scanCandidates(text).map((candidate) => candidate.raw);
  if (tokens.length === 0) return;
  const position = positionOf(node, sourceFile);
  recipes.push({ file, line: position.line, column: position.column, text, tokens });
}

// Mirrors the ESLint sink contract from eslint-rules/style-candidates.mjs:
// the same attribute names, object property names, style-function imports and
// cva shapes, resolving the same static branches.
export function collectClassRecipes(source, file) {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const parseErrors = [];
  for (const diagnostic of sourceFile.parseDiagnostics) {
    const position = sourceFile.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    parseErrors.push({
      ruleId: "typescript-parse",
      file,
      line: position.line + 1,
      column: position.character + 1,
      message: `TypeScript could not parse this file: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    });
  }
  const scope = collectFileScope(sourceFile);
  const recipes = [];

  function emit(groups, node) {
    if (!groups) return;
    for (const text of groups) recipeAt(text, node, sourceFile, file, recipes);
  }

  function visit(node, insideSink) {
    let handled = false;
    if (!insideSink) {
      if (ts.isJsxAttribute(node)) {
        const name = node.name.text;
        if (CLASS_ATTRIBUTE_NAMES.includes(name) && node.initializer) {
          if (ts.isStringLiteral(node.initializer)) {
            emit([node.initializer.text], node);
            handled = true;
          } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
            emit(resolveBranches(node.initializer.expression, scope, sourceFile), node);
            handled = true;
          }
        }
      } else if (ts.isPropertyAssignment(node)) {
        const key = staticPropertyName(node.name);
        if (key === "className" || key === "class" || key === "containerClassName") {
          emit(resolveBranches(node.initializer, scope, sourceFile), node);
          handled = true;
        }
      } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text;
        if (scope.styleFunctions.has(name)) {
          const sets = node.arguments.map((arg) => resolveBranches(arg, scope, sourceFile));
          if (!sets.includes(null)) emit(combineSpace(sets), node);
          handled = true;
        } else if (scope.cvaFunctions.has(name)) {
          emit(resolveBranches(node, scope, sourceFile), node);
          handled = true;
        }
      }
    }
    node.forEachChild((child) => visit(child, insideSink || handled));
  }
  visit(sourceFile, false);
  return { diagnostics: parseErrors, recipes };
}

// Groups recipes with the same normalized token multiset (at least ten
// complete tokens) that appear in two or more production files.
export function findRepeatedRecipes(recipes) {
  const groups = new Map();
  for (const recipe of recipes) {
    if (recipe.tokens.length < 10) continue;
    const key = recipe.tokens.slice().sort().join(" ");
    const entry = groups.get(key) ?? { locations: [] };
    entry.locations.push(recipe);
    groups.set(key, entry);
  }
  const diagnostics = [];
  for (const { locations } of groups.values()) {
    const files = new Set(locations.map((location) => location.file));
    if (files.size < 2) continue;
    const sorted = locations.sort(
      (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column,
    );
    for (const location of sorted) {
      const others = sorted
        .filter((other) => other !== location)
        .map((other) => `${other.file}:${other.line}`)
        .join(", ");
      diagnostics.push({
        ruleId: "no-repeated-class-recipe",
        file: location.file,
        line: location.line,
        column: location.column,
        message: `This class block repeats ${others}. Extract the shared component instead of copying the recipe.`,
      });
    }
  }
  return sortDiagnostics(diagnostics);
}

function compareDiagnostics(a, b) {
  return (
    a.ruleId.localeCompare(b.ruleId) ||
    a.file.localeCompare(b.file) ||
    a.line - b.line ||
    a.column - b.column ||
    a.message.localeCompare(b.message)
  );
}

function sortDiagnostics(diagnostics) {
  return diagnostics.sort(compareDiagnostics);
}

function collectFiles(dir, predicate, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (dir === join(ROOT, "src") && entry.name === "test") continue;
      collectFiles(path, predicate, files);
    } else if (predicate(path)) {
      files.push(path);
    }
  }
  return files;
}

function relative(path) {
  return path.slice(ROOT.length + 1);
}

function main() {
  const diagnostics = [];
  const cssFiles = collectFiles(join(ROOT, "src"), (path) => path.endsWith(".css"));
  for (const file of cssFiles) {
    diagnostics.push(...checkStylesheet(readFileSync(file, "utf8"), relative(file)));
  }
  const tsFiles = collectFiles(
    join(ROOT, "src"),
    (path) => /\.(ts|tsx)$/.test(path) && !path.endsWith(".d.ts") && !/\.test\.[jt]sx?$/.test(path),
  );
  const recipes = [];
  for (const file of tsFiles) {
    const { diagnostics: fileDiagnostics, recipes: fileRecipes } = collectClassRecipes(
      readFileSync(file, "utf8"),
      relative(file),
    );
    diagnostics.push(...fileDiagnostics);
    recipes.push(...fileRecipes);
  }
  // findRepeatedRecipes(recipes) turns on with the final stack segment
  // (css-semantic-tints): clearing the avatar-stack/claimer-avatars pair
  // requires editing src/components/assignment-room, which only the room
  // rewrite may touch (owner decision, 2026-12-20).
  const sorted = sortDiagnostics(diagnostics);
  for (const diagnostic of sorted) {
    process.stdout.write(
      `${diagnostic.file}:${diagnostic.line}:${diagnostic.column} ${diagnostic.ruleId}: ${diagnostic.message}\n`,
    );
  }
  if (sorted.length > 0) process.exitCode = 1;
}

const invokedDirectly = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();
if (invokedDirectly) main();
