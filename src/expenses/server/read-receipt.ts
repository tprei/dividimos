import { GoogleGenAI } from "@google/genai";
import { parseServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import { parseExpenseCents } from "@/shared/kernel/cents";
import {
  computeExpenseLineTotalCents,
  parseExpenseQuantity,
  unitPriceCentsForLineTotal,
} from "@/shared/kernel/quantity";
import { ITEM_ICON_HINTS, isItemIcon } from "@/expenses/domain/item-icons";
import * as z from "zod/mini";
import {
  RECEIPT_ADJUSTMENT_KINDS,
  type ReceiptAdjustment,
  type ReceiptItem,
  type ScannedReceipt,
} from "@/expenses/domain/receipt";

/** Timeout for the Gemini API call in milliseconds. */
const GEMINI_TIMEOUT_MS = 10_000;

const ReceiptItemFields = z.object({
  description: z.optional(z.unknown()),
  icon: z.optional(z.unknown()),
  quantity: z.optional(z.unknown()),
  splitMode: z.catch(z.enum(["per_unit", "shared"]), "per_unit"),
  totalCents: z.optional(z.unknown()),
  unitPriceCents: z.optional(z.unknown()),
});

const ReceiptAdjustmentFields = z.object({
  label: z.string(),
  kind: z.enum(RECEIPT_ADJUSTMENT_KINDS),
  amountCents: z.optional(z.unknown()),
  percentBasisPoints: z.optional(z.unknown()),
});

const RECEIPT_SCHEMA = {
  type: "object",
  properties: {
    merchant: {
      type: "string",
      description: "Nome do estabelecimento. Null se não identificado.",
      nullable: true,
    },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          description: {
            type: "string",
            description: "Descrição do item (ex: 'Cerveja Brahma 600ml')",
          },
          quantity: {
            type: "number",
            description: "Quantidade do item",
          },
          unitPriceCents: {
            type: "integer",
            description: "Preço unitário em centavos (R$ 12,50 = 1250)",
          },
          totalCents: {
            type: "integer",
            description:
              "Preço total do item em centavos (quantity * unitPrice)",
          },
          icon: {
            type: "string",
            enum: Object.keys(ITEM_ICON_HINTS),
            description: "Categoria visual do item, conforme a lista do prompt",
          },
          splitMode: {
            type: "string",
            enum: ["per_unit", "shared"],
            description: "Como a mesa costuma dividir a linha: por unidade ou compartilhada",
          },
        },
        required: ["description", "quantity", "unitPriceCents", "totalCents", "icon", "splitMode"],
      },
    },
    printedSubtotalCents: { type: "integer", description: "Subtotal impresso em centavos. 0 se não houver." },
    adjustments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string", description: "Nome da linha como impresso" },
          kind: { type: "string", enum: [...RECEIPT_ADJUSTMENT_KINDS] },
          amountCents: { type: "integer", description: "Valor cobrado ou descontado em centavos, sempre positivo" },
          percentBasisPoints: { type: "integer", description: "Percentual impresso em pontos-base. 0 se não houver." },
        },
        required: ["label", "kind", "amountCents", "percentBasisPoints"],
      },
    },
    totalCents: {
      type: "integer",
      description: "Valor total da nota em centavos",
    },
  },
  required: [
    "merchant",
    "items",
    "printedSubtotalCents",
    "adjustments",
    "totalCents",
  ],
} as const;

const SYSTEM_PROMPT = `Você lê contas brasileiras: notas fiscais (NFC-e / cupom fiscal), conferências de mesa e resumos de pedido de apps de entrega. O texto pode estar em português ou inglês.
Extraia os dados estruturados da imagem. Regras:
- Todos os valores monetários devem ser em centavos (inteiro). R$ 12,50 = 1250.
- quantity deve refletir a quantidade real do item.
- unitPriceCents é o preço de UMA unidade em centavos, como impresso na nota.
- totalCents de cada item é o valor total da linha como impresso na nota (última coluna de valor). NÃO multiplique quantity × unitPriceCents — o valor já está multiplicado na nota.
- description é só o nome do item. Não inclua acompanhamentos, escolhas nem observações impressos abaixo do nome.
- printedSubtotalCents: subtotal dos itens como impresso, antes de taxas e descontos. Se não houver, informe 0. NUNCA calcule.
- adjustments: copie cada linha impressa fora da lista de itens que soma ou subtrai valor da conta, uma entrada por linha, na ordem impressa. Se não houver nenhuma, retorne uma lista vazia.
  - label: o nome da linha como impresso.
  - kind: discount para tudo que diminui a conta, como cupom, voucher, promoção ou desconto. Para o que aumenta, use service_fee, delivery_fee, cover, tip ou other_fee.
  - amountCents: valor da linha em centavos, sempre positivo, mesmo nos descontos.
  - percentBasisPoints: percentual impresso na linha em pontos-base (10% = 1000). Se não houver percentual impresso, informe 0. NUNCA calcule.
- Preço riscado não vale: use o preço ao lado dele. Uma taxa grátis não entra em adjustments.
- Não são adjustments: subtotal, total, forma de pagamento, troco, tributos aproximados e frases que só resumem quanto a pessoa economizou.
- totalCents (raiz): valor final a pagar como impresso, depois de taxas e descontos. NUNCA calcule somando os itens — se não estiver legível, retorne 0.
- Se o texto estiver parcialmente ilegível, omita os itens ou valores ilegíveis em vez de adivinhar.
- Não invente itens que não existem na imagem.
- splitMode: como a mesa costuma dividir a linha. per_unit quando cada unidade foi pedida por uma pessoa, como chopp, refrigerante, prato individual ou sobremesa. shared quando a mesa divide a linha, como porção, petisco, pizza inteira, garrafa de vinho ou cerveja de 600 ml. Na dúvida, per_unit.
- icon: escolha a categoria de cada item na lista abaixo. Classifique pelo produto, não pela grafia: a nota abrevia e erra nomes. Use o nome do estabelecimento e as outras linhas para desambiguar (ex.: "Calabresa G" numa pizzaria é pizza; "Porção calabresa" num bar é meat). Use other quando nenhuma categoria servir.
${Object.entries(ITEM_ICON_HINTS)
  .map(([icon, hint]) => `  - ${icon}: ${hint}`)
  .join("\n")}`;

