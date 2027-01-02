import type { Metadata } from "next";
import { AboutTheApp } from "@/marketing/ui/about-the-app";
import { BrazilSection } from "@/marketing/ui/brazil-section";
import { ClosingSection } from "@/marketing/ui/closing-section";
import { GroupSection } from "@/marketing/ui/group-section";
import { Hero } from "@/marketing/ui/hero";
import { InviteSection } from "@/marketing/ui/invite-section";
import { LandingFooter } from "@/marketing/ui/landing-footer";
import { LandingHeader } from "@/marketing/ui/landing-header";
import { QuestionsSection } from "@/marketing/ui/questions-section";
import { RoomSection } from "@/marketing/ui/room-section";
import { VaultSection } from "@/marketing/ui/vault-section";
import { VoiceSection } from "@/marketing/ui/voice-section";
import { WarmApp } from "@/marketing/ui/warm-app";
import { cn } from "@/shared/ui/cn";
import styles from "@/marketing/ui/landing.module.css";

export const metadata: Metadata = {
  title: { absolute: "Dividimos: app pra dividir a conta e pagar no Pix" },
  alternates: { canonical: "/" },
  verification: { google: "9vkReQxpIZ_hgqSlkD4FzIfX8tiYOkP6VMixHSjhUlU" },
};

export default function LandingPage() {
  return (
    <div className={cn("min-h-dvh overflow-x-clip", styles.page)}>
      <LandingHeader />
      <main id="main">
        <Hero />
        <RoomSection />
        <InviteSection />
        <GroupSection />
        <VoiceSection />
        <BrazilSection />
        <VaultSection />
        <QuestionsSection />
        <ClosingSection />
      </main>
      <LandingFooter />
      <AboutTheApp />
      <WarmApp />
    </div>
  );
}
