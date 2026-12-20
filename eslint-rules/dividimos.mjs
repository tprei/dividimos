import { readFileSync } from "node:fs";
import { extendTailwindMerge } from "tailwind-merge";
import { visitStyleSinks } from "./style-candidates.mjs";

const mergeGroups = JSON.parse(
  readFileSync(new URL("../src/lib/merge-groups.json", import.meta.url), "utf8"),
);
// The same slot contract src/lib/utils.ts cn() uses (src/lib/merge-groups.json).
const configuredTwMerge = extendTailwindMerge(mergeGroups);

const restrict = (selectors, message) => ({
  meta: { type: "problem", schema: [] },
  create(context) {
    return Object.fromEntries(
      selectors.map((selector) => [
        selector,
        (node) => context.report({ node, message }),
      ]),
    );
  },
});

const styleCandidateRule = (matches, messageFor) => ({
  meta: { type: "problem", schema: [] },
  create(context) {
    return visitStyleSinks(context, (candidates) => {
      for (const candidate of candidates) {
        if (!matches(candidate)) continue;
        context.report({
          node: candidate.node,
          loc: candidate.loc,
          message: messageFor(candidate),
        });
      }
    });
  },
});

const ARBITRARY_TIMING_UTILITY = /^(?:delay|duration|ease)-(?:\[|\()/;
const ARBITRARY_TIMING_PROPERTY =
  /^\[(?:animation|transition)-(?:delay|duration|timing-function):/;

const noArbitraryTiming = styleCandidateRule(
  (candidate) =>
    ARBITRARY_TIMING_UTILITY.test(candidate.utility) ||
    ARBITRARY_TIMING_PROPERTY.test(candidate.utility),
  (candidate) =>
    `Move animation timing out of the class list (${candidate.raw}): use the built-in duration/delay utilities, or a named animation class in src/app/globals.css that owns the timing.`,
);

const ARBITRARY_BORDER_WIDTH_UTILITY = /^(?:border(?:-[trblxyse])?|divide-[xy])-\[(?:length:)?-?\d/;
const ARBITRARY_BORDER_WIDTH_PROPERTY = /^\[border-[a-z-]*width:/;

const noArbitraryBorderWidth = styleCandidateRule(
  (candidate) =>
    ARBITRARY_BORDER_WIDTH_UTILITY.test(candidate.utility) ||
    ARBITRARY_BORDER_WIDTH_PROPERTY.test(candidate.utility),
  (candidate) =>
    `Use the border width scale instead of ${candidate.raw}: border, border-0, border-2 and friends, whose tokens live in src/app/globals.css.`,
);

const ARBITRARY_LAYER_UTILITY = /^z-(?:\[|\()/;
const ARBITRARY_LAYER_PROPERTY = /^\[z-index:/;

const noArbitraryLayer = styleCandidateRule(
  (candidate) =>
    ARBITRARY_LAYER_UTILITY.test(candidate.utility) ||
    ARBITRARY_LAYER_PROPERTY.test(candidate.utility),
  (candidate) =>
    `Use a named stacking layer instead of ${candidate.raw}: declare --layer-<name> and a z-<name> @utility in src/app/globals.css, and reuse the stock z-* scale otherwise.`,
);

const noImportantUtility = styleCandidateRule(
  (candidate) => candidate.important,
  (candidate) =>
    `Drop the ! from ${candidate.raw} and fix the cascade or ownership instead of forcing it: source order, specificity, or the owning recipe in src/app/globals.css must decide the winner.`,
);

const OVERLAY_OWNER_FILES = [
  "src/components/ui/dialog.tsx",
  "src/components/ui/confirmation-dialog.tsx",
  "src/components/ui/sheet.tsx",
  "src/components/ui/popover.tsx",
  "src/components/ui/spotlight-dialog.tsx",
];

function isCoveringViewport(utilities) {
  return (
    utilities.has("inset-0") ||
    (utilities.has("inset-x-0") && utilities.has("inset-y-0")) ||
    (utilities.has("top-0") &&
      utilities.has("bottom-0") &&
      ((utilities.has("left-0") && utilities.has("right-0")) ||
        (utilities.has("start-0") && utilities.has("end-0"))))
  );
}

const noManualOverlay = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    if (OVERLAY_OWNER_FILES.some((owner) => filename.endsWith(owner))) return {};
    const sinkListeners = visitStyleSinks(context, (candidates, node) => {
      const utilities = new Set(candidates.map((candidate) => candidate.utility));
      if (!utilities.has("fixed") || !isCoveringViewport(utilities)) return;
      context.report({
        node,
        message:
          "Hand-built overlay: fixed plus a covering inset is a modal surface. Render Dialog/DialogContent from src/components/ui/dialog.tsx (SpotlightDialog for spotlight masks) so portal, focus trapping and dismissal have one owner.",
      });
    });
    return {
      ...sinkListeners,
      JSXAttribute(node) {
        sinkListeners.JSXAttribute?.(node);
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "role") return;
        const value = node.value?.type === "Literal" ? node.value.value : null;
        if (value !== "dialog" && value !== "alertdialog") return;
        context.report({
          node,
          message:
            'role="dialog" re-implements dialog semantics. Use the ui Dialog primitives; only dialog.tsx, confirmation-dialog.tsx, sheet.tsx, popover.tsx and spotlight-dialog.tsx own that role.',
        });
      },
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "dialog") return;
        context.report({
          node,
          message:
            "The native dialog element bypasses the shared primitives. Render Dialog/DialogContent from src/components/ui/dialog.tsx instead.",
        });
      },
    };
  },
};

function isStaticAttributeValue(node, value) {
  if (node.value?.type === "Literal") return node.value.value === value;
  return node.value?.type === "JSXExpressionContainer" && node.value.expression.type === "Literal" && node.value.expression.value === value;
}

const BASE_UI_SWITCH_SOURCE = /^@base-ui\x2F.*(?:\x2F|)switch(?:\x2F.*)?$/;
const SWITCH_OWNER_FILE = "src/components/ui/switch.tsx";

const noManualSwitch = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    if (filename.endsWith(SWITCH_OWNER_FILE)) return {};
    return {
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "role") return;
        if (!isStaticAttributeValue(node, "switch")) return;
        context.report({
          node,
          message:
            'role="switch" re-implements switch semantics. Use the Switch primitive from src/components/ui/switch.tsx (appearance="row" renders a full-width row); only that file owns Base UI Switch.',
        });
      },
      ImportDeclaration(node) {
        if (!BASE_UI_SWITCH_SOURCE.test(node.source.value)) return;
        context.report({
          node,
          message:
            'Base UI Switch is owned by src/components/ui/switch.tsx. Import { Switch } from "@/components/ui/switch" (appearance="row" renders a full-width row) instead of the raw library path.',
        });
      },
    };
  },
};

