"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Settings } from "lucide-react";
import { PixKeyDialog } from "@/settlements/ui/pix-key/pix-key-dialog";
import { ProfileShareModal } from "@/account/ui/profile/profile-share-modal";
import { ProfileSkeleton } from "@/account/ui/profile/profile-skeleton";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { IconButton } from "@/shared/ui/icon-button";
import { useMe } from "@/people/ui/use-me";
import { useSignOut } from "@/account/ui/settings/use-sign-out";
import { useAppStore } from "@/store/app-store";
import { readThemePreference, resolveTheme, setThemePreference } from "@/shared/device/theme";
import { readCelebrationPreference, setCelebrationPreference } from "@/shared/ui/celebration-preference";
import { selectVaultOwnPix } from "@/settlements/application/keep-pix-shared";
import { useProfileEditor } from "@/account/ui/profile/use-profile-editor";
import { ProfileIdentityCard } from "@/account/ui/profile/profile-identity-card";
import { ProfileEditForm } from "@/account/ui/profile/profile-edit-form";
import { ProfilePixCard } from "@/account/ui/profile/profile-pix-card";
import { ProfilePreferencesCard } from "@/account/ui/profile/profile-preferences-card";
import { ProfileSecurityLinks } from "@/account/ui/profile/profile-security-links";
import { ProfileSignOut } from "@/account/ui/profile/profile-sign-out";
import type { Me } from "@/people/domain/person";

export function ProfileScreen() {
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

  const [pixOpen, setPixOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const aliveRef = useRef(true);
  const editor = useProfileEditor({ me, aliveRef });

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

  const handlePixSaved = () => {
    if (!aliveRef.current) return;
    toast.success("Chave Pix atualizada");
  };

  return (
    <div className="mx-auto max-w-lg">
      <ScreenHeader title="Perfil" action={<IconButton nativeButton={false} role="link" aria-label="Configurações" render={<Link href="/app/settings" />}><Settings className="size-5" /></IconButton>} />
      <div className="px-4 pb-6">
        <ProfileIdentityCard
          me={me}
          editing={editor.editingProfile}
          onEdit={editor.startEditProfile}
          onShare={() => setShareOpen(true)}
        />
        <ProfileEditForm editor={editor} />
        <ProfilePixCard status={ownPix} onOpen={() => setPixOpen(true)} />
        <ProfilePreferencesCard
          darkMode={darkMode}
          onToggleDark={onToggleDark}
          celebrations={celebrations}
          onToggleCelebrations={onToggleCelebrations}
        />
        <ProfileSecurityLinks />
        <ProfileSignOut
          pending={signOutPending}
          error={signOutError}
          onSignOut={handleSignOut}
        />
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
