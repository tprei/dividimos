"use client";

import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AccountSecuritySection } from "@/account/ui/settings/account-security-section";
import { AiConsentSection } from "@/account/ui/settings/ai-consent-section";
import { BlockedUsersSettings } from "@/account/ui/settings/blocked-users-settings";
import { ConfirmationsSection } from "@/account/ui/settings/confirmations-section";
import { DeleteAccountDialog } from "@/account/ui/settings/delete-account-dialog";
import { LinkedAccountsSettings } from "@/account/ui/settings/linked-accounts-settings";
import { NotificationPreferencesSection } from "@/account/ui/settings/notification-preferences-section";
import { NotificationPushSection } from "@/account/ui/settings/notification-push-section";
import { SettingsSkeleton } from "@/account/ui/settings/settings-skeleton";
import { useAccountDeletion } from "@/account/ui/settings/use-account-deletion";
import { useLinkedSection } from "@/account/ui/settings/use-linked-section";
import { RevokeAiConsentPopover } from "@/expenses/ui/consent/revoke-ai-consent-popover";
import { useAiConsent } from "@/expenses/ui/consent/use-ai-consent";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { usePushNotifications } from "@/notifications/ui/use-push-notifications";
import { useWebPushPreview } from "@/notifications/ui/use-web-push-preview";
import type { Me } from "@/people/domain/person";
import { useMe } from "@/people/ui/use-me";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { SettingRow } from "@/shared/ui/setting-row";

interface SettingsScreenProps {
  initialDeletionOpen: boolean;
}

export function SettingsScreen({ initialDeletionOpen }: SettingsScreenProps) {
  const me = useMe();
  const deletion = useAccountDeletion({ me, router: useRouter(), initialDeletionOpen });

  if (!me) return <SettingsSkeleton />;

  return (
    <div className="mx-auto max-w-lg md:max-w-2xl">
      <ScreenHeader back title="Configurações" />
      <SettingsSections me={me} onDeleteAccount={() => deletion.setDeletionOpen(true)} />
      <DeleteAccountDialog
        open={deletion.deletionOpen}
        state={deletion.deletionState}
        confirmed={deletion.deletionConfirmed}
        onConfirmedChange={deletion.setDeletionConfirmed}
        warningConfirmed={deletion.warningConfirmed}
        onWarningConfirmedChange={deletion.setWarningConfirmed}
        onClose={deletion.closeDeletionDialog}
        onConfirm={() => void deletion.confirmAccountDeletion()}
      />
    </div>
  );
}

function SettingsSections({ me, onDeleteAccount }: { me: Me; onDeleteAccount: () => void }) {
  const push = usePushNotifications();
  const preview = useWebPushPreview();
  const [confirmations, updateConfirmations] = useConfirmationPreferences(me.id);
  const { granted: aiConsentGranted, revoke: revokeAiConsent } = useAiConsent();
  const [revokeAnchor, setRevokeAnchor] = useState<HTMLElement | null>(null);
  const sections = useLinkedSection();

  return (
    <div ref={sections} className="space-y-6 px-4 pb-6">
      <section id="notificacoes" className="scroll-mt-4">
        <SectionHeading title="Notificações" />
        <NotificationPushSection push={push} preview={preview} />
        {push.permission !== "unsupported" && push.isSubscribed && (
          <>
            <h3 className="mt-4 mb-1 text-sm font-semibold text-muted-foreground">Avisar sobre</h3>
            <NotificationPreferencesSection key={me.id} />
          </>
        )}
      </section>

      <div id="seguranca" className="space-y-6 scroll-mt-4 empty:hidden">
        <LinkedAccountsSettings key={`linked-${me.id}`} />
        <AccountSecuritySection key={`security-${me.id}`} user={me} />
      </div>

      <AiConsentSection granted={aiConsentGranted} onRevoke={setRevokeAnchor} />
      <RevokeAiConsentPopover
        open={revokeAnchor !== null}
        anchor={revokeAnchor}
        onCancel={() => setRevokeAnchor(null)}
        onConfirm={() => {
          revokeAiConsent();
          setRevokeAnchor(null);
        }}
      />

      <ConfirmationsSection preferences={[confirmations, updateConfirmations]} />

      <BlockedUsersSettings key={me.id} />

      <SectionCard>
        <SettingRow
          icon={Trash2}
          tone="danger"
          title="Excluir sua conta do Dividimos"
          detail="Apaga seus dados pessoais e tira você de todos os grupos."
          onClick={onDeleteAccount}
        />
      </SectionCard>
    </div>
  );
}
