import { describe, expect, it } from "vitest";
import { linkSnapshot, loopGuardSignal, recordOf, renderActionLog, type ActionRecord } from "./loop-guard";

type StepCall = { name: string; target?: string; text?: string };

function drive(steps: Array<{ call: StepCall; observation: string }>): { actions: ActionRecord[]; snapshots: string[] } {
  const actions: ActionRecord[] = [];
  const snapshots: string[] = [];
  for (const { call, observation } of steps) {
    const record = recordOf(call, observation);
    actions.push(record);
    if (call.name === "snapshot") {
      snapshots.push(observation);
      linkSnapshot(actions, observation);
    }
  }
  return { actions, snapshots };
}

function click(target: string, observation: string): { call: StepCall; observation: string } {
  return { call: { name: "click", target }, observation };
}

function fill(target: string, text: string, observation: string): { call: StepCall; observation: string } {
  return { call: { name: "fill", target, text }, observation };
}

function snapshot(tree: string): { call: StepCall; observation: string } {
  return { call: { name: "snapshot" }, observation: tree };
}

function done(observation: string): { call: StepCall; observation: string } {
  return { call: { name: "done" }, observation };
}

describe("loop guard", () => {
  it("flags the same action on the same target repeating without page change", () => {
    const saudos = "Página: /app/groups/g1\n[saldos]";
    const contas = "Página: /app/groups/g1\n[contas]";
    const executed = "Ação executada. Use snapshot para ler a página inteira.\nPágina: /app/groups/g1\nAvisos: nenhum";
    const { actions, snapshots } = drive([
      click("Contas", executed),
      snapshot(saudos),
      click("Saldos", executed),
      snapshot(contas),
      click("Contas", executed),
      snapshot(saudos),
      click("Saldos", executed),
      snapshot(contas),
      click("Contas", executed),
      snapshot(saudos),
    ]);
    expect(loopGuardSignal(actions, snapshots)).toMatch(/repetiu "click Contas"/);
  });

  it("does not flag the same button when each click moved the page forward", () => {
    const executed = "Ação executada. Use snapshot para ler a página inteira.\nPágina: /app/bill/new\nAvisos: nenhum";
    const { actions, snapshots } = drive([
      snapshot("Página: /app/bill/new\n[participantes]"),
      click("Continuar", executed),
      snapshot("Página: /app/bill/new\n[divisão]"),
      click("Continuar", executed),
      snapshot("Página: /app/bill/new\n[revisão]"),
      click("Salvar conta", executed),
      snapshot("Página: /app/bill/b1\n[salva]"),
      done("Problema registrado."),
    ]);
    expect(loopGuardSignal(actions, snapshots)).toBeNull();
  });

  it("flags three identical failed attempts before any snapshot", () => {
    const failure = "A ação não foi concluída: Timeout 5000ms";
    const { actions, snapshots } = drive([
      click("Salvar conta", failure),
      click("Salvar conta", failure),
      click("Salvar conta", failure),
    ]);
    expect(snapshots).toHaveLength(0);
    expect(loopGuardSignal(actions, snapshots)).toMatch(/repetiu "click Salvar conta"/);
  });

  it("does not count snapshot calls as repeats and tolerates corrected fills", () => {
    const { actions, snapshots } = drive([
      snapshot("Página: /app\n[1]"),
      fill("Valor", "12,00", "Ação executada.\nPágina: /app"),
      snapshot("Página: /app\n[2]"),
      fill("Valor", "15,00", "Ação executada.\nPágina: /app"),
      snapshot("Página: /app\n[3]"),
    ]);
    expect(loopGuardSignal(actions, snapshots)).toBeNull();
  });

  it("only looks at the recent window", () => {
    const executed = "Ação executada.\nPágina: /app";
    const { actions } = drive([
      click("X", executed),
      click("X", executed),
      click("X", executed),
      ...Array.from({ length: 10 }, (_, index) => click(`Alvo ${index}`, executed)),
    ]);
    expect(actions).toHaveLength(13);
    expect(loopGuardSignal(actions, [])).toBeNull();
    expect(loopGuardSignal(actions.slice(0, 3), [])).toMatch(/repetiu "click X"/);
  });

  it("flags three identical snapshots even when the actions between them differ", () => {
    const same = "Página: /app/settings\n[mesma tela]";
    const executed = "Ação executada.\nPágina: /app/settings";
    const { actions, snapshots } = drive([
      click("A", executed),
      snapshot(same),
      click("B", executed),
      snapshot(same),
      click("C", executed),
      snapshot(same),
    ]);
    expect(loopGuardSignal(actions, snapshots)).toMatch(/leituras da página são idênticas/);
  });

  it("lets the loop pass when snapshots keep changing", () => {
    const executed = "Ação executada.\nPágina: /app";
    const { actions, snapshots } = drive([
      click("A", executed),
      snapshot("[1]"),
      click("B", executed),
      snapshot("[2]"),
      click("A", executed),
      snapshot("[3]"),
    ]);
    expect(loopGuardSignal(actions, snapshots)).toBeNull();
  });
});

describe("linkSnapshot", () => {
  it("gives the actions since the last evidence the page they led to", () => {
    const { actions } = drive([
      fill("Valor", "12,00", "Ação executada.\nPágina: /app/bill/new"),
      snapshot("Página: /app/bill/new\n[etapa revisão]"),
    ]);
    const [fillRecord] = actions;
    expect(fillRecord.observation).toBe("Página: /app/bill/new\n[etapa revisão]");
  });

  it("stops at the previous snapshot and never touches failures", () => {
    const failure = "A ação não foi concluída: Timeout 5000ms";
    const { actions } = drive([
      click("Continuar", "Ação executada.\nPágina: /app"),
      snapshot("Página: /app\n[etapa 1]"),
      click("Salvar conta", failure),
      snapshot("Página: /app\n[etapa 2]"),
    ]);
    expect(actions[0].observation).toBe("Página: /app\n[etapa 1]");
    expect(actions[2].observation).toBe(failure);
  });
});

describe("recordOf", () => {
  it("reads the page path and the outcome from the observation", () => {
    const ok = recordOf({ name: "click", target: "Contas" }, "Ação executada.\nPágina: /app/groups/g1?x=1\nAvisos: nenhum");
    expect(ok).toMatchObject({ tool: "click", target: "Contas", outcome: "ok", page: "/app/groups/g1?x=1" });
    const failed = recordOf({ name: "fill", target: "Valor", text: "12,00" }, "A ação não foi concluída: Timeout");
    expect(failed.outcome).toBe("failed");
    const snapshotRecord = recordOf({ name: "snapshot" }, "Página: /app\n[árvore]");
    expect(snapshotRecord.observation).toBe("Página: /app\n[árvore]");
  });
});

describe("renderActionLog", () => {
  it("keeps the last ten actions on one compact line", () => {
    const actions = Array.from({ length: 14 }, (_, index) =>
      recordOf({ name: "click", target: `Alvo ${index}` }, "Ação executada.\nPágina: /app"),
    );
    const log = renderActionLog(actions);
    expect(log).toContain("click Alvo 13 ok");
    expect(log).toContain("click Alvo 4 ok");
    expect(log).not.toContain("Alvo 3 ");
    expect(log.split("\n")).toHaveLength(1);
  });

  it("shows the fill text and truncates long targets", () => {
    const log = renderActionLog([
      recordOf(
        { name: "fill", target: "Um campo com um nome comprido demais para caber inteiro no registro", text: "12,00" },
        "Ação executada.\nPágina: /app",
      ),
    ]);
    expect(log).toContain("= 12,00 ok");
    expect(log).toContain("…");
  });
});
