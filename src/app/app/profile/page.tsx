"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  Bell,
  Check,
  ChevronRight,
  FileText,
  LogOut,
  Moon,
  Pencil,
  QrCode,
  Receipt,
  Shield,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { PixKeyDialog } from "@/settlements/ui/pix-key/pix-key-dialog";
import { ProfileShareModal } from "@/account/ui/profile/profile-share-modal";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Skeleton } from "@/shared/ui/skeleton";
import { UserAvatar } from "@/people/ui/user-avatar";
import { ProfileSkeleton } from "@/account/ui/profile/profile-skeleton";
import { Chip } from "@/shared/ui/chip";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Separator } from "@/shared/ui/separator";
import { Switch } from "@/shared/ui/switch";
import { useMe } from "@/people/ui/use-me";
import { useSignOut } from "@/account/ui/settings/use-sign-out";
import { useAppStore } from "@/store/app-store";
import { readThemePreference, resolveTheme, setThemePreference } from "@/shared/device/theme";
import { readCelebrationPreference, setCelebrationPreference } from "@/shared/ui/celebration-preference";
import { updateProfile } from "@/account/application/update-profile";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { selectVaultOwnPix } from "@/settlements/application/keep-pix-shared";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";
import type { Me } from "@/people/domain/person";

const pixKeyTypeLabels: Record<string, string> = {
  cpf: "CPF",
  email: "E-mail",
  phone: "Telefone",
  random: "Chave aleatória",
};

type PixCardCopy = {
  text: string;
  chip: string | null;
  action: string;
  enabled: boolean;
};

function pixCardCopy(status: OwnPixStatus): PixCardCopy {
  switch (status.kind) {
    case "ready":
      return {
        text: status.hint,
        chip: pixKeyTypeLabels[status.type],
        action: "Alterar chave",
        enabled: true,
      };
    case "missing":
      return {
        text: "Nenhuma chave cadastrada",
        chip: null,
        action: "Cadastrar chave",
        enabled: true,
      };
    case "loading":
      return {
        text: "Carregando sua chave Pix…",
        chip: null,
        action: "Alterar chave",
        enabled: false,
      };
    case "locked":
      return {
        text: "Desbloqueie sua conta neste aparelho para ver sua chave Pix.",
        chip: null,
        action: "Alterar chave",
        enabled: false,
      };
    case "invalid":
      return {
        text: "Não deu para abrir sua chave Pix. Cadastre de novo.",
        chip: null,
        action: "Cadastrar chave",
        enabled: true,
      };
    case "error":
      return {
        text: "Não deu para carregar sua chave Pix agora.",
        chip: null,
        action: "Alterar chave",
        enabled: true,
      };
  }
}

export default function ProfilePage() {
  const me = useMe();
  const [darkMode, setDarkMode] = useState(() => {
    if (typeof document === "undefined") return false;
    return (
      resolveTheme(readThemePreference(), window.matchMedia("(prefers-color-scheme: dark)").matches) ===
      "dark"
    );
  });

  const [celebrations, setCelebrations] = useState(() => {
    if (typeof document === "undefined") return true;
    return readCelebrationPreference();
  });

  const toggleDark = () => {
    const next = !darkMode;
    setDarkMode(next);
    setThemePreference(next ? "dark" : "light");
  };

  const toggleCelebrations = () => {
    const next = !celebrations;
    setCelebrations(next);
    setCelebrationPreference(next);
  };

  if (!me) {
    return <ProfileSkeleton />;
  }

  return (
    <AuthenticatedProfilePage
      key={me.id}
      me={me}
      darkMode={darkMode}
      onToggleDark={toggleDark}
      celebrations={celebrations}
      onToggleCelebrations={toggleCelebrations}
    />
  );
}

