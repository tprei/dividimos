// Shared scanner for Tailwind class candidates at style sinks.
//
// One tokenizer (scanCandidates) serves the ESLint rules in dividimos.mjs and
// the repository pass in scripts/check-css-slop.mjs. visitStyleSinks resolves
// which string fragments certainly reach a className-style sink in one file;
// fragments from different exclusive branches are never reported as
// co-present. Unresolvable values (forwarded props, CSS module properties,
// runtime interpolation) are reported as dynamic holes rather than parsed as
// utilities.

// Marks an interpolated hole inside a template-derived class token, so rules
// can flag "text-${size}"-style utility-name interpolation.
export const DYNAMIC = "\u0001";

export const CLASS_ATTRIBUTE_NAMES = ["className", "class", "containerClassName", "ring"];
export const CLASS_PROPERTY_NAMES = ["className", "class", "containerClassName"];

const CLASS_ATTRIBUTE_SET = new Set(CLASS_ATTRIBUTE_NAMES);
// Exported class recipes (SIGN_IN_BUTTON_CLASS, TRIGGER_CLASSES) are checked
// at their definition, because consumers in other files cannot resolve them.
const CLASS_EXPORT_NAME = /(?:class(?:es|name)?|styles?|recipe)$/i;
const CLASS_PROPERTY_SET = new Set(CLASS_PROPERTY_NAMES);
// "ring" is the chat rail avatar's verified forwarding prop (chat-rail-row.tsx
// passes it straight into UserAvatar's className); it is a JSX attribute sink
// only, never an object property sink.
const OPENERS = new Set(["[", "(", "{"]);
const CLOSERS = new Set(["]", ")", "}"]);
const QUOTES = new Set(['"', "'"]);
const MAX_ALTERNATIVES = 64;

function isSpace(ch) {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

function splitTokens(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    if (isSpace(text[i])) {
      i += 1;
      continue;
    }
    const start = i;
    let depth = 0;
    let quote = null;
    while (i < text.length) {
      const ch = text[i];
      if (quote) {
        if (ch === "\\") i += 2;
        else {
          if (ch === quote) quote = null;
          i += 1;
        }
        continue;
      }
      if (QUOTES.has(ch)) {
        quote = ch;
        i += 1;
        continue;
      }
      if (OPENERS.has(ch)) {
        depth += 1;
        i += 1;
        continue;
      }
      if (CLOSERS.has(ch)) {
        if (depth === 0) break;
        depth -= 1;
        i += 1;
        continue;
      }
      if (depth === 0 && isSpace(ch)) break;
      i += 1;
    }
    if (i > start) tokens.push({ text: text.slice(start, i), start, end: i });
  }
  return tokens;
}

function splitTopLevel(str, separator) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      current += ch;
      if (ch === "\\") {
        current += str[i + 1] ?? "";
        i += 1;
      } else if (ch === quote) quote = null;
      continue;
    }
    if (QUOTES.has(ch)) {
      quote = ch;
      current += ch;
      continue;
    }
    if (OPENERS.has(ch)) {
      depth += 1;
      current += ch;
      continue;
    }
    if (CLOSERS.has(ch)) {
      depth = Math.max(0, depth - 1);
      current += ch;
      continue;
    }
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

function lastIndexOfTopLevel(str, ch) {
  let depth = 0;
  let quote = null;
  let found = -1;
  for (let i = 0; i < str.length; i += 1) {
    const c = str[i];
    if (quote) {
      if (c === "\\") i += 1;
      else if (c === quote) quote = null;
      continue;
    }
    if (QUOTES.has(c)) {
      quote = c;
      continue;
    }
    if (OPENERS.has(c)) {
      depth += 1;
      continue;
    }
    if (CLOSERS.has(c)) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (c === ch && depth === 0) found = i;
  }
  return found;
}

function makeCandidate(token, baseOffset) {
  let raw = token.text;
  let important = false;
  // Tailwind v3 prefixed the bang, v4 suffixes it; support both spellings.
  if (raw.startsWith("!")) {
    important = true;
    raw = raw.slice(1);
  }
  if (raw.endsWith("!")) {
    important = true;
    raw = raw.slice(0, -1);
  }
  const segments = splitTopLevel(raw, ":");
  const variants = segments.slice(0, -1);
  let utility = segments[segments.length - 1];
  let alpha = null;
  const slash = lastIndexOfTopLevel(utility, "/");
  if (slash !== -1 && slash < utility.length - 1) {
    alpha = utility.slice(slash + 1);
    utility = utility.slice(0, slash);
  }
  return {
    raw: token.text,
    variants,
    utility,
    alpha,
    important,
    dynamic: token.text.includes(DYNAMIC),
    start: baseOffset + token.start,
    end: baseOffset + token.end,
  };
}

