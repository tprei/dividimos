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
  serviceFeeBasisPoints: 1_000,
  fixedFeesCents: 0,
  totalCents: 25_289,
};

export const splitModes = {
  "/api/receipt/split-modes": {
    modes: receipt.items.map((item) => (item.quantity > 1 ? "per_unit" : "shared")),
  },
};