const BASE_UI_TABS_SOURCE = /^@base-ui\x2F.*(?:\x2F|)tabs(?:\x2F.*)?$/;

const noManualTabs = {
  meta: { type: "problem", schema: [] },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "role") return;
        if (!isStaticAttributeValue(node, "tablist") && !isStaticAttributeValue(node, "tab")) return;
        context.report({
          node,
          message:
            'role="tablist"/"tab" re-implements tab semantics. A filter over one list is a radio group: use OptionGroup/Option from src/components/ui/option-group.tsx; no shared Tabs owner exists yet.',
        });
      },
      ImportDeclaration(node) {
        if (!BASE_UI_TABS_SOURCE.test(node.source.value)) return;
        context.report({
          node,
          message:
            "Base UI Tabs has no owner wrapper yet. Use OptionGroup/Option from src/components/ui/option-group.tsx for selections, or create a src/components/ui owner before importing the library path.",
        });
      },
    };
  },
};

function candidateIdentity(candidate) {
  const prefix = candidate.variants.length ? `${[...candidate.variants].sort().join(":")}:` : "";
  const token = `${prefix}${candidate.utility}${candidate.alpha ? `/${candidate.alpha}` : ""}`;
  return candidate.important ? `!${token}` : token;
}

function countBy(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

const noConflictingUtilities = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const sinks = new Map();

    const reportConflict = (candidate, killerRaw) => {
      const message =
        killerRaw === candidate.raw
          ? `Duplicate utility ${candidate.raw} in one class list; keep one.`
          : `Two utilities compete for the same slot: ${candidate.raw} and ${killerRaw} are both present; keep only the one you want.`;
      context.report({ node: candidate.node, loc: candidate.loc, message });
    };

    return {
      ...visitStyleSinks(context, (candidates, node) => {
        const groups = sinks.get(node) ?? [];
        groups.push(candidates);
        sinks.set(node, groups);
      }),
      "Program:exit"() {
        for (const groups of sinks.values()) {
          const duplicateIdentities = new Set();
          for (const candidates of groups) {
            const seen = new Map();
            for (const candidate of candidates) {
              if (candidate.dynamic) continue;
              const identity = candidateIdentity(candidate);
              const previous = seen.get(identity);
              if (
                previous &&
                previous.originId !== null &&
                previous.originId === candidate.originId
              ) {
                duplicateIdentities.add(identity);
                reportConflict(candidate, previous.raw);
              } else if (!previous) {
                seen.set(identity, candidate);
              }
            }
          }
          const appeared = new Map();
          const survived = new Set();
          for (const candidates of groups) {
            const statics = candidates.filter((candidate) => !candidate.dynamic);
            if (statics.length < 2) {
              for (const candidate of statics) survived.add(candidateIdentity(candidate));
              continue;
            }
            const kept = countBy(
              configuredTwMerge(statics.map((candidate) => candidate.raw).join(" "))
                .split(/\s+/)
                .filter(Boolean),
            );
            for (const candidate of statics) {
              const identity = candidateIdentity(candidate);
              appeared.set(identity, candidate);
              const remaining = kept.get(candidate.raw) ?? 0;
              if (remaining > 0) {
                kept.set(candidate.raw, remaining - 1);
                survived.add(identity);
              }
            }
          }
          for (const [identity, candidate] of appeared) {
            if (survived.has(identity) || duplicateIdentities.has(identity)) continue;
            if (candidate.origin !== "literal") continue;
            const killer = killerOf(candidate, groups);
            if (killer === null) continue;
            reportConflict(candidate, killer.raw);
          }
        }
      },
    };
  },
};