// Scans class-list text (spaces separate tokens; brackets, parens and quoted
// strings nest). start/end in each candidate are baseOffset-relative indexes
// into `text`, covering the whole raw token including variants and important.
export function scanCandidates(text, baseOffset = 0) {
  return splitTokens(text).map((token) => makeCandidate(token, baseOffset));
}

function isUtilsImport(source) {
  return /(^|\/)lib\/utils$/.test(source) || source === "@/lib/utils";
}

function isClsxImport(source) {
  return source === "clsx";
}

function isTwMergeImport(source) {
  return source === "tailwind-merge" || source === "tailwind-merge/";
}

function isCvaImport(source) {
  return source === "class-variance-authority";
}

function isCssModuleImport(source) {
  return /\.module\.(css|scss|sass)$/.test(source);
}

const fileAnalyses = new WeakMap();

function walk(node, visit) {
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent" || key === "tokens" || key === "comments" || key === "loc" || key === "range") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child.type === "string") walk(child, visit);
      }
    } else if (value && typeof value.type === "string") {
      walk(value, visit);
    }
  }
}

// Same-file const/taint/import analysis shared by the class rules and the
// static style rules: consts maps const names to their initializers, tainted
// marks names reassigned anywhere, dynamicNames marks imports (including CSS
// module references) that must never be followed.
export function analyzeProgram(program) {
  if (fileAnalyses.has(program)) return fileAnalyses.get(program);
  const styleFunctions = new Set();
  const mergingFunctions = new Set();
  const cvaFunctions = new Set();
  const dynamicNames = new Set();
  const consts = new Map();
  const tainted = new Set();
  const parents = new Map();
  walk(program, (node) => {
    for (const key of Object.keys(node)) {
      if (key === "parent" || key === "tokens" || key === "loc" || key === "range") continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const child of value) {
          if (child && typeof child.type === "string") parents.set(child, node);
        }
      } else if (value && typeof value.type === "string") {
        parents.set(value, node);
      }
    }
  });
  walk(program, (node) => {
    if (node.type === "ImportDeclaration") {
      const source = node.source.value;
      for (const spec of node.specifiers) {
        const local = spec.local.name;
        if (isCssModuleImport(source)) {
          dynamicNames.add(local);
          continue;
        }
        const importedName =
          spec.type === "ImportSpecifier" ? spec.imported.name : "default";
        if (isUtilsImport(source) && importedName === "cn") {
          styleFunctions.add(local);
          mergingFunctions.add(local);
        } else if (isClsxImport(source) && (importedName === "clsx" || importedName === "default"))
          styleFunctions.add(local);
        else if (isTwMergeImport(source) && (importedName === "twMerge" || importedName === "default")) {
          styleFunctions.add(local);
          mergingFunctions.add(local);
        }
        else if (isCvaImport(source) && (importedName === "cva" || importedName === "default"))
          cvaFunctions.add(local);
        else dynamicNames.add(local);
      }
      return;
    }
    if (node.type === "VariableDeclarator") {
      const parent = parents.get(node);
      if (node.id.type !== "Identifier") return;
      const name = node.id.name;
      if (consts.has(name) || tainted.has(name)) {
        consts.delete(name);
        tainted.add(name);
        return;
      }
      if (parent && parent.kind === "const") consts.set(name, node.init);
      return;
    }
    if (node.type === "AssignmentExpression" || node.type === "UpdateExpression") {
      const target = node.type === "AssignmentExpression" ? node.left : node.argument;
      let name = null;
      if (target.type === "Identifier") name = target.name;
      else if (target.type === "MemberExpression" && target.object.type === "Identifier")
        name = target.object.name;
      if (name) {
        consts.delete(name);
        tainted.add(name);
      }
    }
  });
  // Same-file aliases of style functions: `const cx = cn`.
  for (const [name, init] of [...consts.entries()]) {
    if (!init || init.type !== "Identifier") continue;
    if (styleFunctions.has(init.name) && !tainted.has(name) && !styleFunctions.has(name)) {
      styleFunctions.add(name);
      if (mergingFunctions.has(init.name)) mergingFunctions.add(name);
      consts.delete(name);
    } else if (cvaFunctions.has(init.name) && !tainted.has(name) && !cvaFunctions.has(name)) {
      cvaFunctions.add(name);
      consts.delete(name);
    }
  }
  const analysis = { styleFunctions, mergingFunctions, cvaFunctions, dynamicNames, consts, tainted, parents };
  fileAnalyses.set(program, analysis);
  return analysis;
}

