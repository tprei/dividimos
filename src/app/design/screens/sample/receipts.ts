import type { ScannedReceipt } from "@/expenses/domain/receipt";

export const receipt: ScannedReceipt = {
  merchant: "Boteco da Esquina",
  items: [
    { description: "Picanha na chapa", quantity: 1, unitPriceCents: 8_990, totalCents: 8_990, icon: "meat" },
    { description: "Porção de fritas", quantity: 1, unitPriceCents: 3_200, totalCents: 3_200, icon: "fries" },
    { description: "Chopp 300ml", quantity: 6, unitPriceCents: 1_075, totalCents: 6_450, icon: "beer" },
    { description: "Caipirinha", quantity: 2, unitPriceCents: 1_800, totalCents: 3_600, icon: "caipirinha" },
    { description: "Guaraná lata", quantity: 1, unitPriceCents: 750, totalCents: 750, icon: "soda" },
  ],
  printedSubtotalCents: 22_990,
  adjustments: [{ label: "Serviço 10%", kind: "service_fee", amountCents: 2_299, percentBasisPoints: 1_000 }],
  totalCents: 25_289,
};

const deliveredDishes: ScannedReceipt["items"] = [
  { description: "Strogonoff de frango", quantity: 1, unitPriceCents: 4_500, totalCents: 4_500, icon: "chicken" },
  { description: "Feijoada individual", quantity: 1, unitPriceCents: 4_500, totalCents: 4_500, icon: "plate" },
  { description: "Parmegiana de berinjela", quantity: 1, unitPriceCents: 3_999, totalCents: 3_999, icon: "plate" },
  { description: "Filé com fritas", quantity: 1, unitPriceCents: 4_999, totalCents: 4_999, icon: "meat" },
];

export const discountedReceipt: ScannedReceipt = {
  merchant: "Cantina da Praça",
  items: deliveredDishes,
  printedSubtotalCents: 17_998,
  adjustments: [
    { label: "Cupom ALMOÇO25", kind: "discount", amountCents: 2_500, percentBasisPoints: 0 },
    { label: "Taxa de serviço", kind: "service_fee", amountCents: 199, percentBasisPoints: 0 },
  ],
  totalCents: 15_697,
};

export const missingItemReceipt: ScannedReceipt = {
  merchant: "Sabor do Sertão",
  items: [
    { description: "Caldinho de feijão", quantity: 1, unitPriceCents: 2_990, totalCents: 2_990, icon: "soup" },
    { description: "Baião de dois", quantity: 1, unitPriceCents: 4_290, totalCents: 4_290, icon: "plate" },
  ],
  printedSubtotalCents: 10_480,
  adjustments: [
    { label: "Taxa de entrega", kind: "delivery_fee", amountCents: 500, percentBasisPoints: 0 },
    { label: "Cupom", kind: "discount", amountCents: 1_200, percentBasisPoints: 0 },
  ],
  totalCents: 9_780,
};

export const leftOverReceipt: ScannedReceipt = {
  merchant: "Cantina da Praça",
  items: deliveredDishes,
  printedSubtotalCents: 0,
  adjustments: [],
  totalCents: 15_697,
};
