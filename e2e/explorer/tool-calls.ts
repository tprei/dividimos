import { decodeWire, JsonObject } from "../../src/shared/kernel/wire";

const ROLES = [
  "button", "checkbox", "combobox", "link", "menuitem", "option",
  "radio", "searchbox", "slider", "spinbutton", "switch", "tab", "textbox",
] as const;
const KEYS = [
  "Enter", "Escape", "Tab", "Shift+Tab", "Space", "Backspace", "Delete",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End",
] as const;
const SEVERITIES = ["high", "medium", "low"] as const;
const ARGUMENTS_LIMIT = 4_096;
const TARGET_LIMIT = 160;
const FILL_LIMIT = 500;
const PATH_LIMIT = 256;
const TITLE_LIMIT = 120;
const DETAIL_LIMIT = 600;
const APP_PATH = /^\/(?:app(?:\/[\w.~-]+)*\/?)?(?:\?[\w.~=&%+-]*)?$/;

type Role = (typeof ROLES)[number];

export interface Finding {
  title: string;
  steps: string;
  expected: string;
  actual: string;
  severity: (typeof SEVERITIES)[number];
}

export type ToolCall =
  | { name: "snapshot" }
  | { name: "back" }
  | { name: "done" }
  | { name: "click"; target: string; role?: Role }
  | { name: "fill"; target: string; role?: Role; text: string }
  | { name: "press"; key: (typeof KEYS)[number] }
  | { name: "goto"; path: string }
  | { name: "report_issue"; finding: Finding };

function stringField(maxLength: number, description: string) {
  return { type: "string", maxLength, description };
}

function tool(
  name: ToolCall["name"],
  description: string,
  properties: Record<string, object> = {},
  required: string[] = Object.keys(properties),
) {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: { type: "object", properties, required, additionalProperties: false },
    },
  };
}

const roleField = {
  type: "string",
  enum: ROLES,
  description: "Papel do elemento no snapshot. Omita para procurar pelo texto (click) ou pelo rótulo (fill).",
};

export const tools = [
  tool("snapshot", "Lê a página atual: caminho, avisos visíveis e árvore acessível."),
  tool("click", "Clica num elemento visível pelo papel e nome exatos do snapshot, ou pelo texto visível exato.", {
    target: stringField(TARGET_LIMIT, "Nome ou texto exato, copiado do snapshot"),
    role: roleField,
  }, ["target"]),
  tool("fill", "Troca o valor de um campo visível pelo papel e nome exatos do snapshot, ou pelo rótulo exato.", {
    target: stringField(TARGET_LIMIT, "Nome ou rótulo exato, copiado do snapshot"),
    role: roleField,
    text: stringField(FILL_LIMIT, "Valor a digitar; vazio limpa o campo"),
  }, ["target", "text"]),
  tool("press", "Pressiona uma tecla no elemento em foco.", {
    key: { type: "string", enum: KEYS },
  }),
  tool("goto", "Abre uma página do app: /, /app ou um caminho abaixo de /app/.", {
    path: stringField(PATH_LIMIT, "Caminho relativo, como /app ou /app/settings"),
  }),
  tool("back", "Volta para a página anterior."),
  tool("report_issue", "Registra um problema concreto que você viu acontecer e consegue reproduzir.", {
    title: stringField(TITLE_LIMIT, "Resumo curto do problema"),
    steps: stringField(DETAIL_LIMIT, "Passos numerados para reproduzir"),
    expected: stringField(DETAIL_LIMIT, "O que deveria acontecer"),
    actual: stringField(DETAIL_LIMIT, "O que aconteceu, com o texto exato que apareceu"),
    severity: {
      type: "string",
      enum: SEVERITIES,
      description: "high: impede a tarefa; medium: atrapalha ou confunde; low: detalhe",
    },
  }),
  tool("done", "Encerra a missão atual, depois de fazer o que ela pede."),
];

function bounded(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.trim() !== "" && value.length <= limit;
}

export function parseToolCall(name: string, argumentsJson: string): ToolCall | null {
  const definition = tools.find((entry) => entry.function.name === name);
  if (!definition || argumentsJson.length > ARGUMENTS_LIMIT) return null;

  let parsed: unknown = {};
  if (argumentsJson.trim() !== "") {
    try {
      parsed = JSON.parse(argumentsJson);
    } catch (error) {
      if (error instanceof SyntaxError) return null;
      throw error;
    }
  }
  const decoded = decodeWire(JsonObject, parsed);
  if (!decoded.ok) return null;
  const args = decoded.value;
  const { properties } = definition.function.parameters;
  if (Object.keys(args).some((key) => !Object.hasOwn(properties, key))) return null;

  const toolName = definition.function.name;
  switch (toolName) {
    case "snapshot":
    case "back":
    case "done":
      return { name: toolName };
    case "click":
    case "fill": {
      const { target, text } = args;
      const role = ROLES.find((candidate) => candidate === args.role);
      if (!bounded(target, TARGET_LIMIT) || (args.role !== undefined && !role)) return null;
      if (toolName === "click") return { name: toolName, target, role };
      if (typeof text !== "string" || text.length > FILL_LIMIT) return null;
      return { name: toolName, target, role, text };
    }
    case "press": {
      const key = KEYS.find((candidate) => candidate === args.key);
      return key ? { name: toolName, key } : null;
    }
    case "goto": {
      const { path } = args;
      if (!bounded(path, PATH_LIMIT) || !APP_PATH.test(path)) return null;
      const segments = path.split("?", 1)[0].split("/");
      return segments.includes(".") || segments.includes("..") ? null : { name: toolName, path };
    }
    case "report_issue": {
      const { title, steps, expected, actual } = args;
      const severity = SEVERITIES.find((candidate) => candidate === args.severity);
      if (
        !severity ||
        !bounded(title, TITLE_LIMIT) ||
        !bounded(steps, DETAIL_LIMIT) ||
        !bounded(expected, DETAIL_LIMIT) ||
        !bounded(actual, DETAIL_LIMIT)
      ) {
        return null;
      }
      return { name: toolName, finding: { title, steps, expected, actual, severity } };
    }
  }
}
