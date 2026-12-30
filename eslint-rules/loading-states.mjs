import { importOf, moduleOfContext, openActionsOf, propertyName, waitsForNetwork } from "./follow-actions.mjs";
import { visitStyleSinks } from "./style-candidates.mjs";

const SPINNER_ICON = /^(Lucide)?Loader(2|Circle|Pinwheel)?(Icon)?$/;
const ACTION_COMPONENTS = new Set(["Button", "IconButton", "InviteButton", "PillButton"]);
const FUNCTION_TYPES = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);
const PROMISE_METHODS = new Set(["then", "catch", "finally"]);
const TRANSPARENT_WRAPPERS = new Set([
  "ChainExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);
const PROMISE_COMBINATORS = new Set(["all", "allSettled", "any", "race"]);

const SPINNER_MESSAGE =
  "Banned by AGENTS.md, Loading states: use pending on Button, Skeleton for content that can be drawn, and BrandMark for a wait without a shape.";
const DYNAMIC_MESSAGE =
  "Pass loading to dynamic(): without it the space stays blank until the code arrives.";
const SYNC_ACTION_MESSAGE =
  "This action waits for the network: pass pending so the person sees it working.";
const forwardedActionMessage = (prop) =>
  `${prop} waits for the network, and the button that runs it in this component has no pending.`;
const SKELETON_MESSAGE = "Use Skeleton instead of a hand-made placeholder.";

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

const buttonRules = {
  isAction: (element) => element.name.type === "JSXIdentifier" && ACTION_COMPONENTS.has(element.name.name),
  showsPending: (element) =>
    element.attributes.some(
      (attribute) =>
        attribute.type === "JSXSpreadAttribute" ||
        isPendingAttribute(attribute) ||
        attributeNamed(attribute, "aria-busy"),
    ),
};

const rulesByExemptions = new Map();

const actionRulesFor = (shownElsewhere) => {
  const key = shownElsewhere.join();
  if (!rulesByExemptions.has(key)) {
    rulesByExemptions.set(key, {
      ...buttonRules,
      shownElsewhere: new Set(shownElsewhere),
      openProps: new WeakMap(),
    });
  }
  return rulesByExemptions.get(key);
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
    const { byIdentifier } = moduleOfContext(context);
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
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: { shownElsewhere: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ shownElsewhere: [] }],
  },
  create(context) {
    const linted = moduleOfContext(context);
    const rules = actionRulesFor(context.options[0].shownElsewhere);
    return {
      JSXOpeningElement(node) {
        for (const { prop, values } of openActionsOf(linted, node, rules)) {
          if (!values.some((value) => waitsForNetwork(value, waitedUse))) continue;
          context.report({ node, message: prop === null ? SYNC_ACTION_MESSAGE : forwardedActionMessage(prop) });
        }
      },
    };
  },
};
