export interface ActionRecord {
  tool: string;
  target: string;
  text?: string;
  outcome: "ok" | "failed";
  page: string;
  observation: string;
}

const REPEAT_WINDOW = 12;
const REPEAT_LIMIT = 3;
const STUCK_SNAPSHOTS = 3;
const LOG_SIZE = 10;
const LOG_FIELD_LIMIT = 40;
const OBSERVATION_HEAD = 200;
const FAILED_PREFIXES = ["A ação não foi concluída", "Não foi possível ler"];

function actionKey(record: ActionRecord): string {
  const value = record.text === undefined ? record.target : `${record.target} = ${record.text}`;
  return `${record.tool} ${value}`;
}

function repeatedAction(records: readonly ActionRecord[]): string | null {
  const recent = records.slice(-REPEAT_WINDOW).filter((record) => record.tool !== "snapshot");
  const counts = new Map<string, { count: number; observation: string }>();
  for (const record of recent) {
    const key = actionKey(record);
    const entry = counts.get(key);
    if (entry && entry.observation === record.observation) {
      entry.count += 1;
      if (entry.count >= REPEAT_LIMIT) return key;
    } else {
      counts.set(key, { count: 1, observation: record.observation });
    }
  }
  return null;
}

function stuckSnapshots(snapshots: readonly string[]): boolean {
  const recent = snapshots.slice(-STUCK_SNAPSHOTS);
  return recent.length === STUCK_SNAPSHOTS && new Set(recent).size === 1;
}

export function loopGuardSignal(actions: readonly ActionRecord[], snapshots: readonly string[]): string | null {
  const repeated = repeatedAction(actions);
  if (repeated) {
    return `Você repetiu "${repeated}" ${REPEAT_LIMIT} vezes sem mudar a página. Esta missão acabou; siga para a próxima que o sistema indicar.`;
  }
  if (stuckSnapshots(snapshots)) {
    return `As últimas ${STUCK_SNAPSHOTS} leituras da página são idênticas e nada progrediu. Esta missão acabou; siga para a próxima que o sistema indicar.`;
  }
  return null;
}

export function recordOf(call: { name: string; target?: string; text?: string }, observation: string): ActionRecord {
  const failed = FAILED_PREFIXES.some((prefix) => observation.startsWith(prefix));
  const page = /^Página: (\S*)/m.exec(observation)?.[1] ?? "";
  return {
    tool: call.name,
    target: call.target ?? "",
    text: call.text,
    outcome: failed ? "failed" : "ok",
    page,
    observation: failed || call.name === "snapshot" ? observation.slice(0, OBSERVATION_HEAD) : "",
  };
}

export function linkSnapshot(records: readonly ActionRecord[], snapshotObservation: string): void {
  const head = snapshotObservation.slice(0, OBSERVATION_HEAD);
  for (let index = records.length - 2; index >= 0; index -= 1) {
    const record = records[index];
    if (record.observation !== "" || record.tool === "snapshot") break;
    record.observation = head;
  }
}

export function renderActionLine(record: ActionRecord): string {
  const target = record.target.length > LOG_FIELD_LIMIT ? `${record.target.slice(0, LOG_FIELD_LIMIT)}…` : record.target;
  const value = record.text === undefined ? `${target} ${record.outcome}` : `${target} = ${record.text} ${record.outcome}`;
  return `${record.tool} ${value}`;
}

export function renderActionLog(records: readonly ActionRecord[]): string {
  const recent = records.slice(-LOG_SIZE);
  return `Feitas agora há pouco: ${recent.map(renderActionLine).join(" · ")}`;
}
