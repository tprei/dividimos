import { visitStyleSinks } from "./style-candidates.mjs";

const SPINNER_ICON = /^(Lucide)?Loader(2|Circle|Pinwheel)?(Icon)?$/;
const ACTION_COMPONENTS = new Set(["Button", "IconButton", "PillButton"]);
const FUNCTION_TYPES = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);
const PROMISE_METHODS = new Set(["then", "catch", "finally"]);
const TRANSPARENT_WRAPPERS = new Set([
  "ChainExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);
const SYNC_MODULE = /^@\/lib\/sync\/(?!errors$)/;
const PROMISE_COMBINATORS = new Set(["all", "allSettled", "any", "race"]);
const FOLLOW_DEPTH = 3;

const SPINNER_MESSAGE =
  "Banned by AGENTS.md, Loading states: use pending on Button, Skeleton for content that can be drawn, and BrandMark for a wait without a shape.";
const DYNAMIC_MESSAGE =
  "Pass loading to dynamic(): without it the space stays blank until the code arrives.";
const SYNC_ACTION_MESSAGE =
  "This action waits for the network: pass pending so the person sees it working.";
const SKELETON_MESSAGE = "Use Skeleton instead of a hand-made placeholder.";

const propertyName = (node) => (node.computed ? null : node.property.name);

const indexReferences = (sourceCode) => {
  const references = sourceCode.scopeManager.scopes.flatMap((scope) => scope.references);
  return {
    references,
    byIdentifier: new Map(references.map((reference) => [reference.identifier, reference])),
  };
};

const importOf = (variable) => {
  const definition = variable?.defs[0];
  return definition?.type === "ImportBinding" ? definition : null;
};

const isSyncImport = (variable) => {
  const definition = importOf(variable);
  return definition !== null && SYNC_MODULE.test(definition.parent.source.value);
};

const isNextDynamic = (variable) => {
  const definition = importOf(variable);
  return (
    definition !== null &&
    definition.node.type === "ImportDefaultSpecifier" &&
    definition.parent.source.value === "next/dynamic"
  );
};

const isCallee = (node) => node.parent.type === "CallExpression" && node.parent.callee === node;

const isPromiseCombinator = (node) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "Promise" &&
  PROMISE_COMBINATORS.has(propertyName(node.callee));

const chainStep = (node) => {
  const parent = node.parent;
  if (TRANSPARENT_WRAPPERS.has(parent.type)) return parent;
  if (parent.type === "ConditionalExpression" && parent.test !== node) return parent;
  if (parent.type === "LogicalExpression") return parent;
  if (parent.type === "ArrayExpression" && isPromiseCombinator(parent.parent)) return parent.parent;
  if (node.type === "Identifier" && parent.type === "CallExpression" && parent.arguments.includes(node)) return parent;
  if (parent.type === "MemberExpression" && parent.object === node) return parent;
  if (isCallee(node)) return parent;
  return null;
};

const enclosingFunction = (node) => {
  let current = node.parent;
  while (!FUNCTION_TYPES.has(current.type)) current = current.parent;
  return current;
};

const waitedUse = (identifier, root) => {
  let top = identifier;
  let promiseChain = false;
  for (let next = chainStep(top); next !== null; next = chainStep(top)) {
    if (next.type === "MemberExpression" && PROMISE_METHODS.has(propertyName(next))) {
      promiseChain = true;
    }
    top = next;
  }
  if (promiseChain) return true;
  const parent = top.parent;
  switch (parent.type) {
    case "AwaitExpression":
      return true;
    case "UnaryExpression":
      return parent.operator === "void";
    case "ReturnStatement":
      return enclosingFunction(parent) === root;
    case "ArrowFunctionExpression":
      return parent === root && parent.body === top;
    default:
      return false;
  }
};

const within = (outer, node) => outer.range[0] <= node.range[0] && node.range[1] <= outer.range[1];

const attributeNamed = (attribute, name) =>
  attribute.type === "JSXAttribute" &&
  attribute.name.type === "JSXIdentifier" &&
  attribute.name.name === name;

const isLoadingProperty = (property) =>
  property.type === "Property" &&
  !property.computed &&
  (property.key.name ?? property.key.value) === "loading" &&
  property.value.name !== "undefined";

const isPendingAttribute = (attribute) =>
  attributeNamed(attribute, "pending") &&
  !(attribute.value?.type === "JSXExpressionContainer" && attribute.value.expression.value === false);

const isUseCallback = (callee) =>
  (callee.type === "Identifier" && callee.name === "useCallback") ||
  (callee.type === "MemberExpression" && propertyName(callee) === "useCallback");

const functionOf = (node) => {
  switch (node?.type) {
    case "ArrowFunctionExpression":
    case "FunctionExpression":
      return node;
    case "CallExpression":
      return isUseCallback(node.callee) ? functionOf(node.arguments[0]) : null;
    default:
      return null;
  }
};

const functionOfVariable = (variable) => {
  const definition = variable?.defs[0];
  if (definition?.type === "FunctionName") return definition.node;
  if (definition?.type === "Variable") return functionOf(definition.node.init);
  return null;
};

export const noGenericSpinner = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const reported = new Set();
    return {
      ...visitStyleSinks(context, (candidates) => {
        for (const candidate of candidates) {
          if (!/^animate-(spin$|\[spin_)/.test(candidate.utility) || reported.has(candidate.start)) continue;
          reported.add(candidate.start);
          context.report({ node: candidate.node, loc: candidate.loc, message: SPINNER_MESSAGE });
        }
      }),
      ImportSpecifier(node) {
        if (node.parent.source.value === "lucide-react" && SPINNER_ICON.test(node.imported.name)) {
          context.report({ node, message: SPINNER_MESSAGE });
        }
      },
    };
  },
};

export const noManualSkeleton = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const reported = new Set();
    return visitStyleSinks(context, (candidates, node) => {
      const utilities = new Set(candidates.map((candidate) => candidate.utility));
      if (!utilities.has("animate-pulse") || !utilities.has("bg-muted") || reported.has(node)) return;
      reported.add(node);
      context.report({ node, message: SKELETON_MESSAGE });
    });
  },
};