function AuthenticatedProfilePage({
  me,
  darkMode,
  onToggleDark,
  celebrations,
  onToggleCelebrations,
}: {
  me: Me;
  darkMode: boolean;
  onToggleDark: () => void;
  celebrations: boolean;
  onToggleCelebrations: () => void;
}) {
  const router = useRouter();
  const { pending: signOutPending, error: signOutError, signOut } = useSignOut();
  const ownPix = useAppStore(selectVaultOwnPix);
  const pixCard = pixCardCopy(ownPix);

  const [editingProfile, setEditingProfile] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [handleInput, setHandleInput] = useState("");
  const [profileError, setProfileError] = useState("");
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const [pixOpen, setPixOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const handleSignOut = async () => {
    const result = await signOut();
    if (result.ok) router.replace("/auth");
  };

  const startEditProfile = () => {
    setNameInput(me.name);
    setHandleInput(me.handle);
    setProfileError("");
    setEditingProfile(true);
  };

  const handleSaveProfile = async () => {
    const cleanName = nameInput.trim();
    const cleanHandle = handleInput.trim().replace(/^@/, "");
    if (!cleanName || !cleanHandle) return;

    setIsSavingProfile(true);
    setProfileError("");

    try {
      await updateProfile({ name: cleanName, handle: cleanHandle });
      if (!aliveRef.current) return;
      toast.success("Perfil atualizado");
      setEditingProfile(false);
    } catch (err) {
      if (!aliveRef.current) return;
      setProfileError(requestErrorMessage(err));
    } finally {
      if (aliveRef.current) {
        setIsSavingProfile(false);
      }
    }
  };

  const handlePixSaved = () => {
    if (!aliveRef.current) return;
    toast.success("Chave Pix atualizada");
  };

  return (
    <div className="mx-auto max-w-lg">
      <ScreenHeader title="Perfil" action={<IconButton nativeButton={false} role="link" aria-label="Configurações" render={<Link href="/app/settings" />}><Settings className="size-5" /></IconButton>} />
      <div className="px-4 pb-6">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="flex items-center gap-4"
      >
        <UserAvatar
          name={me.name}
          avatarUrl={me.avatarUrl}
          size="lg"
          priority
          isBot={me.isBot}
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold truncate">{me.name}</h2>
            {!editingProfile && (
              <button
                onClick={startEditProfile}
                className="-mx-2 -my-1 flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground"
                aria-label="Editar perfil"
              >
                <Pencil className="h-4 w-4" />
              </button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">@{me.handle}</p>
          {me.email && (
            <p className="text-xs text-muted-foreground truncate">{me.email}</p>
          )}
        </div>
        <button
          onClick={() => setShareOpen(true)}
          className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors hover:bg-primary/20"
          aria-label="Compartilhar perfil"
        >
          <QrCode className="h-5 w-5" />
        </button>
      </motion.div>

      <AnimatePresence>
        {editingProfile && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="mt-4 overflow-hidden rounded-2xl border bg-card p-4 space-y-3"
          >
            <div className="space-y-1">
              <Label htmlFor="profile-name" className="text-xs font-medium">
                Nome
              </Label>
              <Input
                id="profile-name"
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  setProfileError("");
                }}
                placeholder="Seu nome"
                autoFocus
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="profile-handle" className="text-xs font-medium">
                Handle (@)
              </Label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                  @
                </span>
                <Input
                  id="profile-handle"
                  className="pl-7"
                  value={handleInput}
                  onChange={(e) => {
                    setHandleInput(e.target.value.replace(/^@/, ""));
                    setProfileError("");
                  }}
                  placeholder="seu_usuario"
                />
              </div>
            </div>

            {profileError && (
              <p className="text-xs text-destructive">{profileError}</p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setEditingProfile(false);
                  setProfileError("");
                }}
                disabled={isSavingProfile}
                className="gap-1"
              >
                <X className="h-3.5 w-3.5" />
                Cancelar
              </Button>
              <Button
                size="sm"
                onClick={handleSaveProfile}
                disabled={!nameInput.trim() || !handleInput.trim()}
                pending={isSavingProfile}
                pendingLabel="Salvando…"
                className="gap-1"
              >
                <Check className="h-3.5 w-3.5" />
                Salvar
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1, duration: 0.4 }}
        className="mt-8"
      >
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Chave Pix
        </h2>
        <div className="rounded-2xl border bg-card">
          {ownPix.kind === "loading" ? (
            <div role="status" aria-label={pixCard.text} className="flex items-center gap-3 px-4 py-3">
              <Skeleton variant="shimmer" className="size-10 shrink-0 rounded-full" />
              <Skeleton variant="shimmer" className="h-3 flex-1" />
            </div>
          ) : (
            <div className="flex items-center gap-3 px-4 py-3">
              <div className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                <QrCode className="size-5" />
              </div>
              <p className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
                {pixCard.text}
              </p>
              {pixCard.chip && <Chip tone="primary">{pixCard.chip}</Chip>}
            </div>
          )}
          <div className="px-4 pb-3">
            <Button
              variant="outline"
              className="w-full"
              disabled={!pixCard.enabled}
              onClick={() => setPixOpen(true)}
            >
              {pixCard.action}
            </Button>
          </div>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.15, duration: 0.4 }}
        className="mt-8"
      >
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Preferências
        </h2>
        <div className="space-y-1 rounded-2xl border bg-card">
          <div className="flex items-center justify-between p-4">
            <div className="flex items-center gap-3">
              <Moon className="h-5 w-5 text-muted-foreground" />
              <Label htmlFor="dark-mode" className="cursor-pointer font-medium">
                Modo escuro
              </Label>
            </div>
            <Switch
              id="dark-mode"
              checked={darkMode}
              onCheckedChange={onToggleDark}
            />
          </div>
          <Separator />
          <div className="flex items-center justify-between p-4">
            <div className="flex items-center gap-3">
              <Sparkles className="h-5 w-5 text-muted-foreground" />
              <Label htmlFor="celebrations" className="cursor-pointer font-medium">
                Animações
              </Label>
            </div>
            <Switch
              id="celebrations"
              checked={celebrations}
              onCheckedChange={onToggleCelebrations}
            />
          </div>
          <Separator />
          <Link
            href="/app/settings"
            className="flex items-center justify-between p-4 transition-colors hover:bg-muted/50"
          >
            <div className="flex items-center gap-3">
              <Bell className="h-5 w-5 text-muted-foreground" />
              <span className="font-medium">Notificações</span>
            </div>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </Link>
          <Separator />
          <Link
            href="/app/bills"
            className="flex items-center justify-between p-4 transition-colors hover:bg-muted/50"
          >
            <div className="flex items-center gap-3">
              <Receipt className="h-5 w-5 text-muted-foreground" />
              <span className="font-medium">Minhas contas</span>
            </div>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </Link>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2, duration: 0.4 }}
        className="mt-8"
      >
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Segurança
        </h2>
        <div className="space-y-1 rounded-2xl border bg-card">
          <Link
            href="/terms"
            className="flex w-full items-center justify-between p-4 text-left transition-colors hover:bg-muted/50"
          >
            <div className="flex items-center gap-3">
              <FileText className="h-5 w-5 text-muted-foreground" />
              <span className="font-medium">Termos de uso</span>
            </div>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </Link>
          <Link
            href="/privacy"
            className="flex w-full items-center justify-between p-4 text-left transition-colors hover:bg-muted/50"
          >
            <div className="flex items-center gap-3">
              <Shield className="h-5 w-5 text-muted-foreground" />
              <span className="font-medium">Privacidade</span>
            </div>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </Link>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.25, duration: 0.4 }}
        className="mt-8"
      >
        {signOutError && (
          <div role="alert" className="mb-3 flex items-center justify-between gap-3 text-sm text-destructive">
            <span>{signOutError}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void handleSignOut()}
              disabled={signOutPending}
            >
              Tentar novamente
            </Button>
          </div>
        )}
        <Button
          variant="outline"
          className="w-full gap-2 text-destructive"
          onClick={() => void handleSignOut()}
          pending={signOutPending}
          pendingLabel="Saindo…"
        >
          <LogOut className="h-4 w-4" />
          Sair
        </Button>
      </motion.div>
      </div>

      <ProfileShareModal
        id={me.id}
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        handle={me.handle}
        name={me.name}
        avatarUrl={me.avatarUrl}
      />
      <PixKeyDialog
        open={pixOpen}
        onOpenChange={setPixOpen}
        me={me}
        onSaved={handlePixSaved}
      />
    </div>
  );
}
