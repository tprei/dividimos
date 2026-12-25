import * as z from "zod/mini";
import type { MemberContext } from "@/expenses/domain/parsed-expense";
import { refusal } from "@/shared/backend/api-route";
import { WireString } from "@/shared/kernel/wire";

/** Roughly 500 words. */
const MAX_TEXT_LENGTH = 2000;
const MAX_MEMBERS = 100;

const BodySchema = z.object({ text: z.optional(z.unknown()), members: z.optional(z.unknown()) });
const TextSchema = WireString.check(z.refine((text) => text.trim().length > 0));
const MemberSchema = z.object({ handle: WireString, name: WireString });

export type ExpenseText = { text: string; members: MemberContext[] | undefined };

/** The body both text parsers take: what the person wrote or said, and who is in the group. */
export async function readExpenseText(request: Request): Promise<ExpenseText | Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return refusal("Corpo da requisicao invalido", 400);
  }
  const body = BodySchema.safeParse(raw);
  if (!body.success) return refusal("Corpo da requisicao invalido", 400);

  const text = TextSchema.safeParse(body.data.text);
  if (!text.success) return refusal("Campo 'text' obrigatorio", 400);
  if (text.data.length > MAX_TEXT_LENGTH) return refusal("Texto muito longo (max 2000 caracteres)", 413);

  const members = body.data.members === undefined ? undefined : readMembers(body.data.members);
  if (members instanceof Response) return members;
  return { text: text.data.trim(), members };
}

function readMembers(raw: unknown): MemberContext[] | Response {
  if (!Array.isArray(raw)) return refusal("Campo 'members' deve ser um array", 400);
  if (raw.length > MAX_MEMBERS) return refusal("Número de membros excede o limite permitido", 400);
  const members: MemberContext[] = [];
  for (const candidate of raw) {
    const member = MemberSchema.safeParse(candidate);
    if (!member.success) return refusal("Cada membro deve ter 'handle' e 'name'", 400);
    if (member.data.handle.length > 50 || member.data.name.length > 100) {
      return refusal("Campos de membro excedem o tamanho permitido", 400);
    }
    members.push(member.data);
  }
  return members;
}
