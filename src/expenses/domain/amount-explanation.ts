export interface AmountOperand {
  label: string;
  cents?: number;
  people?: string[];
  op: "start" | "add" | "divide" | "multiply";
}

export interface AmountExplanation {
  operands: AmountOperand[];
  resultCents: number;
}
