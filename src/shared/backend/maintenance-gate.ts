/**
 * Server-side financial maintenance gate. Reads the `FINANCIAL_MAINTENANCE`
 * switch and says whether a protected financial page may be served. The proxy
 * (`src/shared/backend/proxy-session.ts`, for signed-in requests outside public
 * paths) and the room page redirect to `/manutencao` when it may not.
 *
 * It has no imports and performs no I/O beyond reading the environment.
 */

export type FinancialCompatibilityManifest = Readonly<{
  status: "maintenance" | "ready";
}>;

export type FinancialCompatibilityIssue =
  | Readonly<{ code: "maintenance" }>;

export type FinancialCompatibilityCheck =
  | Readonly<{ compatible: true }>
  | Readonly<{ compatible: false; issue: FinancialCompatibilityIssue }>;

function readFinancialCompatibilityManifest(): FinancialCompatibilityManifest {
  return {
    status: process.env.FINANCIAL_MAINTENANCE === "true" ? "maintenance" : "ready",
  };
}

export function evaluateServerFinancialGate(): FinancialCompatibilityCheck {
  const manifest = readFinancialCompatibilityManifest();
  if (manifest.status === "maintenance") {
    return { compatible: false, issue: { code: "maintenance" } };
  }
  return { compatible: true };
}
