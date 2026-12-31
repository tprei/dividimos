export function jsonAnswer(value: unknown): { text: string } {
  return { text: JSON.stringify(value) };
}
