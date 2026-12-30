import { always, eventually, now } from "@antithesishq/bombadil";
import { actions, isAction } from "@antithesishq/bombadil/actions";
import {
  extract,
  registerCustomAction,
  weighted,
} from "@antithesishq/bombadil/browser";
import {
  clicks,
  inputs,
  navigation,
} from "@antithesishq/bombadil/browser/defaults/actions";
import {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from "@antithesishq/bombadil/browser/defaults/properties";
import { noResourceLeak } from "@antithesishq/bombadil/browser/extras/resources";

export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
};

export const noDomLeak = noResourceLeak({
  metric: "dom_nodes",
  growthLimit: 25_000,
  windowMillis: 60_000,
});

const destructiveRects = extract((state) =>
  Array.from(
    state.document.querySelectorAll(
      "button, a, [role=button], [role=link], [role=menuitem]",
    ),
  ).flatMap((element) => {
    const label = element.getAttribute("aria-label") ?? element.textContent ?? "";
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return /\b(sair|excluir|apagar|remover|descartar|logout|log out|sign out|delete)\b/i.test(
      label,
    ) &&
      right > left &&
      bottom > top
      ? [{ left, top, right, bottom }]
      : [];
  }),
);

const externalRects = extract((state) => {
  const anchors = state.document.querySelectorAll("a[target=_blank]");
  return Array.from(anchors, (element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { left, top, right, bottom };
  });
});

const safeClicks = clicks.filter((action) => {
  if (!isAction(action, "Click")) {
    return true;
  }
  const { x, y } = action.Click.point;
  return ![...destructiveRects.current, ...externalRects.current].some(
    ({ left, top, right, bottom }) =>
      (typeof x === "number"
        ? x >= left && x <= right
        : x[0] <= right && x[1] >= left) &&
      (typeof y === "number"
        ? y >= top && y <= bottom
        : y[0] <= bottom && y[1] >= top),
  );
});

type FieldKind = "money" | "text";

const FIELD_SELECTORS: Record<FieldKind, string> = {
  money: 'input[inputmode="decimal"], input[inputmode="numeric"]',
  text: 'textarea:not([inputmode]), input[type="text"]:not([inputmode]), input:not([type]):not([inputmode])',
};

const editableFields = (document: Document, kind: FieldKind) =>
  Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      FIELD_SELECTORS[kind],
    ),
  ).filter(
    (element) =>
      !element.disabled &&
      !element.readOnly &&
      element.getBoundingClientRect().width > 0,
  );

const fillField = registerCustomAction(
  "fillField",
  (document: Document, _window: Window, kind: FieldKind, value: string) => {
    const element = editableFields(document, kind).at(0);
    if (element) {
      element.focus();
      const descriptor = Object.getOwnPropertyDescriptor(
        element instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype,
        "value",
      );
      descriptor?.set?.call(element, value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return Promise.resolve();
  },
);

const MONEY_VALUES = [
  "1.234,56",
  "0,01",
  "99999999,99",
  "0",
  "0,00",
  "12,345",
  "-5,00",
  "R$ 10,50",
  "",
  "abc",
];

const NAME_VALUES = [
  "João da Silva",
  "Maria Conceição",
  "José Ângelo Çaldas",
  "Zoë Ñandú",
  "O'Brien",
  "Ana-Maria dos Santos Oliveira Ferreira Gonçalves da Silva Pereira Lima Souza Alves Barbosa",
  "<b>tag</b>",
  "🍕 Pizza",
  "   ",
];

const moneyFieldVisible = extract(
  (state) => editableFields(state.document, "money").length > 0,
);

const textFieldVisible = extract(
  (state) => editableFields(state.document, "text").length > 0,
);

const moneyInputs = actions(() =>
  MONEY_VALUES.map((value) => fillField("money", value)),
).when(() => moneyFieldVisible.current);

const nameInputs = actions(() =>
  NAME_VALUES.map((value) => fillField("text", value)),
).when(() => textFieldVisible.current);

const scrollContainers = (document: Document) =>
  Array.from(document.querySelectorAll<HTMLElement>("*")).filter(
    (element) =>
      element.scrollHeight > element.clientHeight &&
      /auto|scroll/.test(getComputedStyle(element).overflowY),
  );

const scrollable = extract(
  (state) => scrollContainers(state.document).length > 0,
);

const scrollContainer = registerCustomAction(
  "scrollContainer",
  (document: Document, _window: Window, deltaY: number) => {
    scrollContainers(document)
      .sort((a, b) => b.clientHeight - a.clientHeight)
      .at(0)
      ?.scrollBy({ top: deltaY });
    return Promise.resolve();
  },
);

const scrollActions = actions(() =>
  [-600, -200, 200, 600].map((deltaY) => scrollContainer(deltaY)),
).when(() => scrollable.current);

const settle = registerCustomAction(
  "settle",
  (_document: Document, window: Window, ms: number) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    window.setTimeout(resolve, ms);
    return promise;
  },
);

const settleActions = actions(() => [settle(500)]);

export const exploration = weighted([
  [40, safeClicks],
  [4, inputs],
  [12, moneyInputs],
  [8, nameInputs],
  [6, scrollActions],
  [6, navigation],
  [2, settleActions],
]);

const bodyText = extract((state) => state.document.body.innerText);

const bodyBlank = extract(
  (state) => state.document.body.innerText.trim() === "",
);

// The loading states of BUSY_SELECTOR in e2e/invariants.ts, plus the sign-in spinner.
const busy = extract((state) =>
  Array.from(
    state.document.querySelectorAll(
      '[aria-busy="true"], [role="status"][aria-label^="Carregando"], [role="status"][aria-label^="Gerando"], [class*="animate-spin"]',
    ),
  ).some((element) => {
    const { width, height } = element.getBoundingClientRect();
    return width > 0 && height > 0;
  }),
);

export const noRenderedGarbage = always(
  () =>
    !/\b(NaN|undefined|null)\b|\[object Object\]|Invalid Date/.test(
      bodyText.current,
    ),
);

export const moneyUsesPtBrFormat = always(
  () => !/R\$\s?\d[\d,]*\.\d{2}\b|R\$\s?\d+,\d{3}\b/.test(bodyText.current),
);

export const busyIndicatorsSettle = always(
  now(() => busy.current).implies(
    eventually(() => !busy.current).within(20, "seconds"),
  ),
);

export const contentNeverBlank = always(
  now(() => bodyBlank.current).implies(
    eventually(() => !bodyBlank.current).within(10, "seconds"),
  ),
);
