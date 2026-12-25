import type { ReactNode } from "react";
import DeleteAccountPage from "@/app/excluir-conta/page";
import MaintenancePage from "@/app/manutencao/page";
import LandingPage from "@/app/page";
import PrivacyPage from "@/app/privacy/page";
import SupportPage from "@/app/suporte/page";
import TermsPage from "@/app/terms/page";

export const SERVER_PAGES: ReadonlyMap<string, () => ReactNode> = new Map([
  ["landing/filled", () => <LandingPage />],
  ["terms/filled", () => <TermsPage />],
  ["privacy/filled", () => <PrivacyPage />],
  ["support/filled", () => <SupportPage />],
  ["delete-account/filled", () => <DeleteAccountPage searchParams={Promise.resolve({})} />],
  ["delete-account/deleted", () => <DeleteAccountPage searchParams={Promise.resolve({ excluida: "1" })} />],
  ["maintenance/filled", () => <MaintenancePage searchParams={Promise.resolve({ reason: "maintenance" })} />],
  ["maintenance/outdated", () => <MaintenancePage searchParams={Promise.resolve({ reason: "schema_outdated" })} />],
]);
