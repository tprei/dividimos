// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  boxesOverlap,
  dedupeViolations,
  keyFor,
  normalizeElementName,
  normalizeRoute,
  horizontalOverflow,
  isClipped,
  isEditableFontTooSmall,
  isTouchTargetTooSmall,
  scanLayoutInPage,
  shiftNeedsImprovement,
  type LayoutViolation,
} from "./layout-checks";

const viewport = { width: 412, height: 915 };

function rect(x: number, y: number, width: number, height: number) {
  return { x, y, width, height };
}

function violation(rule: string, path: string, element: string): LayoutViolation {
  return { rule, path, element, detail: "detalhe" };
}

describe("layout thresholds", () => {
  it("flags a screen past the web-vitals needs-improvement line", () => {
    expect(shiftNeedsImprovement(0.1)).toBe(false);
    expect(shiftNeedsImprovement(0.11)).toBe(true);
  });

  it("gives the horizontal overflow rule one pixel of slack", () => {
    expect(horizontalOverflow(412, 412)).toBe(false);
    expect(horizontalOverflow(413, 412)).toBe(false);
    expect(horizontalOverflow(414, 412)).toBe(true);
  });

  it("flags touch targets below 44px and editable text below 16px", () => {
    expect(isTouchTargetTooSmall(44, 44)).toBe(false);
    expect(isTouchTargetTooSmall(43, 60)).toBe(true);
    expect(isTouchTargetTooSmall(0, 0)).toBe(false);
    expect(isEditableFontTooSmall(16)).toBe(false);
    expect(isEditableFontTooSmall(15)).toBe(true);
    expect(isEditableFontTooSmall(0)).toBe(false);
  });

  it("flags boxes poking out of the viewport but not boxes outside it", () => {
    expect(isClipped(rect(0, 0, 412, 100), viewport.width, viewport.height)).toBe(false);
    expect(isClipped(rect(0, 800, 412, 200), viewport.width, viewport.height)).toBe(true);
    expect(isClipped(rect(412, 0, 50, 50), viewport.width, viewport.height)).toBe(false);
    expect(isClipped(rect(380, 0, 40, 50), viewport.width, viewport.height)).toBe(true);
  });

  it("measures the intersection area and ignores a shared edge", () => {
    expect(boxesOverlap(rect(0, 0, 100, 40), rect(10, 5, 80, 30))).toBe(true);
    expect(boxesOverlap(rect(0, 0, 100, 100), rect(90, 90, 100, 100))).toBe(true);
    expect(boxesOverlap(rect(0, 0, 100, 100), rect(100, 50, 100, 100))).toBe(false);
  });
});

describe("violation dedupe", () => {
  it("keeps the first hit per rule, route and element", () => {
    const deduped = dedupeViolations([
      violation("touch-target", "/app", 'button "Enviar"'),
      violation("touch-target", "/app", 'button "Enviar"'),
      violation("touch-target", "/app/profile", 'button "Enviar"'),
      violation("touch-target", "/app", 'button "Salvar"'),
      violation("clipped", "/app", 'button "Enviar"'),
    ]);
    expect(deduped).toHaveLength(4);
    expect(deduped[0]).toMatchObject({ rule: "touch-target", path: "/app", element: 'button "Enviar"' });
  });
});

