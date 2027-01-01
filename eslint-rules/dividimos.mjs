import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { extendTailwindMerge } from "tailwind-merge";
import { analyzeProgram, resolveStaticBranches, unwrapTs, visitStyleSinks } from "./style-candidates.mjs";
import { dynamicNeedsLoading, noGenericSpinner, noManualSkeleton, syncActionNeedsPending } from "./loading-states.mjs";

const mergeGroups = JSON.parse(
  readFileSync(new URL("../src/shared/ui/merge-groups.json", import.meta.url), "utf8"),
);
// The same slot contract src/shared/ui/cn.ts cn() uses (src/shared/ui/merge-groups.json).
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

const objectWithKeys = (...keys) =>
  `ObjectExpression${keys.map((key) => `:has(> Property[key.name="${key}"])`).join("")}`;

const mocksOf = (module, rest) =>
  ["arguments.0.value", "arguments.0.source.value"].map(
    (specifier) =>
      `CallExpression[callee.object.name="vi"][callee.property.name=/^(mock|doMock)$/][${specifier}=${module}]${rest}`,
  );

const locationKey = (candidate) =>
  `${candidate.loc.start.line}:${candidate.loc.start.column}:${candidate.raw}`;

const styleCandidateRule = (matches, messageFor) => ({
  meta: { type: "problem", schema: [] },
  create(context) {
    const reported = new Set();
    return visitStyleSinks(context, (candidates) => {
      for (const candidate of candidates) {
        if (!matches(candidate)) continue;
        const key = locationKey(candidate);
        if (reported.has(key)) continue;
        reported.add(key);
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

const ARBITRARY_TYPE_UTILITY =
  /^(?:text-\[(?:length:|-?[\d.]|clamp\(|min\(|max\(|calc\()|text-\(length:|(?:leading|tracking)-[[(]|font-[[(](?!\d))/;
const ARBITRARY_TYPE_PROPERTY = /^\[(?:font-size|font-family|line-height|letter-spacing):/;

const noArbitraryType = styleCandidateRule(
  (candidate) =>
    ARBITRARY_TYPE_UTILITY.test(candidate.utility) ||
    ARBITRARY_TYPE_PROPERTY.test(candidate.utility),
  (candidate) =>
    `Use a named type role instead of ${candidate.raw}: a --text-*/--font-* token in src/app/globals.css, or the owning text recipe's stylesheet for leading and tracking.`,
);

const ARBITRARY_RADIUS_UTILITY = /^rounded(?:-[a-z]+)?-[[(]/;
const ARBITRARY_RADIUS_PROPERTY = /^\[border(?:-[a-z]+)*-radius:/;

const noArbitraryRadius = styleCandidateRule(
  (candidate) =>
    ARBITRARY_RADIUS_UTILITY.test(candidate.utility) ||
    ARBITRARY_RADIUS_PROPERTY.test(candidate.utility),
  (candidate) =>
    `Use a named radius instead of ${candidate.raw}: rounded-tight/control/panel or another --radius-* token in src/app/globals.css (the stock rounded-sm/md/lg derive from --radius).`,
);

const FILL_TONE_TEXT_UTILITY = /^text-(primary|success|warning)(?:\/|$)/;

const noFillToneText = styleCandidateRule(
  (candidate) => FILL_TONE_TEXT_UTILITY.test(candidate.utility),
  (candidate) =>
    `${candidate.raw} is a fill color, too pale to read as text or as an icon on a card. Use its text tone, such as text-primary-text, and keep the fill for backgrounds and borders.`,
);

const ARBITRARY_SHADOW_UTILITY = /^(?:shadow|drop-shadow|inset-shadow)-[[(]/;
const ARBITRARY_SHADOW_PROPERTY = /^\[(?:box-shadow:|filter:[^\]]*drop-shadow)/;

const noArbitraryShadow = styleCandidateRule(
  (candidate) =>
    ARBITRARY_SHADOW_UTILITY.test(candidate.utility) ||
    ARBITRARY_SHADOW_PROPERTY.test(candidate.utility),
  (candidate) =>
    `Use a named shadow instead of ${candidate.raw}: add a --shadow-<name> token to @theme inline in src/app/globals.css with the exact value.`,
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

// A raw CSS color used as paint: standard named colors, 3/4/6/8-digit hex and
// the color functions, wherever they appear — including nested inside
// gradients, mixes and var() fallbacks. URL contents, quoted strings and
// non-color words are never parsed, so url(#fragment), path data and prose
// stay untouched; none/transparent/currentColor and pure var() refs are legal.
const CSS_NAMED_COLORS = new Set([
  "aliceblue", "antiquewhite", "aqua", "aquamarine", "azure", "beige", "bisque", "black",
  "blanchedalmond", "blue", "blueviolet", "brown", "burlywood", "cadetblue", "chartreuse",
  "chocolate", "coral", "cornflowerblue", "cornsilk", "crimson", "cyan", "darkblue",
  "darkcyan", "darkgoldenrod", "darkgray", "darkgreen", "darkgrey", "darkkhaki",
  "darkmagenta", "darkolivegreen", "darkorange", "darkorchid", "darkred", "darksalmon",
  "darkseagreen", "darkslateblue", "darkslategray", "darkslategrey", "darkturquoise",
  "darkviolet", "deeppink", "deepskyblue", "dimgray", "dimgrey", "dodgerblue", "firebrick",
  "floralwhite", "forestgreen", "fuchsia", "gainsboro", "ghostwhite", "gold", "goldenrod",
  "gray", "green", "greenyellow", "grey", "honeydew", "hotpink", "indianred", "indigo",
  "ivory", "khaki", "lavender", "lavenderblush", "lawngreen", "lemonchiffon", "lightblue",
  "lightcoral", "lightcyan", "lightgoldenrodyellow", "lightgray", "lightgreen", "lightgrey",
  "lightpink", "lightsalmon", "lightseagreen", "lightskyblue", "lightslategray",
  "lightslategrey", "lightsteelblue", "lightyellow", "lime", "limegreen", "linen",
  "magenta", "maroon", "mediumaquamarine", "mediumblue", "mediumorchid", "mediumpurple",
  "mediumseagreen", "mediumslateblue", "mediumspringgreen", "mediumturquoise",
  "mediumvioletred", "midnightblue", "mintcream", "mistyrose", "moccasin", "navajowhite",
  "navy", "oldlace", "olive", "olivedrab", "orange", "orangered", "orchid",
  "palegoldenrod", "palegreen", "paleturquoise", "palevioletred", "papayawhip",
  "peachpuff", "peru", "pink", "plum", "powderblue", "purple", "rebeccapurple", "red",
  "rosybrown", "royalblue", "saddlebrown", "salmon", "sandybrown", "seagreen", "seashell",
  "sienna", "silver", "skyblue", "slateblue", "slategray", "slategrey", "snow",
  "springgreen", "steelblue", "tan", "teal", "thistle", "tomato", "turquoise", "violet",
  "wheat", "white", "whitesmoke", "yellow", "yellowgreen",
]);

const PAINT_FUNCTIONS = new Set([
  "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color",
]);

const RAW_COLOR_MESSAGE =
  "use a named token from src/app/globals.css or a scoped CSS variable on the owning surface, referenced with var().";

function skipQuoted(text, start) {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === "\\") {
      i += 2;
      continue;
    }
    if (text[i] === quote) return i + 1;
    i += 1;
  }
  return i;
}

function skipBalancedParens(text, open) {
  let depth = 0;
  let i = open;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    } else if (ch === '"' || ch === "'") i = skipQuoted(text, i) - 1;
    i += 1;
  }
  return i;
}

// url() may carry a paint server or a fragment id; its contents are never a
// palette. Quoted payloads can hold unbalanced parens, so quotes close first.
function skipUrlContents(text, open) {
  let i = open + 1;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  if (text[i] === '"' || text[i] === "'") i = skipQuoted(text, i);
  return skipBalancedParens(text, i - 1);
}

function functionOpenParen(text, afterWord) {
  const match = /^\s*\(/.exec(text.slice(afterWord));
  if (!match) return -1;
  return afterWord + match.index + match[0].length - 1;
}

// Locates every raw paint occurrence in a value. Scanning is linear, so paints
// nested in gradients, color-mix() and var() fallbacks surface too; a paint
// function is reported once and its arguments are consumed with it.
function findRawPaints(text) {
  const hits = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "#") {
      let j = i + 1;
      while (j < text.length && /[0-9a-fA-F]/.test(text[j])) j += 1;
      const digits = j - i - 1;
      if (digits === 3 || digits === 4 || digits === 6 || digits === 8) {
        hits.push({ text: text.slice(i, j), start: i, word: null });
      }
      i = j;
      continue;
    }
    if (/[a-zA-Z-]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[a-zA-Z0-9-]/.test(text[j])) j += 1;
      const word = text.slice(i, j).toLowerCase();
      if (PAINT_FUNCTIONS.has(word)) {
        const open = functionOpenParen(text, j);
        if (open !== -1) {
          const end = skipBalancedParens(text, open);
          hits.push({ text: text.slice(i, end), start: i, word: null });
          i = end;
          continue;
        }
      } else if (word === "url") {
        const open = functionOpenParen(text, j);
        if (open !== -1) {
          i = skipUrlContents(text, open);
          continue;
        }
      } else if (CSS_NAMED_COLORS.has(word)) {
        hits.push({ text: text.slice(i, j), start: i, word });
      }
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipQuoted(text, i);
      continue;
    }
    i += 1;
  }
  return hits;
}

function staticPaintBranches(node, sourceCode) {
  const branches = resolveStaticBranches(node, sourceCode);
  return branches ?? [];
}

// The luminance-encoded paints of a <mask> subtree are legal: an ancestor is
// either the mask's own JSXOpeningElement (its attributes) or a JSXElement
// whose openingElement is the mask (its children — the ESTree parent chain
// skips the opening element of enclosing elements).
function isInsideMaskElement(context, node) {
  const sourceCode = context.sourceCode ?? context.getSourceCode();
  for (const ancestor of sourceCode.getAncestors(node)) {
    if (ancestor.type === "JSXOpeningElement") {
      if (ancestor.name.type === "JSXIdentifier" && ancestor.name.name.toLowerCase() === "mask") {
        return true;
      }
      continue;
    }
    if (ancestor.type !== "JSXElement") continue;
    const name = ancestor.openingElement?.name;
    if (name?.type === "JSXIdentifier" && name.name.toLowerCase() === "mask") return true;
  }
  return false;
}

const PAINT_ATTRIBUTE_NAMES = new Set([
  "fill", "stroke", "stopColor", "floodColor", "lightingColor", "color",
  "backgroundColor", "borderColor", "outlineColor", "textDecorationColor", "caretColor",
  "borderTopColor", "borderBottomColor", "borderLeftColor", "borderRightColor",
  "borderBlockColor", "borderBlockStartColor", "borderBlockEndColor",
  "borderInlineColor", "borderInlineStartColor", "borderInlineEndColor",
]);
const PAINT_PROPERTY_NAMES = new Set([...PAINT_ATTRIBUTE_NAMES, "background", "border"]);

const RAW_PAINT_PAYLOAD = /^(?:bg|text|border(?:-[trblxyse]+)?|divide|ring|outline|decoration|fill|stroke|from|via|to)-\[(.*)\]$/;

const noRawColor = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();

    const reportPaintParts = (node, messageFor) => {
      for (const parts of staticPaintBranches(node, sourceCode)) {
        for (const part of parts) {
          if (part.start < 0 || !part.text) continue;
          for (const hit of findRawPaints(part.text)) {
            if (
              (hit.word === "white" || hit.word === "black") &&
              isInsideMaskElement(context, part.node)
            ) {
              continue;
            }
            const start = part.start + hit.start;
            context.report({
              loc: {
                start: sourceCode.getLocFromIndex(start),
                end: sourceCode.getLocFromIndex(start + hit.text.length),
              },
              message: messageFor(hit.text),
            });
          }
        }
      }
    };

    const sinkListeners = visitStyleSinks(context, (candidates) => {
      for (const candidate of candidates) {
        const payload = RAW_PAINT_PAYLOAD.exec(candidate.utility);
        if (!payload) continue;
        const paints = findRawPaints(payload[1]);
        if (paints.length === 0) continue;
        context.report({
          node: candidate.node,
          loc: candidate.loc,
          message: `Raw color ${paints.map((paint) => paint.text).join(", ")} in ${candidate.raw}: ${RAW_COLOR_MESSAGE}`,
        });
      }
    });

    return {
      ...sinkListeners,
      JSXAttribute(node) {
        sinkListeners.JSXAttribute?.(node);
        if (node.name.type !== "JSXIdentifier") return;
        if (!PAINT_ATTRIBUTE_NAMES.has(node.name.name) || !node.value) return;
        const expression =
          node.value.type === "Literal"
            ? node.value
            : node.value.type === "JSXExpressionContainer"
              ? node.value.expression
              : null;
        if (!expression || expression.type === "JSXEmptyExpression") return;
        reportPaintParts(
          expression,
          (raw) => `Raw color ${raw} in the ${node.name.name} attribute: ${RAW_COLOR_MESSAGE}`,
        );
      },
      Property(node) {
        sinkListeners.Property?.(node);
        const key =
          node.key.type === "Identifier"
            ? node.key.name
            : node.key.type === "Literal" && typeof node.key.value === "string"
              ? node.key.value
              : null;
        if (key === null || !PAINT_PROPERTY_NAMES.has(key)) return;
        if (node.computed && node.key.type !== "Literal") return;
        reportPaintParts(
          node.value,
          (raw) => `Raw color ${raw} in the ${key} style property: ${RAW_COLOR_MESSAGE}`,
        );
      },
    };
  },
};

// Stock Tailwind palette utilities behind a color-family utility. A custom
// token that merely contains a palette word (text-primary-foreground,
// bg-paper) and the whitespace/grayscale utilities never match.
export const DEFAULT_PALETTE_UTILITY = new RegExp(
  "^(?:bg|text|border(?:-[trblxyse]+)?|divide(?:-[xy])?|ring|ring-offset|outline|decoration|shadow|inset-shadow|drop-shadow|fill|stroke|from|via|to|accent|caret|placeholder)-(?:black|white|(?:amber|blue|cyan|emerald|fuchsia|gray|green|indigo|lime|neutral|orange|pink|purple|red|rose|sky|slate|stone|teal|violet|yellow|zinc)-\\d{2,4})$",
);

const noDefaultPalette = styleCandidateRule(
  (candidate) => DEFAULT_PALETTE_UTILITY.test(candidate.utility),
  (candidate) =>
    `Stock palette color ${candidate.raw}: name the role in src/app/globals.css (--color-<role>) and use the named utility instead.`,
);

const OVERLAY_OWNER_FILES = [
  "src/shared/ui/dialog.tsx",
  "src/shared/ui/confirmation-dialog.tsx",
  "src/shared/ui/popover.tsx",
  "src/shared/ui/spotlight-dialog.tsx",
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
          "Hand-built overlay: fixed plus a covering inset is a modal surface. Render Dialog/DialogContent from src/shared/ui/dialog.tsx (SpotlightDialog for spotlight masks) so portal, focus trapping and dismissal have one owner.",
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
            'role="dialog" re-implements dialog semantics. Use the ui Dialog primitives; only dialog.tsx, confirmation-dialog.tsx, popover.tsx and spotlight-dialog.tsx own that role.',
        });
      },
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "dialog") return;
        context.report({
          node,
          message:
            "The native dialog element bypasses the shared primitives. Render Dialog/DialogContent from src/shared/ui/dialog.tsx instead.",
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
const SWITCH_OWNER_FILE = "src/shared/ui/switch.tsx";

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
            'role="switch" re-implements switch semantics. Use the Switch primitive from src/shared/ui/switch.tsx (appearance="row" renders a full-width row); only that file owns Base UI Switch.',
        });
      },
      ImportDeclaration(node) {
        if (!BASE_UI_SWITCH_SOURCE.test(node.source.value)) return;
        context.report({
          node,
          message:
            'Base UI Switch is owned by src/shared/ui/switch.tsx. Import { Switch } from "@/shared/ui/switch" (appearance="row" renders a full-width row) instead of the raw library path.',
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
            'role="tablist"/"tab" re-implements tab semantics. A filter over one list is a radio group: use OptionGroup/Option from src/shared/ui/option-group.tsx; no shared Tabs owner exists yet.',
        });
      },
      ImportDeclaration(node) {
        if (!BASE_UI_TABS_SOURCE.test(node.source.value)) return;
        context.report({
          node,
          message:
            "Base UI Tabs has no owner wrapper yet. Use OptionGroup/Option from src/shared/ui/option-group.tsx for selections, or create a src/shared/ui owner before importing the library path.",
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
    const mergedSinks = new Set();
    const reported = new Set();

    const reportConflict = (candidate, killerRaw) => {
      const key = locationKey(candidate);
      if (reported.has(key)) return;
      reported.add(key);
      const message =
        killerRaw === candidate.raw
          ? `Duplicate utility ${candidate.raw} in one class list; keep one.`
          : `Two utilities compete for the same slot: ${candidate.raw} and ${killerRaw} are both present; keep only the one you want.`;
      context.report({ node: candidate.node, loc: candidate.loc, message });
    };

    return {
      ...visitStyleSinks(context, (candidates, node, merged) => {
        const groups = sinks.get(node) ?? [];
        groups.push(candidates);
        sinks.set(node, groups);
        if (merged) mergedSinks.add(node);
      }),
      "Program:exit"() {
        for (const [sink, groups] of sinks) {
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
            if (!mergedSinks.has(sink) && !isExclusivePair(candidate, killer)) continue;
            reportConflict(candidate, killer.raw);
          }
        }
      },
    };
  },
};

// Outside cn/twMerge nothing deletes classes: the cascade decides. A pair is
// a certain conflict there only when each utility overrides the other in
// either order (w-4 w-6); a shorthand plus a longhand (p-4 px-2) is a partial
// override that still renders both.
function isExclusivePair(first, second) {
  return configuredTwMerge(`${second.raw} ${first.raw}`) === first.raw;
}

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

// A CSS constant: string/number literal, no-substitution template, unary
// signed number, or a conditional whose leaves are constants. Same-file const
// definitions are followed; imports, reassigned names and anything else stay
// dynamic, so measured, motion-driven and state-derived values stay legal.
function isStaticCssValue(node, analysis, seen = new Set()) {
  const unwrapped = unwrapTs(node);
  if (unwrapped.type === "Literal") {
    return typeof unwrapped.value === "string" || typeof unwrapped.value === "number";
  }
  if (unwrapped.type === "TemplateLiteral") return unwrapped.expressions.length === 0;
  if (
    unwrapped.type === "UnaryExpression" &&
    (unwrapped.operator === "-" || unwrapped.operator === "+") &&
    unwrapped.argument.type === "Literal" &&
    typeof unwrapped.argument.value === "number"
  ) {
    return true;
  }
  if (unwrapped.type === "ConditionalExpression") {
    return (
      isStaticCssValue(unwrapped.consequent, analysis, seen) &&
      isStaticCssValue(unwrapped.alternate, analysis, seen)
    );
  }
  if (unwrapped.type === "Identifier") {
    const name = unwrapped.name;
    if (name === "undefined") return false;
    if (analysis.dynamicNames.has(name) || analysis.tainted.has(name) || !analysis.consts.has(name)) {
      return false;
    }
    if (seen.has(name)) return false;
    seen.add(name);
    return isStaticCssValue(analysis.consts.get(name), analysis, seen);
  }
  return false;
}

// Object literals whose members certainly reach a style sink: the inline
// object, same-file const objects, spread const objects, and the object sides
// of conditionals. An `undefined`/`null` conditional leaf is an absent style,
// not a hole.
function styleObjectBranches(node, analysis, branches, seen = new Set()) {
  const unwrapped = unwrapTs(node);
  if (unwrapped.type === "ObjectExpression") {
    branches.add(unwrapped);
    for (const prop of unwrapped.properties) {
      if (prop.type === "SpreadElement") styleObjectBranches(prop.argument, analysis, branches, seen);
    }
    return;
  }
  if (unwrapped.type === "ConditionalExpression") {
    styleObjectBranches(unwrapped.consequent, analysis, branches, seen);
    styleObjectBranches(unwrapped.alternate, analysis, branches, seen);
    return;
  }
  if (unwrapped.type === "Identifier") {
    const name = unwrapped.name;
    if (name === "undefined") return;
    if (analysis.dynamicNames.has(name) || analysis.tainted.has(name) || !analysis.consts.has(name)) return;
    if (seen.has(name)) return;
    seen.add(name);
    styleObjectBranches(analysis.consts.get(name), analysis, branches, seen);
    return;
  }
  if (unwrapped.type === "Literal" && unwrapped.value === null) return;
}

const noStaticInlineStyle = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    const analysis = analyzeProgram(sourceCode.ast);
    return {
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "style") return;
        const expression =
          node.value?.type === "JSXExpressionContainer" ? node.value.expression : null;
        if (!expression || expression.type === "JSXEmptyExpression") return;
        const branches = new Set();
        styleObjectBranches(expression, analysis, branches);
        for (const object of branches) {
          for (const prop of object.properties) {
            if (prop.type !== "Property" || prop.kind !== "init") continue;
            if (prop.computed) continue;
            if (!isStaticCssValue(prop.value, analysis)) continue;
            context.report({
              node: prop,
              message: `Move the static ${prop.key.name ?? JSON.stringify(prop.key.value)}: ${sourceCode.getText(prop.value)} out of the style object: use a Tailwind utility, the owning recipe in a stylesheet or CSS module, or an SVG presentation attribute; style stays for measured, motion-driven and state-derived values.`,
            });
          }
        }
      },
    };
  },
};

// A static CSSOM payload: string/number literal or no-substitution template.
// Keys and values are checked syntactically — named constants (the runtime
// custom-property contracts) and computed values stay dynamic.
function isStaticCssomToken(node) {
  if (node.type === "Literal") {
    return typeof node.value === "string" || typeof node.value === "number";
  }
  if (node.type === "TemplateLiteral") return node.expressions.length === 0;
  return false;
}

function isStaticCssomKey(node) {
  return (
    (node.type === "Literal" && typeof node.value === "string") ||
    (node.type === "TemplateLiteral" && node.expressions.length === 0)
  );
}

// Matches `X.style` — the CSSStyleDeclaration member of any receiver.
function cssomStyleOwner(member) {
  if (member.type !== "MemberExpression") return null;
  if (member.computed) {
    return member.property.type === "Literal" && member.property.value === "style"
      ? member.object
      : null;
  }
  return member.property.type === "Identifier" && member.property.name === "style"
    ? member.object
    : null;
}

const CSSOM_WRITE_MESSAGE =
  "Static CSSOM style write: consumer-state styling belongs in classes, the owning recipe or data attributes; measured and computed values may write style dynamically.";

const noStaticCssomStyle = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    return {
      AssignmentExpression(node) {
        const target = unwrapTs(node.left);
        if (target.type !== "MemberExpression") return;
        if (!cssomStyleOwner(target.object)) return;
        if (target.computed ? !isStaticCssomKey(target.property) : target.property.type !== "Identifier") {
          return;
        }
        if (!isStaticCssomToken(node.right)) return;
        context.report({
          node,
          message: `Static value written to ${sourceCode.getText(target)}: ${CSSOM_WRITE_MESSAGE}`,
        });
      },
      CallExpression(node) {
        const callee = unwrapTs(node.callee);
        if (callee.type !== "MemberExpression" || callee.computed) return;
        if (callee.property.type !== "Identifier") return;
        if (!cssomStyleOwner(callee.object)) return;
        if (callee.property.name !== "setProperty") return;
        const [key, value] = node.arguments;
        if (!key || !value || key.type === "SpreadElement" || value.type === "SpreadElement") return;
        if (!isStaticCssomKey(key) || !isStaticCssomToken(value)) return;
        context.report({
          node,
          message: `${sourceCode.getText(callee)} with static arguments: ${CSSOM_WRITE_MESSAGE}`,
        });
      },
    };
  },
};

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

const CONTEXT_ORDER = [
  "shared/kernel",
  "shared/backend",
  "shared/device",
  "shared/ui",
  "people",
  "keys",
  "ledger",
  "notifications",
  "groups",
  "expenses",
  "settlements",
  "rooms",
  "conversations",
  "account",
  "shell",
  "marketing",
  "app",
];

function contextOf(path) {
  const [root, second] = path.split("/");
  return root === "shared" ? `shared/${second}` : root;
}

const importDirection = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const at = context.filename.replaceAll("\\", "/").lastIndexOf("/src/");
    const file = context.filename.replaceAll("\\", "/").slice(at + "/src/".length);
    const from = contextOf(file);

    const checkStore = (node, target, to) => {
      if (to.startsWith("shared/") || to === "store" || /-slice$/.test(target) || target.includes("/domain/")) return;
      context.report({
        node,
        message: `src/store builds the store from slices: import a context's *-slice or domain file here, not "${target}" (README.md, Estrutura).`,
      });
    };

    const check = (node, source) => {
      if (typeof source !== "string") return;
      const target = source.startsWith("@/") ? source.slice(2) : source.startsWith(".") ? posix.join(posix.dirname(file), source) : null;
      if (target === null) return;
      const to = contextOf(target);
      if (from === "store") {
        checkStore(node, target, to);
        return;
      }
      if (to === "store" && !/-slice\.ts$/.test(file) && !from.startsWith("shared/")) return;
      const fromRank = CONTEXT_ORDER.indexOf(from);
      const toRank = CONTEXT_ORDER.indexOf(to);
      if (fromRank === -1 || (toRank !== -1 && toRank <= fromRank)) return;
      context.report({
        node,
        message: `${from} may not import ${to}: a context imports only from the contexts before it in README.md, Estrutura. Move the shared part down, or take a function argument.`,
      });
    };

    return {
      ImportDeclaration: (node) => check(node, node.source.value),
      ExportNamedDeclaration: (node) => check(node, node.source?.value),
      ExportAllDeclaration: (node) => check(node, node.source.value),
      ImportExpression: (node) => check(node, node.source.value),
    };
  },
};

const LAYER_IMPORTS = {
  domain: ["domain", "shared/kernel"],
  infrastructure: ["domain", "infrastructure", "shared/kernel", "shared/backend", "shared/device"],
  server: ["domain", "infrastructure", "server", "shared/kernel", "shared/backend"],
  application: ["domain", "infrastructure", "application", "store", "shared/kernel", "shared/backend", "shared/device"],
  ui: ["domain", "infrastructure", "application", "ui", "store", "shared/kernel", "shared/backend", "shared/device", "shared/ui"],
};

function layerOf(path) {
  const [root, second] = path.split("/");
  if (root === "shared") return `shared/${second}`;
  return root === "store" ? "store" : second;
}

const layerDirection = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const filename = context.filename.replaceAll("\\", "/");
    const file = filename.slice(filename.lastIndexOf("/src/") + "/src/".length);
    const layer = layerOf(file);
    const allowed = LAYER_IMPORTS[layer];
    if (!allowed) return {};

    const check = (node, source) => {
      if (typeof source !== "string") return;
      const target = source.startsWith("@/") ? source.slice(2) : source.startsWith(".") ? posix.join(posix.dirname(file), source) : null;
      if (target === null || target === "shared/backend/database") return;
      const to = layerOf(target);
      if (allowed.includes(to)) return;
      context.report({
        node,
        message: `A ${layer} file may not import from ${to} (README.md, Estrutura). ${layer} imports only from: ${allowed.join(", ")}.`,
      });
    };

    return {
      ImportDeclaration: (node) => check(node, node.source.value),
      ExportNamedDeclaration: (node) => check(node, node.source?.value),
      ExportAllDeclaration: (node) => check(node, node.source.value),
      ImportExpression: (node) => check(node, node.source.value),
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
    "no-generic-spinner": noGenericSpinner,
    "dynamic-needs-loading": dynamicNeedsLoading,
    "sync-action-needs-pending": syncActionNeedsPending,
    "no-manual-skeleton": noManualSkeleton,
    "no-arbitrary-type": noArbitraryType,
    "no-arbitrary-radius": noArbitraryRadius,
    "no-arbitrary-shadow": noArbitraryShadow,
    "no-fill-tone-text": noFillToneText,
    "no-static-inline-style": noStaticInlineStyle,
    "no-static-cssom-style": noStaticCssomStyle,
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
    "no-middle-dot": restrict(
      ["Literal[value=/\\u00b7/]", "JSXText[value=/\\u00b7/]", "TemplateElement[value.cooked=/\\u00b7/]"],
      "Never join two facts with a middle dot (AGENTS.md, Frontend Rules). Put the second fact on its own line or on the other side of the row, or leave it out.",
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
      "Basis-point fee math has one owner (AGENTS.md, Backend / Data Rules). Call the fee helper in src/shared/kernel/service-fee.ts instead of dividing by 10_000.",
    ),
    "no-cap-literal": restrict(
      ["Literal[value=99999999]", 'Literal[bigint="99999999"]'],
      "The per-expense cap has one owner (AGENTS.md, Backend / Data Rules). Import MAX_EXPENSE_CENTS from src/shared/kernel/cents.ts instead of repeating 99_999_999.",
    ),
    "no-float-money": restrict(
      [
        "CallExpression[callee.property.name=/^(toFixed|parseFloat)$/]",
        'CallExpression[callee.name="parseFloat"]',
        'CallExpression[callee.object.name="Math"][callee.property.name="round"]',
        "Identifier[name=/EPSILON|TOLERANCE/]",
      ],
      "Money is integer centavos (AGENTS.md, Product Constraints). Keep this module's arithmetic integer: parse and round through the helpers in src/shared/kernel instead of toFixed, parseFloat, Math.round, or EPSILON/TOLERANCE constants.",
    ),
    "no-onauth-subscription": restrict(
      ['Identifier[name="onAuthStateChange"]'],
      "Auth events route through attachAuthListener in src/account/application/sign-in-listener.ts (AGENTS.md, Backend / Data Rules). Remove this onAuthStateChange subscription and rely on that listener.",
    ),
    "no-visual-viewport": restrict(
      ['Identifier[name="visualViewport"]'],
      "useAppViewport owns visual-viewport geometry (AGENTS.md, Mobile surfaces). Read the --app-viewport-* CSS variables or call useAppViewport from src/shared/device/use-app-viewport.ts.",
    ),
    "no-pull-gesture": restrict(
      ['ImportSpecifier[imported.name="usePullGesture"]'],
      "usePullGesture is allowlisted to the app shell and PullReveal (AGENTS.md, Mobile surfaces). Render PullReveal instead of recognizing pull gestures in this file.",
    ),
    "no-default-palette": noDefaultPalette,
    "no-raw-color": noRawColor,
    "no-crypto-client": restrict(
      ["ImportDeclaration[source.value=/(^|\\x2F)server-secrets$/]"],
      "src/shared/backend/server-secrets.ts holds server-only Apple and push secrets (AGENTS.md, Frontend Rules). Move this call into an API route or a context's server folder and pass only the result to the client.",
    ),
    "proxy-owner": restrict(
      ["ImportDeclaration[source.value=/(^|\\x2F)proxy-session$/]"],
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
    "import-direction": importDirection,
    "layer-direction": layerDirection,
    "no-supabase-in-screens": restrict(
      [
        "ImportDeclaration[source.value=/^@supabase\\x2F/]",
        "ImportDeclaration[source.value=/(^|\\x2F)(supabase-(browser|server|admin)|proxy-session)$/]",
        "ImportExpression[source.value=/^@supabase\\x2F/]",
        "ImportExpression[source.value=/(^|\\x2F)(supabase-(browser|server|admin)|proxy-session)$/]",
        'ImportSpecifier[imported.name="getSupabase"]',
      ],
      "Screens never call Supabase (AGENTS.md, Frontend Rules). Move the read or write into the context's application folder and read the result from the store.",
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
    "no-inline-platform-mock": restrict(
      [
        ...mocksOf(
          "/^react-hot-toast$|^([.]+|@\\u002Fshared\\u002Fdevice)\\u002Fhaptics$/",
          "[arguments.1.type=/FunctionExpression$/]",
        ),
        ...mocksOf("/^(server-only|next\\u002Flink)$/", ""),
        ...mocksOf('"next/navigation"', ':has(Property[key.name="useRouter"])'),
        ...mocksOf('"next/navigation"', "[arguments.1.body.type=/^(Identifier|MemberExpression)$/]"),
      ],
      "Use the shared mock (TESTING.md, Unit Tests). Mock react-hot-toast and @/shared/device/haptics without a factory, and take router from @/test/next-navigation. The setup file already mocks server-only, and next/link works in a test without a mock.",
    ),
    "no-sample-literal": restrict(
      [
        objectWithKeys(
          "id",
          "handle",
          "name",
          "avatarUrl",
          "isBot",
          "email",
          "onboarded",
          "notificationPreferences",
        ),
        objectWithKeys(
          "group",
          "dmState",
          "dmCounterparty",
          "members",
          "balances",
          "guests",
          "settlements",
          "recentExpenses",
          "expenseCount",
          "lastEventId",
          "unreadCount",
          "lastMessage",
          "lastActivityAt",
          "pairwiseEdges",
          "archivedAt",
        ),
        objectWithKeys(
          "expenseId",
          "versionNo",
          "authorId",
          "createdAt",
          "occurredOn",
          "title",
          "merchantName",
          "expenseType",
          "totalCents",
          "serviceFeeBasisPoints",
          "fixedFeeCents",
          "discountCents",
          "payload",
          "changeSummary",
        ),
      ],
      "Build sample data with signedInUser or snapshot from src/test/store-fixtures.ts, or makeExpenseVersion from src/test/fixtures.ts, and state only the values the test depends on (TESTING.md, Unit Tests).",
    ),
  },
};
