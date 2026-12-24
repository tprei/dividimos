"use client";

import { motion } from "framer-motion";
import { popIn } from "@/shared/ui/animations";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { usePushNotifications } from "@/notifications/ui/use-push-notifications";
import { useWebPushPreview } from "@/notifications/ui/use-web-push-preview";
import { useMe } from "@/people/ui/use-me";
import { useSignOut } from "@/account/ui/settings/use-sign-out";
import { SIGN_OUT_CHOICE, useConfirmation } from "@/shared/ui/use-confirmation";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { useAiConsent } from "@/expenses/ui/consent/use-ai-consent";
import { AiConsentSection } from "@/account/ui/settings/ai-consent-section";
import { RevokeAiConsentPopover } from "@/expenses/ui/consent/revoke-ai-consent-popover";
import { useAccountDeletion } from "@/account/ui/settings/use-account-deletion";
import { NotificationPushSection } from "@/account/ui/settings/notification-push-section";
import { NotificationPreferencesSection } from "@/account/ui/settings/notification-preferences-section";
import { ConfirmationsSection } from "@/account/ui/settings/confirmations-section";
import { SignOutSection } from "@/account/ui/settings/sign-out-section";
import { LinkedAccountsSettings } from "@/account/ui/settings/linked-accounts-settings";
import { AccountSecuritySection } from "@/account/ui/settings/account-security-section";
import { BlockedUsersSettings } from "@/account/ui/settings/blocked-users-settings";
import { DeleteAccountDialog } from "@/account/ui/settings/delete-account-dialog";
import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Skeleton } from "@/shared/ui/skeleton";

interface SettingsScreenProps {
  initialDeletionOpen: boolean;
}

export function SettingsScreen({ initialDeletionOpen }: SettingsScreenProps) {
  const me = useMe();
  const router = useRouter();
  const push = usePushNotifications();
  const preview = useWebPushPreview();
  const { pending: signOutPending, error: signOutError, signOut } = useSignOut();
  const [confirmations, updateConfirmations] = useConfirmationPreferences(me?.id ?? "");
  const {
    deletionOpen,
    setDeletionOpen,
    deletionConfirmed,
    setDeletionConfirmed,
    warningConfirmed,
    setWarningConfirmed,
    deletionState,
    closeDeletionDialog,
    confirmAccountDeletion,
  } = useAccountDeletion({ me, router, initialDeletionOpen });
  const { granted: aiConsentGranted, revoke: revokeAiConsent } = useAiConsent();
  const [revokeAnchor, setRevokeAnchor] = useState<HTMLElement | null>(null);
  const { confirm, confirmation } = useConfirmation();

  const handleSignOut = async () => {
    if (!signOutError && !(await confirm(SIGN_OUT_CHOICE))) return;
    const result = await signOut();
    if (result.ok) router.replace("/auth");
  };

  if (!me) {
    return <SettingsSkeleton />;
  }

  return (
    <div className="mx-auto max-w-lg px-4 pb-6 md:max-w-2xl">
      <div className="-mx-4"><ScreenHeader back title="Configurações" /></div>
      {push.permission !== "unsupported" && (
        <NotificationPushSection push={push} preview={preview} />
      )}

      {push.permission !== "unsupported" && push.isSubscribed && (
        <div className="mt-4">
          <h2 className="mb-3 text-lg font-bold">
            Categorias
          </h2>
          <NotificationPreferencesSection key={me.id} />
        </div>
      )}

      <motion.div
        variants={popIn} initial="hidden" animate="visible"
        className="mt-6"
      >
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
      </motion.div>

      <ConfirmationsSection preferences={[confirmations, updateConfirmations]} />

      <LinkedAccountsSettings key={`linked-${me.id}`} />

      <AccountSecuritySection key={`security-${me.id}`} user={me} />

      <BlockedUsersSettings key={me.id} />

      <motion.div
        variants={popIn} initial="hidden" animate="visible"
        className="mt-6"
      >
        <Button
          variant="ghost"
          className="w-full gap-2 text-destructive-text"
          onClick={() => setDeletionOpen(true)}
        >
          <Trash2 className="h-4 w-4" />
          Excluir sua conta do Dividimos
        </Button>
        <p className="mt-1 px-1 text-xs text-muted-foreground">
          Apagar seus dados pessoais e sair de todos os grupos.
        </p>
      </motion.div>

      <SignOutSection
        pending={signOutPending}
        error={signOutError}
        onSignOut={handleSignOut}
        confirmation={confirmation}
      />

      <DeleteAccountDialog
        open={deletionOpen}
        state={deletionState}
        confirmed={deletionConfirmed}
        onConfirmedChange={setDeletionConfirmed}
        warningConfirmed={warningConfirmed}
        onWarningConfirmedChange={setWarningConfirmed}
        onClose={closeDeletionDialog}
        onConfirm={() => void confirmAccountDeletion()}
      />
    </div>
  );
}

export function SettingsSkeleton() {
  return (
    <div role="status" aria-label="Carregando" className="mx-auto max-w-lg px-4 py-6 space-y-6">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-32 rounded-2xl" />
      <Skeleton className="h-48 rounded-2xl" />
    </div>
  );
}