function propertyName(node) {
  if (!node) return null;
  if (node.type === "Identifier") return node.name;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  return null;
}

function cartesian(alternativeSets, combine, cap = MAX_ALTERNATIVES) {
  let groups = [[]];
  for (const set of alternativeSets) {
    const next = [];
    for (const base of groups) {
      for (const option of set) {
        next.push(combine(base, option));
        if (next.length >= cap) break;
      }
      if (next.length >= cap) break;
    }
    groups = next;
    if (groups.length === 0) return [];
  }
  return groups;
}

function resolveStaticBranchesOf(node, analysis, sourceCode, memo) {
  if (!node) return null;
  if (memo.has(node)) return memo.get(node);
  memo.set(node, null);
  const result = resolveNode(node, analysis, sourceCode, memo);
  memo.set(node, result);
  return result;
}

function literalPart(node, sourceCode) {
  return {
    text: sourceCode.getText(node).slice(1, -1),
    start: node.range[0] + 1,
    node,
    origin: "literal",
    originId: node,
  };
}

function isPlainClassLiteral(node) {
  return (
    node.type === "Literal" ||
    (node.type === "TemplateLiteral" && node.expressions.length === 0)
  );
}

function tagArgParts(alternatives, arg) {
  const origin = isPlainClassLiteral(arg) ? "literal" : "expression";
  return alternatives.map((parts) => parts.map((part) => ({ ...part, origin, originId: arg })));
}

function styleArgSets(args, analysis, sourceCode, memo) {
  return args.map((arg) => {
    const alternatives = resolveStaticBranchesOf(arg, analysis, sourceCode, memo);
    if (!alternatives) return null;
    return tagArgParts(alternatives, arg);
  });
}

function spacePart() {
  return { text: " ", start: -1, node: null };
}

function concat(base, option) {
  return [...base, ...option];
}

function joinWithSpace(base, option) {
  if (base.length === 0) return option;
  if (option.length === 0) return base;
  return [...base, spacePart(), ...option];
}

// Strips TypeScript assertions and parens so resolvers see the underlying
// expression.
export function unwrapTs(node) {
  let current = node;
  while (
    current &&
    (current.type === "TSAsExpression" ||
      current.type === "TSSatisfiesExpression" ||
      current.type === "TSNonNullExpression" ||
      current.type === "ParenthesizedExpression" ||
      current.type === "TSTypeAssertion")
  ) {
    current = current.expression;
  }
  return current;
}

