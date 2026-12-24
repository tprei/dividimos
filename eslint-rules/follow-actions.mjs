import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

const FUNCTION_TYPES = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);
const TRANSPARENT_WRAPPERS = new Set([
  "ChainExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);
const FUNCTION_WRAPPERS = new Set(["forwardRef", "memo", "useCallback"]);
const NETWORK_MODULE = /^@\/[\w-]+\/application\//;
const EXTENSIONS = [".tsx", ".ts"];
const CALL_DEPTH = 4;

const parsedModules = new Map();

export const propertyName = (node) => (node.computed ? null : node.property.name);

export const importOf = (variable) => {
  const definition = variable?.defs[0];
  return definition?.type === "ImportBinding" ? definition : null;
};

const isNetworkImport = (variable) => {
  const definition = importOf(variable);
  return definition !== null && NETWORK_MODULE.test(definition.parent.source.value);
};

const childrenOf = (node, visitorKeys) =>
  (visitorKeys[node.type] ?? []).flatMap((key) => node[key] ?? []).filter((child) => child !== null);

const descendants = (root, visitorKeys, enter = () => true) => {
  const found = [];
  const pending = [root];
  while (pending.length > 0) {
    const node = pending.pop();
    found.push(node);
    if (node !== root && !enter(node)) continue;
    pending.push(...childrenOf(node, visitorKeys));
  }
  return found;
};

const linkParents = (ast, visitorKeys) => {
  for (const node of descendants(ast, visitorKeys)) {
    for (const child of childrenOf(node, visitorKeys)) child.parent = node;
  }
};

const moduleFrom = ({ ast, file, scopeManager, visitorKeys }, project) => {
  const references = scopeManager.scopes.flatMap((scope) => scope.references);
  return {
    ast,
    file,
    project,
    visitorKeys,
    references,
    byIdentifier: new Map(references.map((reference) => [reference.identifier, reference])),
    networkReferences: references.filter((reference) => isNetworkImport(reference.resolved)),
    topLevel: scopeManager.scopes.find((scope) => scope.type === "module")?.set ?? new Map(),
  };
};

export const moduleOfContext = (context) => {
  const { ast, scopeManager, visitorKeys } = context.sourceCode;
  return moduleFrom(
    { ast, file: context.filename, scopeManager, visitorKeys },
    { root: context.cwd, parser: context.languageOptions.parser },
  );
};

const readModule = (file, project) => {
  const { mtimeMs } = statSync(file);
  const cached = parsedModules.get(file);
  if (cached?.mtimeMs === mtimeMs) return cached.parsed;
  const { ast, scopeManager, visitorKeys } = project.parser.parseForESLint(readFileSync(file, "utf8"), {
    ecmaFeatures: { jsx: file.endsWith(".tsx") },
    filePath: file,
    range: true,
    sourceType: "module",
  });
  linkParents(ast, visitorKeys);
  const parsed = moduleFrom({ ast, file, scopeManager, visitorKeys }, project);
  parsedModules.set(file, { parsed, mtimeMs });
  return parsed;
};

const importedModule = (module, source) => {
  let base = null;
  if (source.startsWith("@/")) base = resolve(module.project.root, "src", source.slice(2));
  else if (source.startsWith(".")) base = resolve(dirname(module.file), source);
  if (base === null) return null;
  const file = EXTENSIONS.map((extension) => base + extension).find((candidate) =>
    statSync(candidate, { throwIfNoEntry: false })?.isFile(),
  );
  return file === undefined ? null : readModule(file, module.project);
};

const within = (outer, node) => outer.range[0] <= node.range[0] && node.range[1] <= outer.range[1];

const bindingPath = (pattern, name) => {
  switch (pattern?.type) {
    case "Identifier":
      return pattern === name ? [] : null;
    case "AssignmentPattern":
      return bindingPath(pattern.left, name);
    case "ObjectPattern":
      for (const property of pattern.properties) {
        if (property.type !== "Property" || property.computed) continue;
        const rest = bindingPath(property.value, name);
        if (rest !== null) return [property.key.name ?? property.key.value, ...rest];
      }
      return null;
    default:
      return null;
  }
};

const returnedExpressions = (module, fn) => {
  if (fn.body.type !== "BlockStatement") return [fn.body];
  return descendants(fn.body, module.visitorKeys, (node) => !FUNCTION_TYPES.has(node.type))
    .filter((node) => node.type === "ReturnStatement" && node.argument !== null)
    .map((node) => node.argument);
};

const calleeName = (callee) => {
  if (callee.type === "Identifier") return callee.name;
  return callee.type === "MemberExpression" ? propertyName(callee) : null;
};

const valuesOfVariable = (module, variable, path, seen) => {
  const definition = variable?.defs[0];
  if (definition === undefined || seen.has(variable)) return [];
  const visited = new Set(seen).add(variable);
  switch (definition.type) {
    case "FunctionName":
      return path.length === 0 ? [{ module, fn: definition.node }] : [];
    case "ImportBinding": {
      if (isNetworkImport(variable) || definition.node.type !== "ImportSpecifier") return [];
      const source = importedModule(module, definition.parent.source.value);
      return source === null
        ? []
        : valuesOfVariable(source, source.topLevel.get(definition.node.imported.name), path, visited);
    }
    case "Parameter": {
      const parameter = definition.node.params[0];
      const prefix = bindingPath(parameter, definition.name);
      return prefix === null ? [] : [{ module, owner: definition.node, prop: [...prefix, ...path] }];
    }
    case "Variable": {
      const prefix = bindingPath(definition.node.id, definition.name);
      return prefix === null ? [] : valuesOf(module, definition.node.init, [...prefix, ...path], visited);
    }
    default:
      return [];
  }
};

const valuesOfCall = (module, call, path, seen) => {
  const name = calleeName(call.callee);
  if (FUNCTION_WRAPPERS.has(name)) return valuesOf(module, call.arguments[0], path, seen);
  if (name === null || !/^use[A-Z]/.test(name)) return [];
  const callee = name === "useMemo" ? call.arguments[0] : call.callee;
  return valuesOf(module, callee, [], seen)
    .filter((value) => value.fn !== undefined)
    .flatMap((value) =>
      returnedExpressions(value.module, value.fn).flatMap((returned) => valuesOf(value.module, returned, path, seen)),
    );
};

/** What an expression can hold: functions, or the props of the component that receives it. */
const valuesOf = (module, node, path = [], seen = new Set()) => {
  if (node === null || node === undefined) return [];
  if (FUNCTION_TYPES.has(node.type)) return path.length === 0 ? [{ module, fn: node }] : [];
  if (TRANSPARENT_WRAPPERS.has(node.type)) return valuesOf(module, node.expression, path, seen);
  switch (node.type) {
    case "Identifier":
      return valuesOfVariable(module, module.byIdentifier.get(node)?.resolved, path, seen);
    case "MemberExpression": {
      const name = propertyName(node);
      return name === null ? [] : valuesOf(module, node.object, [name, ...path], seen);
    }
    case "ConditionalExpression":
      return [node.consequent, node.alternate].flatMap((branch) => valuesOf(module, branch, path, seen));
    case "LogicalExpression":
      return [node.left, node.right].flatMap((branch) => valuesOf(module, branch, path, seen));
    case "ObjectExpression":
      return node.properties.flatMap((property) => {
        if (property.type === "SpreadElement") return valuesOf(module, property.argument, path, seen);
        const matches = !property.computed && (property.key.name ?? property.key.value) === path[0];
        return matches ? valuesOf(module, property.value, path.slice(1), seen) : [];
      });
    case "CallExpression":
      return valuesOfCall(module, node, path, seen);
    default:
      return [];
  }
};

const calleeAround = (identifier) => {
  let node = identifier;
  while (node.parent.type === "MemberExpression" && node.parent.object === node) node = node.parent;
  if (node.parent.type === "ChainExpression") node = node.parent;
  return node.parent.type === "CallExpression" && node.parent.callee === node ? node : null;
};

const calledValues = ({ module, fn }) =>
  module.references
    .filter((reference) => within(fn, reference.identifier))
    .map((reference) => calleeAround(reference.identifier))
    .filter((callee) => callee !== null)
    .flatMap((callee) => valuesOf(module, callee));

/** Props a function calls, itself or through what it calls. */
const calledProps = (value, owner, depth = 0, seen = new Set()) => {
  if (value.prop !== undefined) return value.owner === owner ? [value.prop] : [];
  if (seen.has(value.fn) || depth > CALL_DEPTH) return [];
  seen.add(value.fn);
  return calledValues(value).flatMap((called) => calledProps(called, owner, depth + 1, seen));
};

export const waitsForNetwork = (value, isWaited, depth = 0, seen = new Set()) => {
  if (value.fn === undefined || seen.has(value.fn)) return false;
  seen.add(value.fn);
  const { module, fn } = value;
  if (module.networkReferences.some(({ identifier }) => within(fn, identifier) && isWaited(identifier, fn))) return true;
  return depth < CALL_DEPTH && calledValues(value).some((called) => waitsForNetwork(called, isWaited, depth + 1, seen));
};

const passedExpression = (element, name) => {
  const attribute = element.attributes.find(
    (candidate) => candidate.type === "JSXAttribute" && candidate.name.name === name,
  );
  return attribute?.value?.type === "JSXExpressionContainer" ? attribute.value.expression : null;
};

/** What a JSX element passes for a path such as `actions.leave`. */
const passedValues = (module, element, [name, ...rest]) => {
  const passed = passedExpression(element, name);
  if (passed !== null) return valuesOf(module, passed, rest);
  return element.attributes
    .filter((attribute) => attribute.type === "JSXSpreadAttribute")
    .flatMap((spread) => valuesOf(module, spread.argument, [name, ...rest]));
};

const componentsOf = (module, element) =>
  element.name.type === "JSXIdentifier"
    ? valuesOfVariable(module, module.byIdentifier.get(element.name)?.resolved, [], new Set()).filter(
        (value) => value.fn !== undefined,
      )
    : [];

const openPropsOf = ({ module, fn }, rules) => {
  const known = rules.openProps.get(fn);
  if (known !== undefined) return known;
  rules.openProps.set(fn, []);
  const props = descendants(fn, module.visitorKeys)
    .filter((node) => node.type === "JSXOpeningElement")
    .flatMap((element) => openActionsOf(module, element, rules).flatMap(({ values }) => values))
    .flatMap((value) => calledProps(value, fn));
  const unique = [...new Map(props.map((path) => [path.join("."), path])).values()];
  rules.openProps.set(fn, unique);
  return unique;
};

/** Handlers that run from a button without `pending`, in this element or inside the component it renders. */
export const openActionsOf = (module, element, rules) => {
  if (rules.isAction(element)) {
    return rules.showsPending(element) ? [] : [{ prop: null, values: passedValues(module, element, ["onClick"]) }];
  }
  return componentsOf(module, element)
    .flatMap((component) => openPropsOf(component, rules))
    .filter((path) => !rules.shownElsewhere.has(`${element.name.name}.${path.join(".")}`))
    .map((path) => ({ prop: path.join("."), values: passedValues(module, element, path) }));
};