describe("scanLayoutInPage", () => {
  function stubRect(el: Element, box: { x: number; y: number; width: number; height: number }): void {
    el.getBoundingClientRect = () => ({
      x: box.x, y: box.y, width: box.width, height: box.height,
      top: box.y, left: box.x, right: box.x + box.width, bottom: box.y + box.height,
      toJSON: () => box,
    } as DOMRect);
  }

  it("flags a small button and a small editable font in the live DOM", () => {
    document.body.innerHTML = `
      <button id="small" aria-label="Enviar">Enviar</button>
      <input id="tiny" aria-label="Valor" />
    `;
    const button = document.getElementById("small")!;
    const input = document.getElementById("tiny")!;
    stubRect(button, rect(0, 0, 30, 30));
    stubRect(input, rect(0, 100, 200, 40));
    input.style.fontSize = "14px";
    button.style.fontSize = "16px";

    const hits = scanLayoutInPage();
    expect(hits.some((hit) => hit.rule === "touch-target" && hit.element.includes("Enviar"))).toBe(true);
    expect(hits.some((hit) => hit.rule === "editable-font" && hit.element.includes("Valor"))).toBe(true);
  });

  it("does not hold a slider to the editable-text size", () => {
    document.body.innerHTML = `<input id="slider" type="range" aria-label="Valor do pagamento" />`;
    const slider = document.getElementById("slider")!;
    stubRect(slider, rect(0, 0, 200, 44));
    slider.style.fontSize = "14px";
    expect(scanLayoutInPage().filter((hit) => hit.rule === "editable-font")).toHaveLength(0);
  });

  it("lets a full-size button pass untouched", () => {
    document.body.innerHTML = `<button id="ok" aria-label="Enviar">Enviar</button>`;
    stubRect(document.getElementById("ok")!, rect(0, 0, 60, 44));
    const hits = scanLayoutInPage();
    expect(hits.filter((hit) => hit.rule === "touch-target")).toHaveLength(0);
  });

  it("compares only the part of a button its scroller shows", () => {
    document.body.innerHTML = `
      <div id="scroller" style="overflow-x: auto">
        <button id="cut" aria-label="Duda">Duda</button>
        <button id="away" aria-label="Caio">Caio</button>
      </div>
      <button id="pinned" aria-label="Todos">Todos</button>
    `;
    stubRect(document.getElementById("scroller")!, rect(0, 0, 240, 100));
    stubRect(document.getElementById("cut")!, rect(200, 0, 64, 100));
    stubRect(document.getElementById("away")!, rect(264, 0, 64, 100));
    const pinned = document.getElementById("pinned")!;
    stubRect(pinned, rect(240, 0, 64, 100));
    expect(scanLayoutInPage().filter((hit) => hit.rule === "overlapping")).toEqual([]);

    stubRect(pinned, rect(220, 0, 64, 100));
    expect(scanLayoutInPage().filter((hit) => hit.rule === "overlapping")).toEqual([
      { rule: "overlapping", element: 'button "Duda" × button "Todos"', detail: "áreas se sobrepõem em 200,0 e 220,0" },
    ]);
  });

  it("still reports two buttons that cover each other inside one scroller", () => {
    document.body.innerHTML = `
      <div id="scroller" style="overflow-x: auto">
        <button id="first" aria-label="Pagar">Pagar</button>
        <button id="second" aria-label="Cobrar">Cobrar</button>
      </div>
    `;
    stubRect(document.getElementById("scroller")!, rect(0, 0, 240, 100));
    stubRect(document.getElementById("first")!, rect(0, 0, 80, 44));
    stubRect(document.getElementById("second")!, rect(60, 0, 80, 44));
    expect(scanLayoutInPage().filter((hit) => hit.rule === "overlapping").map((hit) => hit.element)).toEqual([
      'button "Pagar" × button "Cobrar"',
    ]);
  });

  it("measures a checkbox inside a label by the label's box", () => {
    document.body.innerHTML = `
      <label id="row"><input id="agree" type="checkbox" aria-label="Concordo" /> Concordo</label>
      <label id="cramped"><input id="tight" type="radio" aria-label="Pix" /> Pix</label>
      <input id="bare" type="checkbox" aria-label="Solto" />
    `;
    for (const id of ["agree", "tight", "bare"]) stubRect(document.getElementById(id)!, rect(0, 0, 16, 16));
    stubRect(document.getElementById("row")!, rect(0, 0, 300, 44));
    stubRect(document.getElementById("cramped")!, rect(0, 60, 300, 24));
    const flagged = scanLayoutInPage().filter((hit) => hit.rule === "touch-target").map((hit) => hit.element);
    expect(flagged).toEqual(['input "Pix"', 'input "Solto"']);
  });

  it("measures an invisible radio inside a label by the label's box", () => {
    document.body.innerHTML = `
      <label id="short"><input id="unit" type="radio" style="opacity: 0" /> Por unidade</label>
      <label id="tall"><input id="shared" type="radio" style="opacity: 0" /> Compartilhado</label>
    `;
    for (const id of ["unit", "shared"]) stubRect(document.getElementById(id)!, rect(0, 0, 150, 44));
    stubRect(document.getElementById("short")!, rect(0, 0, 150, 30));
    stubRect(document.getElementById("tall")!, rect(150, 0, 150, 44));
    const flagged = scanLayoutInPage().filter((hit) => hit.rule === "touch-target");
    expect(flagged).toEqual([{ rule: "touch-target", element: 'input "Por unidade"', detail: "150x30 px, mínimo 44" }]);
  });
});

describe("stable keys", () => {
  it("replaces per-run route ids with a pattern", () => {
    expect(normalizeRoute("/app/groups/c4b7b41a-49b1-4795-8248-18405975b56b")).toBe("/app/groups/:id");
    expect(normalizeRoute("/app/conversations/12345")).toBe("/app/conversations/:id");
    expect(normalizeRoute("/app/profile")).toBe("/app/profile");
  });

  it("normalizes seeded run tokens in element names", () => {
    expect(normalizeElementName('link "Pizza 7F3A"')).toBe('link "Pizza :token"');
    expect(normalizeElementName('link "Pizza 7F3A @Grupo"')).toBe('link "Pizza :token @Grupo"');
    expect(normalizeElementName('button "Continuar"')).toBe('button "Continuar"');
  });

  it("keys by rule, route pattern and normalized name, so two runs collide", () => {
    const first = { rule: "touch-target", path: "/app/groups/2d3c19ab-1111-4a2a-8a3a-000000000001", element: 'button "Pagar R$ 265,64 para Caio Lima"' };
    const second = { rule: "touch-target", path: "/app/groups/aaaaaaaa-bbbb-4ccc-8ddd-000000000002", element: 'button "Pagar R$ 431,20 para Caio Lima"' };
    expect(keyFor(first)).toBe(keyFor(second));
    expect(keyFor(first)).toBe("touch-target|/app/groups/:id|button \"Pagar R$ :money para Caio Lima\"");
  });
});

describe("visually hidden filter", () => {
  it("skips screen-reader-only inputs instead of flagging them", () => {
    document.body.innerHTML = `<input id="hook" aria-label="Anexo" />`;
    const input = document.getElementById("hook")!;
    input.getBoundingClientRect = () => ({
      x: 0, y: 0, width: 1, height: 1,
      top: 0, left: 0, right: 1, bottom: 1, toJSON: () => ({}),
    } as DOMRect);
    const hits = scanLayoutInPage();
    expect(hits.filter((hit) => hit.element.includes("Anexo"))).toHaveLength(0);
  });
});