function resolveNode(node, analysis, sourceCode, memo) {
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") return [[literalPart(node, sourceCode)]];
      return null;
    case "TemplateLiteral": {
      // typescript-estree TemplateElement ranges include the surrounding
      // backtick/brace, so the quasi text starts one character in.
      const substitutionSets = node.expressions.map((expr) => {
        const resolved = resolveStaticBranchesOf(expr, analysis, sourceCode, memo);
        if (resolved && resolved.every((parts) => !parts.some((p) => p.text.includes(DYNAMIC)))) {
          return resolved;
        }
        return [[{ text: DYNAMIC, start: expr.range[0], node: expr }]];
      });
      const groups = cartesian(substitutionSets, (base, option) => [...base, option]);
      return groups.map((substitutions) => {
        const parts = [];
        for (let i = 0; i < node.quasis.length; i += 1) {
          const quasi = node.quasis[i];
          parts.push({ text: quasi.value.raw, start: quasi.range[0] + 1, node: quasi });
          if (i < substitutions.length) parts.push(...substitutions[i]);
        }
        return parts;
      });
    }
    case "Identifier": {
      if (analysis.dynamicNames.has(node.name)) return null;
      if (analysis.styleFunctions.has(node.name)) return null;
      if (analysis.cvaFunctions.has(node.name)) return null;
      if (!analysis.consts.has(node.name) || analysis.tainted.has(node.name)) return null;
      return resolveStaticBranchesOf(analysis.consts.get(node.name), analysis, sourceCode, memo);
    }
    case "MemberExpression": {
      if (node.object.type === "Identifier" && analysis.dynamicNames.has(node.object.name)) return null;
      let target = null;
      if (
        node.object.type === "Identifier" &&
        !analysis.tainted.has(node.object.name) &&
        analysis.consts.has(node.object.name)
      ) {
        const init = unwrapTs(analysis.consts.get(node.object.name));
        if (init && init.type === "ObjectExpression") target = init;
      }
      if (!target) return null;
      const key = node.computed
        ? node.property.type === "Literal"
          ? node.property.value
          : null
        : node.property.type === "Identifier"
          ? node.property.name
          : null;
      if (key === null || typeof key !== "string") {
        // A computed key on a class map selects exactly one entry, so the
        // entries are exclusive alternatives, never co-present.
        const alternatives = [];
        for (const prop of target.properties) {
          if (prop.type !== "Property") continue;
          const name = propertyName(prop.key);
          if (name === null) continue;
          const groups = resolveStaticBranchesOf(prop.value, analysis, sourceCode, memo);
          if (groups) alternatives.push(...groups);
        }
        return alternatives.length ? alternatives : null;
      }
      for (const prop of target.properties) {
        if (prop.type !== "Property" || propertyName(prop.key) !== key) continue;
        return resolveStaticBranchesOf(prop.value, analysis, sourceCode, memo);
      }
      return null;
    }
    case "ConditionalExpression": {
      const branches = [node.consequent, node.alternate];
      const alternatives = [];
      for (const branch of branches) {
        const groups = resolveStaticBranchesOf(branch, analysis, sourceCode, memo);
        if (groups) alternatives.push(...groups);
      }
      return alternatives.length ? alternatives : null;
    }
    case "LogicalExpression": {
      const left = resolveStaticBranchesOf(node.left, analysis, sourceCode, memo);
      const right = resolveStaticBranchesOf(node.right, analysis, sourceCode, memo);
      if (node.operator === "&&") return right ? [...right, []] : null;
      const alternatives = [];
      if (left) alternatives.push(...left);
      if (right) alternatives.push(...right);
      return alternatives.length ? alternatives : null;
    }
    case "BinaryExpression": {
      if (node.operator !== "+") return null;
      const left = resolveStaticBranchesOf(node.left, analysis, sourceCode, memo);
      const right = resolveStaticBranchesOf(node.right, analysis, sourceCode, memo);
      if (!left || !right) return null;
      return cartesian([left, right], concat);
    }
    case "ArrayExpression": {
      const sets = node.elements
        .filter((el) => el !== null)
        .map((el) => {
          if (el.type === "SpreadElement")
            return resolveStaticBranchesOf(el.argument, analysis, sourceCode, memo);
          return resolveStaticBranchesOf(el, analysis, sourceCode, memo);
        });
      if (sets.some((set) => !set)) return null;
      return cartesian(sets, joinWithSpace);
    }
    case "ObjectExpression": {
      const sets = [];
      const fallbackSingletons = [];
      for (const prop of node.properties) {
        if (prop.type === "SpreadElement") {
          const groups = resolveStaticBranchesOf(prop.argument, analysis, sourceCode, memo);
          if (!groups) return null;
          sets.push(groups);
          continue;
        }
        if (prop.computed) continue;
        const key = propertyName(prop.key);
        if (key === null) continue;
        // clsx includes the KEY of a truthy entry, never the value's content.
        // A quoted key's range starts at its quote; start inside it.
        const keyPart =
          prop.key.type === "Literal"
            ? literalPart(prop.key, sourceCode)
            : { text: key, start: prop.key.range[0], node: prop.key };
        if (prop.value.type === "Literal") {
          const value = prop.value.value;
          if (value === false || value === null || value === undefined || value === 0 || value === "") {
            continue;
          }
          sets.push([[keyPart]]);
          continue;
        }
        const valueGroups = resolveStaticBranchesOf(prop.value, analysis, sourceCode, memo);
        if (valueGroups) {
          sets.push(valueGroups.map((parts) => (parts.some((p) => p.text.trim()) ? [keyPart] : [])));
        } else {
          fallbackSingletons.push([keyPart]);
        }
      }
      const groups = cartesian(sets, joinWithSpace);
      if (groups.length === 0) return fallbackSingletons.length ? fallbackSingletons : null;
      return [...groups, ...fallbackSingletons];
    }
    case "CallExpression": {
      const callee = node.callee;
      if (callee.type === "Identifier" && analysis.styleFunctions.has(callee.name)) {
        const sets = styleArgSets(node.arguments, analysis, sourceCode, memo).filter(
          (set) => set !== null,
        );
        return cartesian(sets, joinWithSpace);
      }
      return null;
    }
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
      return resolveStaticBranchesOf(node.expression, analysis, sourceCode, memo);
    default:
      return null;
  }
}

