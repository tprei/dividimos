import type { Metadata } from "next";
import { BrazilSection } from "@/marketing/ui/brazil-section";
import { FxProvider } from "@/marketing/ui/click-fx";
import { FaqSection } from "@/marketing/ui/faq-section";
import { FinalCtaSection } from "@/marketing/ui/final-cta-section";
import { GroupSection } from "@/marketing/ui/group-section";
import { GuestSection } from "@/marketing/ui/guest-section";
import { Hero } from "@/marketing/ui/hero";
import { HowItWorksSection } from "@/marketing/ui/how-it-works-section";
import { LandingFooter } from "@/marketing/ui/landing-footer";
import { LandingHeader } from "@/marketing/ui/landing-header";
import { SecuritySection } from "@/marketing/ui/security-section";
import { WaysSection } from "@/marketing/ui/ways-section";
import { cn } from "@/shared/ui/cn";
import styles from "@/marketing/ui/landing.module.css";

export const metadata: Metadata = {
  title: { absolute: "Dividimos · racha a conta e paga no Pix" },
};

export default function LandingPage() {
  return (
    <div
      className={cn(
        "flex min-h-dvh flex-col overflow-x-clip",
        styles.page,
      )}
    >
      <FxProvider>
        <LandingHeader />
        <main id="main" className="flex-1">
          <Hero />
          <HowItWorksSection />
          <GuestSection />
          <GroupSection />
          <WaysSection />
          <BrazilSection />
          <SecuritySection />
          <FaqSection />
          <FinalCtaSection />
        </main>
        <LandingFooter />
      </FxProvider>
    </div>
  );
}
