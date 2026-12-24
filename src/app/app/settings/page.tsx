"use client";

import { motion } from "framer-motion";
import { popIn } from "@/shared/ui/animations";
import { haptics } from "@/shared/device/haptics";
import {
  Bell,
  BellOff,
  Banknote,
  LogOut,
  MessageSquare,
  Trash2,
  Receipt,
  Users,
  BellRing,
} from "lucide-react";
import { Suspense, useCallback, useId, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { usePushNotifications } from "@/notifications/ui/use-push-notifications";
import { useWebPushPreview } from "@/notifications/ui/use-web-push-preview";
import { pushFailureMessage, type PushFailure } from "@/shared/kernel/push-failure";
import { useMe } from "@/people/ui/use-me";
import { useSignOut } from "@/account/ui/settings/use-sign-out";
import { SIGN_OUT_CHOICE, useConfirmation } from "@/shared/ui/use-confirmation";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { isScanDraftChoice } from "@/expenses/infrastructure/confirmation-preferences";
import { useAiConsent } from "@/expenses/ui/consent/use-ai-consent";
import { AiConsentSection } from "@/account/ui/settings/ai-consent-section";
import { RevokeAiConsentPopover } from "@/expenses/ui/consent/revoke-ai-consent-popover";
import { useAppStore } from "@/store/app-store";
import { updateProfile } from "@/account/application/update-profile";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { getAuthGeneration } from "@/shared/backend/session";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { Switch } from "@/shared/ui/switch";
import { SelectField } from "@/shared/ui/select-field";
import { AccountSecuritySection } from "@/account/ui/settings/account-security-section";
import { BlockedUsersSettings } from "@/account/ui/settings/blocked-users-settings";
import { LinkedAccountsSettings } from "@/account/ui/settings/linked-accounts-settings";
import { Separator } from "@/shared/ui/separator";
import { Skeleton } from "@/shared/ui/skeleton";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { DeleteAccountDialog, type DeleteAccountDialogState } from "@/account/ui/settings/delete-account-dialog";
import { AccountDeletionOutcomeUnknownError, AccountLocalWipeError, deleteAccount, previewAccountDeletion } from "@/account/application/delete-account";
import type { NotificationCategory } from "@/people/domain/notification-preferences";
import type { LucideIcon } from "lucide-react";

interface CategoryConfig {
  key: NotificationCategory;
  label: string;
  description: string;
  icon: LucideIcon;
}

const CATEGORIES: CategoryConfig[] = [
  {
    key: "expenses",
    label: "Contas",
    description: "Contas novas, editadas ou excluídas",
    icon: Receipt,
  },
  {
    key: "settlements",
    label: "Pagamentos",
    description: "Quando alguém registra um pagamento",
    icon: Banknote,
  },
  {
    key: "nudges",
    label: "Lembretes",
    description: "Quando alguém pede que você pague",
    icon: BellRing,
  },
  {
    key: "groups",
    label: "Grupos",
    description: "Convites e novos membros",
    icon: Users,
  },
  {
    key: "messages",
    label: "Mensagens",
    description: "Mensagens diretas",
    icon: MessageSquare,
  },
];

const SCAN_DRAFT_CHOICE_OPTIONS = [
  { value: "ask", label: "Perguntar" },
  { value: "replace", label: "Substituir o rascunho" },
  { value: "keep", label: "Manter o rascunho" },
];

function SettingsPageContent() {
  const me = useMe();
  const router = useRouter();
  const {
    permission,
    isSubscribed,
    isLoading: pushLoading,
    subscribe,
    unsubscribe,
    error: pushError,
    retry: pushRetry,
  } = usePushNotifications();
  const [pushRetrying, setPushRetrying] = useState(false);
  async function retryPush() {
    setPushRetrying(true);
    try {
      await pushRetry();
    } finally {
      setPushRetrying(false);
    }
  }
  const preview = useWebPushPreview();
  const { pending: signOutPending, error: signOutError, signOut } = useSignOut();
  const [confirmations, updateConfirmations] = useConfirmationPreferences(me?.id ?? "");
  const searchParams = useSearchParams();
  const [deletionOpen, setDeletionOpen] = useState(searchParams.get("excluir") === "1");
  const [deletionConfirmed, setDeletionConfirmed] = useState(false);
  const [warningConfirmed, setWarningConfirmed] = useState(false);
  const [deletionState, setDeletionState] = useState<DeleteAccountDialogState>({ status: "idle" });
  const [deletionOwnerId, setDeletionOwnerId] = useState(me?.id);

  const closeDeletionDialog = useCallback(() => {
    setDeletionOpen(false);
    setDeletionConfirmed(false);
    setWarningConfirmed(false);
    setDeletionState({ status: "idle" });
  }, []);

  // The typed confirmations were given for the account that was on screen. A
  // different owner must confirm from scratch instead of inheriting them.
  if (deletionOwnerId !== me?.id) {
    setDeletionOwnerId(me?.id);
    setDeletionConfirmed(false);
    setWarningConfirmed(false);
    setDeletionState({ status: "idle" });
  }

  const runAccountDeletion = useCallback(async () => {
    if (me === null) return;
    const ownerId = me.id;
    // The epoch this flow starts under. Once its own sign-out runs, the
    // deletion confirms the epoch it left behind instead, so an account that
    // took over mid-flight keeps its screen and its navigation.
    let settledAuth = getAuthGeneration();
    setDeletionState({ status: "loading" });
    try {
      const result = await deleteAccount(ownerId, (auth) => {
        settledAuth = auth;
      });
      if (getAuthGeneration() !== settledAuth) {
        // Another epoch owns the screen. The confirmed account's data is
        // already erased locally; a route, toast or dialog state here would
        // speak for the wrong owner, so a real failure is reported, not
        // dropped.
        if (!result.ok) {
          console.error("[settings] account deletion failed after the screen changed owner:", result);
        }
        return;
      }
      if (result.ok) {
        setDeletionState({ status: "success" });
        router.replace("/excluir-conta?excluida=1");
        return;
      }
      if (result.code === "auth_delete_failed") {
        setDeletionState({
          status: "error",
          committed: true,
          message: "Seus dados já foram apagados ou anonimizados. Falta encerrar o acesso. Tente novamente.",
        });
        return;
      }
      if (result.code === "apple_revoke_failed") {
        setDeletionState({
          status: "error",
          committed: true,
          message: "Seus dados já foram apagados ou anonimizados. Falta revogar o acesso na Apple. Tente novamente.",
        });
        return;
      }
      if (result.code === "apple_reauthorization_required") {
        setDeletionState({
          status: "error",
          committed: false,
          message: "Sua conta entra com a Apple. Pra excluir, confirme com a Apple no app do Dividimos no iPhone.",
        });
        return;
      }
      if (result.code === "unauthenticated") {
        setDeletionState({
          status: "error",
          committed: false,
          message: "Sua sessão foi encerrada. Entre de novo para verificar se a exclusão foi concluída.",
        });
        return;
      }
      setDeletionState({
        status: "error",
        committed: false,
        message: "Não deu para excluir sua conta do Dividimos. Tente novamente.",
      });
    } catch (error) {
      if (error instanceof AccountLocalWipeError) {
        if (getAuthGeneration() === settledAuth) {
          router.replace("/excluir-conta?excluida=1&limpeza=parcial");
        } else {
          console.error("[settings] account deletion left local data behind after the screen changed owner:", error.causes);
        }
        return;
      }
      if (error instanceof AccountDeletionOutcomeUnknownError) {
        if (getAuthGeneration() === settledAuth) {
          setDeletionState({ status: "unknown", message: "Não sabemos se sua conta foi excluída. Tente de novo." });
        } else {
          console.error("[settings] account deletion outcome unknown after the screen changed owner:", error);
        }
        return;
      }
      if (getAuthGeneration() === settledAuth) {
        setDeletionState({
          status: "error",
          committed: false,
          message: "Não deu para excluir sua conta do Dividimos. Tente novamente.",
        });
      } else {
        console.error("[settings] account deletion failed after the screen changed owner:", error);
      }
    }
  }, [me, router]);

  const confirmAccountDeletion = useCallback(async () => {
    if (deletionState.status === "loading" || deletionState.status === "checking") return;
    // The confirmed deletion repeats as is: after an unknown outcome the account may already be gone, so no new preview.
    if (deletionState.status === "warning" || deletionState.status === "unknown" || (deletionState.status === "error" && deletionState.committed)) {
      await runAccountDeletion();
      return;
    }
    if (me === null) return;
    setDeletionState({ status: "checking" });
    const auth = getAuthGeneration();
    const preview = await previewAccountDeletion(me.id).catch(() => null);
    if (getAuthGeneration() !== auth) return;
    if (preview === null) {
      setDeletionState({
        status: "error",
        committed: false,
        message: "Não deu para conferir seus grupos agora. Tente novamente.",
      });
      return;
    }
    if (preview.affectedGroups.length > 0) {
      setWarningConfirmed(false);
      setDeletionState({ status: "warning", groups: preview.affectedGroups });
      return;
    }
    await runAccountDeletion();
  }, [deletionState, me, runAccountDeletion]);

  const { granted: aiConsentGranted, revoke: revokeAiConsent } = useAiConsent();
  const [revokeAnchor, setRevokeAnchor] = useState<HTMLElement | null>(null);
  const { confirm, confirmation } = useConfirmation();

  const handleSignOut = async () => {
    if (!signOutError && !(await confirm(SIGN_OUT_CHOICE))) return;
    const result = await signOut();
    if (result.ok) router.replace("/auth");
  };

  if (!me) {
    return (
      <div role="status" aria-label="Carregando" className="mx-auto max-w-lg px-4 py-6 space-y-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-48 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 pb-6 md:max-w-2xl">
      <div className="-mx-4"><ScreenHeader back title="Configurações" /></div>
      {permission !== "unsupported" && (
        <motion.div
          variants={popIn} initial="hidden" animate="visible"
          className="mt-6"
        >
          <h2 className="mb-3 text-lg font-bold">
            Notificações
          </h2>

          <div className="rounded-2xl border bg-card p-4">
            <div className="flex items-center gap-3">
              <div
                className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${
                  isSubscribed
                    ? "bg-primary/10 text-primary"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                {isSubscribed ? (
                  <Bell className="h-5 w-5" />
                ) : (
                  <BellOff className="h-5 w-5" />
                )}
              </div>
              <div className="flex-1">
                <p className="text-base font-semibold">
                  Notificações push
                </p>
                <p className="text-sm text-muted-foreground">
                  {permission === "denied"
                    ? "Permita notificações nas configurações do navegador."
                    : pushLoading ? "Atualizando..." : "Alertas de contas e pagamentos"}
                </p>
              </div>
              <Switch aria-label="Notificações push" checked={isSubscribed} disabled={pushLoading || preview.isLoading || permission === "denied"} onCheckedChange={(enabled) => {
                haptics.selectionChanged();
                if (enabled) void subscribe(); else void unsubscribe();
              }} />
            </div>

            {(pushError !== null || pushRetrying) && (
              <p role="alert" className="mt-4 text-sm text-destructive-text">
                {pushError !== null && pushFailureMessage(pushError)}
                {(pushRetrying || pushError?.retryable) && (
                  <Button variant="ghost" pending={pushRetrying} pendingLabel="Tentando novamente…" onClick={() => void retryPush()}>Tentar novamente</Button>
                )}
              </p>
            )}

            {isSubscribed && preview.available && (
              <WebPushPreviewSetting
                enabled={preview.enabled}
                disabled={pushLoading}
                isLoading={preview.isLoading}
                error={preview.error}
                onCheckedChange={(enabled) => void preview.setEnabled(enabled)}
              />
            )}
          </div>
        </motion.div>
      )}

      {permission !== "unsupported" && isSubscribed && (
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

      <motion.div
        variants={popIn} initial="hidden" animate="visible"
        className="mt-6"
      >
        <h2 className="mb-3 text-lg font-bold">
          Confirmações
        </h2>
        <div className="divide-y rounded-2xl border bg-card">
          <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
            <div>
              <p className="text-sm font-medium">Confirmar antes de desfazer um pagamento</p>
              <p className="text-xs text-muted-foreground">
                Mostra um aviso antes de marcar um registro como desfeito
              </p>
            </div>
            <Switch
              checked={confirmations.confirmVoidSettlement}
              onCheckedChange={(checked) => { haptics.selectionChanged(); updateConfirmations({ confirmVoidSettlement: checked }); }}
              aria-label="Confirmar antes de desfazer um pagamento"
            />
          </div>
          <div className="space-y-2 px-4 py-3">
            <div>
              <p className="text-sm font-medium">Nota escaneada com rascunho aberto</p>
              <p className="text-xs text-muted-foreground">
                O que fazer quando você escaneia uma nota e já tem uma conta em rascunho
              </p>
            </div>
            <SelectField
              label="Nota escaneada com rascunho aberto"
              hideLabel
              value={confirmations.scanDraftChoice}
              options={SCAN_DRAFT_CHOICE_OPTIONS}
              onChange={(value) => {
                if (isScanDraftChoice(value)) updateConfirmations({ scanDraftChoice: value });
              }}
            />
          </div>
        </div>
      </motion.div>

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

      <motion.div
        variants={popIn} initial="hidden" animate="visible"
        className="mt-6"
      >
        {signOutError && (
          <div role="alert" className="mb-3 flex items-center justify-between gap-3 text-sm text-destructive">
            <span>{signOutError}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void handleSignOut()}
            >
              Tentar novamente
            </Button>
          </div>
        )}
        <Button
          variant="outline"
          className="w-full gap-2 text-destructive-text"
          onClick={() => void handleSignOut()}
          pending={signOutPending}
          pendingLabel="Saindo…"
        >
          <LogOut className="h-4 w-4" />
          Sair da conta
        </Button>
        {confirmation}
      </motion.div>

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

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsPageContent />
    </Suspense>
  );
}

function SettingsSkeleton() {
  return (
    <div role="status" aria-label="Carregando" className="mx-auto max-w-lg px-4 py-6 space-y-6">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-32 rounded-2xl" />
      <Skeleton className="h-48 rounded-2xl" />
    </div>
  );
}

interface WebPushPreviewSettingProps {
  enabled: boolean;
  disabled: boolean;
  isLoading: boolean;
  error: PushFailure | null;
  onCheckedChange: (enabled: boolean) => void;
}

function WebPushPreviewSetting({
  enabled,
  disabled,
  isLoading,
  error,
  onCheckedChange,
}: WebPushPreviewSettingProps) {
  const id = useId();
  const errorMessage =
    error?.code === "config"
      ? "Permita notificações no navegador para mostrar o nome do grupo."
      : error?.code === "worker"
        ? "Não deu para salvar essa opção. Tente de novo."
        : error && pushFailureMessage(error);

  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t pt-4">
      <div>
        <Label id={`${id}-label`} htmlFor={id} className="leading-snug font-semibold">
          Mostrar nome do grupo nas notificações deste navegador
        </Label>
        <p id={`${id}-description`} className="mt-1 text-sm text-muted-foreground">
          O nome do grupo pode aparecer na tela bloqueada.
        </p>
      </div>
      <Switch
        id={id}
        aria-labelledby={`${id}-label`}
        aria-describedby={errorMessage ? `${id}-description ${id}-error` : `${id}-description`}
        checked={enabled}
        disabled={disabled || isLoading}
        onCheckedChange={onCheckedChange}
        className="focus-visible:ring-foreground"
      />
      {isLoading && (
        <p role="status" className="col-span-2 text-sm text-muted-foreground">Salvando...</p>
      )}
      {errorMessage && (
        <p id={`${id}-error`} role="alert" className="col-span-2 text-sm text-destructive-text">
          {errorMessage}
        </p>
      )}
    </div>
  );
}

const CATEGORY_KEYS = CATEGORIES.map((cat) => cat.key);

function emptyCategoryRecord<T>(value: T): Record<NotificationCategory, T> {
  return {
    expenses: value,
    settlements: value,
    nudges: value,
    groups: value,
    messages: value,
  };
}

function NotificationPreferencesSection() {
  const me = useMe();
  const prefs = me?.notificationPreferences ?? {};

  const chainsRef = useRef<Record<NotificationCategory, Promise<void>>>(
    emptyCategoryRecord(Promise.resolve()),
  );
  const generationsRef = useRef<Record<NotificationCategory, number>>(
    emptyCategoryRecord(0),
  );
  const intentsRef = useRef<Record<NotificationCategory, boolean>>(
    emptyCategoryRecord(true),
  );
  const pendingRef = useRef<Record<NotificationCategory, number>>(
    emptyCategoryRecord(0),
  );

  // Each category shows its own state: the switch moves immediately, but the
  // row says so until the write lands, and says so louder if it fails.
  const [saving, setSaving] = useState<Record<NotificationCategory, boolean>>(() =>
    emptyCategoryRecord(false),
  );
  const [failed, setFailed] = useState<Record<NotificationCategory, boolean>>(() =>
    emptyCategoryRecord(false),
  );

  const toggleCategory = (category: NotificationCategory) => {
    haptics.selectionChanged();
    const currentMe = useAppStore.getState().me;
    if (!currentMe) return;

    const currentVal = (currentMe.notificationPreferences ?? {})[category] !== false;
    const intent = !currentVal;

    generationsRef.current[category] += 1;
    const generation = generationsRef.current[category];
    intentsRef.current[category] = intent;
    pendingRef.current[category] += 1;
    setSaving((prev) => ({ ...prev, [category]: true }));
    setFailed((prev) => (prev[category] ? { ...prev, [category]: false } : prev));

    useAppStore.getState().patch((s) => {
      if (!s.me) return {};
      return {
        me: {
          ...s.me,
          notificationPreferences: { ...s.me.notificationPreferences, [category]: intent },
        },
      };
    });

    const previous = chainsRef.current[category];
    const task = previous.then(async () => {
      try {
        if (generationsRef.current[category] !== generation) return;
        await updateProfile({ notificationPreferences: { [category]: intent } });
      } catch (err) {
        if (generationsRef.current[category] === generation) {
          useAppStore.getState().patch((s) => {
            if (!s.me) return {};
            return {
              me: {
                ...s.me,
                notificationPreferences: {
                  ...s.me.notificationPreferences,
                  [category]: !intent,
                },
              },
            };
          });
          setFailed((prev) => ({ ...prev, [category]: true }));
          toast.error(requestErrorMessage(err));
        }
      } finally {
        pendingRef.current[category] -= 1;
        // Only the newest write for this category clears the indicator; an
        // older one finishing late says nothing about the current intent.
        if (generationsRef.current[category] === generation) {
          setSaving((prev) => ({ ...prev, [category]: false }));
        }
        const queued = CATEGORY_KEYS.filter((key) => pendingRef.current[key] > 0);
        if (queued.length > 0) {
          useAppStore.getState().patch((s) => {
            if (!s.me) return {};
            const nextPrefs = { ...s.me.notificationPreferences };
            for (const key of queued) nextPrefs[key] = intentsRef.current[key];
            return { me: { ...s.me, notificationPreferences: nextPrefs } };
          });
        }
      }
    });
    chainsRef.current[category] = task;
  };

  return (
    <div className="rounded-2xl border bg-card">
      {CATEGORIES.map((cat, i) => {
        const Icon = cat.icon;
        const enabled = prefs[cat.key] !== false;
        const isSaving = saving[cat.key];
        const hasFailed = failed[cat.key];
        return (
          <div key={cat.key}>
            {i > 0 && <Separator />}
            <div className="flex items-center justify-between p-4">
              <div className="flex items-center gap-3">
                <Icon className="h-5 w-5 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">{cat.label}</p>
                  {hasFailed ? (
                    <button
                      type="button"
                      onClick={() => toggleCategory(cat.key)}
                      className="text-xs font-medium text-destructive underline"
                    >
                      Não salvou. Tentar novamente
                    </button>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {isSaving ? "Salvando..." : cat.description}
                    </p>
                  )}
                </div>
              </div>
              <Switch
                checked={enabled}
                onCheckedChange={() => toggleCategory(cat.key)}
                aria-label={cat.label}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