// Resolves the static string branches of an expression: each returned group is
// a list of fragments that are certainly co-present when that branch is taken.
// Fragments carry absolute file offsets; interpolated holes appear as DYNAMIC.
export function resolveStaticBranches(node, sourceCode) {
  const program = sourceCode.ast;
  const analysis = analyzeProgram(program);
  return resolveStaticBranchesOf(node, analysis, sourceCode, new Map());
}

function isStyleSinkNode(node, analysis) {
  if (node.type === "JSXAttribute" && node.name.type === "JSXIdentifier")
    return CLASS_ATTRIBUTE_SET.has(node.name.name);
  if (node.type === "Property") {
    const key = propertyName(node.key);
    return key !== null && CLASS_PROPERTY_SET.has(key);
  }
  if (node.type === "CallExpression" && node.callee.type === "Identifier")
    return analysis.styleFunctions.has(node.callee.name) || analysis.cvaFunctions.has(node.callee.name);
  return false;
}

function insideStyleSink(node, analysis) {
  let parent = analysis.parents.get(node);
  while (parent) {
    if (isStyleSinkNode(parent, analysis)) return true;
    parent = analysis.parents.get(parent);
  }
  return false;
}

function cvaBranches(node, analysis, sourceCode, memo) {
  const branches = [];
  const [base, config] = node.arguments;
  if (base) {
    const groups = resolveStaticBranchesOf(base, analysis, sourceCode, memo);
    if (groups) branches.push(...groups);
  }
  if (config && config.type === "ObjectExpression") {
    const variantsProp = config.properties.find(
      (prop) => prop.type === "Property" && propertyName(prop.key) === "variants",
    );
    if (variantsProp && variantsProp.value.type === "ObjectExpression") {
      for (const slot of variantsProp.value.properties) {
        if (slot.type !== "Property" || !slot.value.type || slot.value.type !== "ObjectExpression") continue;
        for (const entry of slot.value.properties) {
          if (entry.type !== "Property") continue;
          const groups = resolveStaticBranchesOf(entry.value, analysis, sourceCode, memo);
          if (groups) branches.push(...groups);
        }
      }
    }
    const compounds = config.properties.find(
      (prop) => prop.type === "Property" && propertyName(prop.key) === "compoundVariants",
    );
    if (compounds && compounds.value.type === "ObjectExpression") {
      for (const entry of compounds.value.properties) {
        if (entry.type !== "Property" || !entry.value.type || entry.value.type !== "ObjectExpression") continue;
        for (const prop of entry.value.properties) {
          if (prop.type !== "Property") continue;
          const key = propertyName(prop.key);
          if (key !== "class" && key !== "className") continue;
          const groups = resolveStaticBranchesOf(prop.value, analysis, sourceCode, memo);
          if (groups) branches.push(...groups);
        }
      }
    }
  }
  return branches;
}

function partsToCandidates(parts, sourceCode) {
  let combined = "";
  const map = [];
  for (const part of parts) {
    if (part.text.length === 0) continue;
    map.push({
      relStart: combined.length,
      absStart: part.start,
      node: part.node,
      origin: part.origin ?? "expression",
      originId: part.originId ?? null,
    });
    combined += part.text;
  }
  const locate = (relative) => {
    let owner = map[0];
    for (const entry of map) {
      if (entry.relStart <= relative) owner = entry;
      else break;
    }
    if (!owner || owner.absStart < 0) return { start: 0, node: null };
    return {
      start: owner.absStart + (relative - owner.relStart),
      node: owner.node,
      origin: owner.origin,
      originId: owner.originId,
    };
  };
  const candidates = [];
  for (const candidate of scanCandidates(combined)) {
    const start = locate(candidate.start);
    // end-1 stays inside the owning part because a token never spans the
    // single-space separators inserted between arguments.
    const end = locate(candidate.end - 1);
    if (!start.node) continue;
    candidates.push({
      ...candidate,
      start: start.start,
      end: end.start + 1,
      node: start.node,
      origin: start.origin,
      originId: start.originId,
      loc: {
        start: sourceCode.getLocFromIndex(start.start),
        end: sourceCode.getLocFromIndex(end.start + 1),
      },
    });
  }
  return candidates;
}