/**
 * The printed lines that change the total. A free delivery comes back with a
 * zero amount and is left out, and so is a line that cannot be read, which then
 * shows as a difference from the printed total.
 */
function readAdjustments(raw: unknown): ReceiptAdjustment[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((line) => {
    const row = ReceiptAdjustmentFields.safeParse(line);
    if (!row.success) return [];
    const { label, kind } = row.data;
    const amount = parseExpenseCents(row.data.amountCents, "positive");
    if (!amount.ok) return [];
    const percent = parseServiceFeeBasisPoints(row.data.percentBasisPoints);
    return [{
      label: label.trim(),
      kind,
      amountCents: amount.value,
      percentBasisPoints: percent.ok ? percent.value : 0,
    }];
  });
}

/**
 * Calls Gemini Flash-Lite to parse a receipt image into structured data.
 *
 * @param imageBase64 - Base64-encoded image data (no data URI prefix)
 * @param mimeType - MIME type of the image (e.g. "image/jpeg")
 * @param apiKey - Google AI API key
 * @returns Parsed receipt data
 */
export async function parseReceiptImage(
  imageBase64: string,
  mimeType: string,
  apiKey: string,
): Promise<ScannedReceipt> {
  const ai = new GoogleGenAI({ apiKey });

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash-lite",
    contents: [
      {
        role: "user",
        parts: [
          {
            inlineData: {
              mimeType,
              data: imageBase64,
            },
          },
          {
            text: "Extraia os itens e valores desta nota fiscal.",
          },
        ],
      },
    ],
    config: {
      systemInstruction: SYSTEM_PROMPT,
      responseMimeType: "application/json",
      responseSchema: RECEIPT_SCHEMA,
      thinkingConfig: { thinkingBudget: 0 },
      temperature: 0,
      httpOptions: { timeout: GEMINI_TIMEOUT_MS },
    },
  });

  const text = response.text;
  if (!text) {
    throw new Error("Gemini returned empty response");
  }

  const parsed = JSON.parse(text) as {
    merchant: unknown;
    items: unknown;
    printedSubtotalCents: unknown;
    adjustments: unknown;
    totalCents: unknown;
  };

  const merchant = typeof parsed.merchant === "string" ? parsed.merchant : null;

  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const items: ReceiptItem[] = [];
  for (const raw of rawItems) {
    const row = ReceiptItemFields.safeParse(raw);
    if (!row.success) continue;
    const r = row.data;
    const description = typeof r.description === "string" ? r.description.trim() : "";
    const icon = isItemIcon(r.icon) ? r.icon : undefined;
    const splitMode = r.splitMode;
    const quantity = parseExpenseQuantity(r.quantity);
    const lineTotal = parseExpenseCents(r.totalCents, "positive");
    if (!description || !quantity.ok || !lineTotal.ok) {
      continue;
    }
    const printedUnit = parseExpenseCents(r.unitPriceCents, "positive");
    const printedLine = printedUnit.ok
      ? computeExpenseLineTotalCents(quantity.value, printedUnit.value)
      : null;
    if (printedUnit.ok && printedLine?.ok && printedLine.value === lineTotal.value) {
      items.push({
        description,
        quantity: r.quantity as number,
        unitPriceCents: printedUnit.value,
        totalCents: lineTotal.value,
        icon,
        splitMode,
      });
      continue;
    }
    // The printed line total is the amount that gets split, so it wins.
    // A unit price that cannot reproduce it is replaced by one that can;
    // when no unit price can, the line becomes one unit at the printed total.
    const derivedUnit = unitPriceCentsForLineTotal(quantity.value as number, lineTotal.value as number);
    if (derivedUnit !== null) {
      items.push({
        description,
        quantity: r.quantity as number,
        unitPriceCents: derivedUnit,
        totalCents: lineTotal.value,
        icon,
        splitMode,
      });
    } else {
      items.push({
        description,
        quantity: 1,
        unitPriceCents: lineTotal.value,
        totalCents: lineTotal.value,
        icon,
        splitMode,
      });
    }
  }

  const printedSubtotal = parseExpenseCents(parsed.printedSubtotalCents ?? 0, "allow");
  const total = parseExpenseCents(parsed.totalCents ?? 0, "allow");
  if (!printedSubtotal.ok || !total.ok) {
    throw new Error("Gemini returned invalid receipt money");
  }

  return {
    merchant,
    items,
    printedSubtotalCents: printedSubtotal.value,
    adjustments: readAdjustments(parsed.adjustments),
    totalCents: total.value,
  };
}