export const dynamicNeedsLoading = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { byIdentifier } = indexReferences(context.sourceCode);
    return {
      CallExpression(node) {
        if (!isNextDynamic(byIdentifier.get(node.callee)?.resolved)) return;
        const options = node.arguments[1];
        if (options?.type === "ObjectExpression" && options.properties.some(isLoadingProperty)) return;
        context.report({ node, message: DYNAMIC_MESSAGE });
      },
    };
  },
};

export const syncActionNeedsPending = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const { references, byIdentifier } = indexReferences(context.sourceCode);
    const syncReferences = references.filter((reference) => isSyncImport(reference.resolved));

    const handlerFunctions = (expression) => {
      if (expression.type === "ConditionalExpression") {
        return [...handlerFunctions(expression.consequent), ...handlerFunctions(expression.alternate)];
      }
      const fn =
        expression.type === "Identifier"
          ? functionOfVariable(byIdentifier.get(expression)?.resolved)
          : functionOf(expression);
      return fn === null ? [] : [fn];
    };

    const localCallees = (fn) =>
      references
        .filter((reference) => within(fn, reference.identifier) && isCallee(reference.identifier))
        .map((reference) => functionOfVariable(reference.resolved))
        .filter((callee) => callee !== null);

    const waits = (fn, depth, visited) => {
      if (visited.has(fn)) return false;
      visited.add(fn);
      if (
        syncReferences.some(
          (reference) => within(fn, reference.identifier) && waitedUse(reference.identifier, fn),
        )
      ) {
        return true;
      }
      return depth < FOLLOW_DEPTH && localCallees(fn).some((callee) => waits(callee, depth + 1, visited));
    };

    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || !ACTION_COMPONENTS.has(node.name.name)) return;
        if (node.attributes.some((attribute) => attribute.type === "JSXSpreadAttribute" || isPendingAttribute(attribute))) return;
        const onClick = node.attributes.find((attribute) => attributeNamed(attribute, "onClick"));
        if (onClick?.value?.type !== "JSXExpressionContainer") return;
        if (handlerFunctions(onClick.value.expression).some((fn) => waits(fn, 0, new Set()))) {
          context.report({ node, message: SYNC_ACTION_MESSAGE });
        }
      },
    };
  },
};