function killerOf(dead, groups) {
  for (const candidates of groups) {
    const statics = candidates.filter((candidate) => !candidate.dynamic);
    for (const candidate of statics) {
      if (candidate.raw === dead.raw) continue;
      if (candidate.origin !== "literal") continue;
      if (configuredTwMerge(`${dead.raw} ${candidate.raw}`) === candidate.raw) return candidate;
    }
  }
  return null;
}

const noEslintDisable = {
  meta: { type: "problem", schema: [] },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (/^\s*eslint-disable/.test(comment.value)) {
            context.report({
              loc: comment.loc,
              message:
                "Never silence lint (AGENTS.md, Reviewability Rules). Fix the code the rule flags; if the rule is wrong for this project, change eslint.config.mjs.",
            });
          }
        }
      },
    };
  },
};

export const dividimos = {
  rules: {
    "no-eslint-disable": noEslintDisable,
    "no-arbitrary-timing": noArbitraryTiming,
    "no-arbitrary-border-width": noArbitraryBorderWidth,
    "no-conflicting-utilities": noConflictingUtilities,
    "no-arbitrary-layer": noArbitraryLayer,
    "no-important-utility": noImportantUtility,
    "no-manual-overlay": noManualOverlay,
    "no-manual-switch": noManualSwitch,
    "no-manual-tabs": noManualTabs,
    "no-direct-auth-flows": restrict(
      [
        "MemberExpression[property.name=/^(signInWithPassword|signUp|signInWithOtp|resetPasswordForEmail|mfa)$/]",
      ],
      "Auth is Google, plus Sign in with Apple on iOS (AGENTS.md, Product Constraints). Delete the password, OTP, reset, or MFA call.",
    ),
    "no-fuzzy-search": restrict(
      [
        "MemberExpression[property.name=/^(ilike|iLike|like|textSearch|imatch)$/]",
        "Literal[value=/\\.(ilike|like|imatch)\\./]",
        "TemplateElement[value.raw=/\\.(ilike|like|imatch)\\./]",
      ],
      "Users are discovered by exact @handle only (AGENTS.md, Product Constraints). Replace the fuzzy query with an equality filter on handle.",
    ),
    "no-zoom-lock": restrict(
      [
        "Property[key.name=/^(maximumScale|userScalable)$/]",
        "Literal[value=/user-scalable|maximum-scale/]",
        "TemplateElement[value.raw=/user-scalable|maximum-scale/]",
      ],
      "Never block pinch zoom (AGENTS.md, Mobile surfaces). Delete maximumScale, userScalable, and any user-scalable or maximum-scale viewport directive.",
    ),
    "no-container-class": restrict(
      ["ClassDeclaration:not([superClass])"],
      "Do not create container classes just to group functions (WRITING_TYPESCRIPT.md, Modules). Export plain functions from a named module.",
    ),
    "no-fee-division": restrict(
      [
        'BinaryExpression[operator="/"][right.value=10000]',
        'BinaryExpression[operator="/"][right.bigint="10000"]',
      ],
      "Basis-point fee math has one owner (AGENTS.md, Backend / Data Rules). Call the fee helper in src/lib/expense-money.ts instead of dividing by 10_000.",
    ),
    "no-cap-literal": restrict(
      ["Literal[value=99999999]", 'Literal[bigint="99999999"]'],
      "The per-expense cap has one owner (AGENTS.md, Backend / Data Rules). Import MAX_EXPENSE_CENTS from src/lib/expense-money.ts instead of repeating 99_999_999.",
    ),
    "no-float-money": restrict(
      [
        "CallExpression[callee.property.name=/^(toFixed|parseFloat)$/]",
        'CallExpression[callee.name="parseFloat"]',
        'CallExpression[callee.object.name="Math"][callee.property.name="round"]',
        "Identifier[name=/EPSILON|TOLERANCE/]",
      ],
      "Money is integer centavos (AGENTS.md, Product Constraints). Keep this module's arithmetic integer: parse and round through the helpers in src/lib/expense-money.ts instead of toFixed, parseFloat, Math.round, or EPSILON/TOLERANCE constants.",
    ),
    "no-onauth-subscription": restrict(
      ['Identifier[name="onAuthStateChange"]'],
      "Auth events route through attachAuthListener in src/lib/sync/auth.ts (AGENTS.md, Backend / Data Rules). Remove this onAuthStateChange subscription and rely on that listener.",
    ),
    "no-visual-viewport": restrict(
      ['Identifier[name="visualViewport"]'],
      "useAppViewport owns visual-viewport geometry (AGENTS.md, Mobile surfaces). Read the --app-viewport-* CSS variables or call useAppViewport from src/hooks/use-app-viewport.ts.",
    ),
    "no-pull-gesture": restrict(
      ['ImportSpecifier[imported.name="usePullGesture"]'],
      "usePullGesture is allowlisted to the app shell and PullReveal (AGENTS.md, Mobile surfaces). Render PullReveal instead of recognizing pull gestures in this file.",
    ),
    "no-raw-color": restrict(
      [
        'Literal[value=/\\[[^\\]]*(?:\\x23[0-9a-fA-F]{3}|rgba?\\(|hsla?\\(|oklch\\()/]',
        'TemplateElement[value.raw=/\\[[^\\]]*(?:\\x23[0-9a-fA-F]{3}|rgba?\\(|hsla?\\(|oklch\\()/]',
        "Property[key.name=/^(color|background|backgroundColor|borderColor|fill|stroke)$/] > Literal[value=/^(\\x23|rgba?\\(|hsla?\\(|oklch\\()/]",
      ],
      "Use design-system tokens, not raw colors (AGENTS.md, Frontend Rules). Replace this color with a token from src/app/globals.css, or list brand-mandated files in brandColorFiles in eslint.config.mjs.",
    ),
    "no-crypto-client": restrict(
      ["ImportDeclaration[source.value=/(^|\\x2F)crypto$/]"],
      "src/lib/crypto.ts holds server-only Apple and push secrets (AGENTS.md, Frontend Rules). Move this call into an API route or src/lib/push/ and pass only the result to the client.",
    ),
    "proxy-owner": restrict(
      ["ImportDeclaration[source.value=/(^|\\x2F)supabase\\x2Fmiddleware$/]"],
      "The Supabase middleware is wired only in src/proxy.ts (AGENTS.md, Frontend Rules). Move this session logic into src/proxy.ts.",
    ),
    "proxy-shape": restrict(
      [
        'Program:not(:has(ExportNamedDeclaration > FunctionDeclaration[id.name="proxy"][async=true]))',
        "ExportDefaultDeclaration",
      ],
      "Keep the Supabase proxy as export async function proxy() in src/proxy.ts (AGENTS.md, Frontend Rules). Remove default exports and match that signature.",
    ),
    "no-barrel": restrict(
      ["ExportAllDeclaration", "ExportNamedDeclaration[source]"],
      "Avoid barrel files (WRITING_TYPESCRIPT.md, Modules). Delete this re-export and import from the defining module.",
    ),
    "no-supabase-outside-sync": restrict(
      [
        "ImportDeclaration[source.value=/^@supabase\\x2F/]",
        "ImportDeclaration[source.value=/(^|\\x2F)supabase\\x2F(client|server|admin|middleware)$/]",
        "ImportExpression[source.value=/^@supabase\\x2F/]",
        "ImportExpression[source.value=/(^|\\x2F)supabase\\x2F(client|server|admin|middleware)$/]",
        'ImportSpecifier[imported.name="getSupabase"]',
      ],
      "Screens never call Supabase (AGENTS.md, Frontend Rules). Move the read or write into src/lib/sync/ and read the result from the store.",
    ),
    "no-default-export": restrict(
      ["ExportDefaultDeclaration"],
      "Use a named export (WRITING_TYPESCRIPT.md, Modules). Default exports are reserved for Next.js file conventions; rename the export and update its importers.",
    ),
    "no-non-null-assertion": restrict(
      ["TSNonNullExpression"],
      "Do not silence errors with ! (WRITING_TYPESCRIPT.md, Nullability). Narrow the value with a check, or throw a named error when it is absent.",
    ),
    "editable-text-16px": restrict(
      [
        'JSXOpeningElement[name.name=/^(input|textarea)$/]:not(:has(JSXAttribute[name.name="type"] > Literal[value=/^(checkbox|radio|range|file|hidden|color|submit|button|reset|image)$/])):not(:has(JSXAttribute[name.name="className"] Literal[value=/(^|\\s)text-base(\\s|$)/])):not(:has(JSXAttribute[name.name="className"] TemplateElement[value.raw=/(^|\\s)text-base(\\s|$)/]))',
        'JSXOpeningElement[name.name=/^(input|textarea|Input|Textarea|CurrencyInput)$/] > JSXAttribute[name.name="className"] Literal[value=/(^|\\s)(sm|md|lg|xl|2xl):text-(xs|sm)(\\s|$)/]',
        'JSXOpeningElement[name.name=/^(input|textarea|Input|Textarea|CurrencyInput)$/] > JSXAttribute[name.name="className"] TemplateElement[value.raw=/(^|\\s)(sm|md|lg|xl|2xl):text-(xs|sm)(\\s|$)/]',
      ],
      "Editable text is 16px on any device with touch input (AGENTS.md, Mobile surfaces). Use text-base fine-only:text-sm; a width breakpoint must not shrink it.",
    ),
    "no-range-input-classes": restrict(
      [
        'JSXOpeningElement[name.name="input"]:has(JSXAttribute[name.name="type"] > Literal[value="range"]):has(JSXAttribute[name.name="className"])',
      ],
      "Range inputs take their styling from globals.css, not classes (AGENTS.md, Frontend Rules). Move these classes into an input[type=range] rule there, or select the input with a data attribute.",
    ),
  },
};