// ESLint listeners for every style sink in the current file. `visit(candidates,
// node)` receives one certainly-co-present candidate list at a time; each
// candidate carries absolute offsets, a `loc`, and the AST node it came from.
export function visitStyleSinks(context, visit) {
  const sourceCode = context.sourceCode ?? context.getSourceCode();
  const analysis = analyzeProgram(sourceCode.ast);
  const memo = new Map();

  const emit = (branches, node, merged) => {
    if (!branches) return;
    for (const parts of branches) {
      const candidates = partsToCandidates(parts, sourceCode);
      if (candidates.length) visit(candidates, node, merged);
    }
  };

  const emitAttributed = (expression, node) => {
    if (
      expression.type === "CallExpression" &&
      expression.callee.type === "Identifier" &&
      (analysis.styleFunctions.has(expression.callee.name) ||
        analysis.cvaFunctions.has(expression.callee.name))
    ) {
      emit(
        resolveStaticBranchesOf(expression, analysis, sourceCode, memo),
        node,
        analysis.mergingFunctions.has(expression.callee.name),
      );
      return;
    }
    const alternatives = resolveStaticBranchesOf(expression, analysis, sourceCode, memo);
    if (!alternatives) return;
    emit(tagArgParts(alternatives, expression), node, false);
  };

  const emitClassExport = (value) => {
    const unwrapped = unwrapTs(value);
    if (unwrapped.type === "ObjectExpression") {
      for (const prop of unwrapped.properties) {
        if (prop.type === "Property" && !prop.computed) emitClassExport(prop.value);
      }
      return;
    }
    if (isStyleSinkNode(unwrapped, analysis)) return;
    const alternatives = resolveStaticBranchesOf(unwrapped, analysis, sourceCode, memo);
    if (alternatives) emit(tagArgParts(alternatives, unwrapped), unwrapped, false);
  };

  return {
    JSXAttribute(node) {
      if (node.name.type !== "JSXIdentifier" || !CLASS_ATTRIBUTE_SET.has(node.name.name)) return;
      if (insideStyleSink(node, analysis)) return;
      if (!node.value) return;
      if (node.value.type === "Literal") {
        emit(resolveStaticBranchesOf(node.value, analysis, sourceCode, memo), node, false);
      } else if (node.value.type === "JSXExpressionContainer" && node.value.expression) {
        emitAttributed(node.value.expression, node);
      }
    },
    Property(node) {
      const key = propertyName(node.key);
      if (key === null || !CLASS_PROPERTY_SET.has(key)) return;
      if (insideStyleSink(node, analysis)) return;
      if (node.computed) return;
      emitAttributed(node.value, node);
    },
    CallExpression(node) {
      if (node.callee.type !== "Identifier") return;
      if (insideStyleSink(node, analysis)) return;
      if (analysis.styleFunctions.has(node.callee.name)) {
        const sets = styleArgSets(node.arguments, analysis, sourceCode, memo).filter(
          (set) => set !== null,
        );
        emit(cartesian(sets, joinWithSpace), node, analysis.mergingFunctions.has(node.callee.name));
        return;
      }
      if (analysis.cvaFunctions.has(node.callee.name)) {
        emit(cvaBranches(node, analysis, sourceCode, memo), node, false);
      }
    },
    ExportNamedDeclaration(node) {
      const declaration = node.declaration;
      if (!declaration || declaration.type !== "VariableDeclaration" || declaration.kind !== "const") return;
      for (const declarator of declaration.declarations) {
        if (declarator.id.type !== "Identifier" || !declarator.init) continue;
        if (!CLASS_EXPORT_NAME.test(declarator.id.name)) continue;
        emitClassExport(declarator.init);
      }
    },
  };
}
