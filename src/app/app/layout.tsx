import { AppShell } from "@/shell/ui/frame/app-shell";

export const dynamic = "force-static";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
