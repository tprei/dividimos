"use client";

import { Download, FileText, LifeBuoy, Lock, Receipt, Settings, Shield } from "lucide-react";
import Link from "next/link";
import { useContext, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ProfileIdentityCard } from "@/account/ui/profile/profile-identity-card";
import { ProfilePixRow } from "@/account/ui/profile/profile-pix-row";
import { ProfilePreferences } from "@/account/ui/profile/profile-preferences";
import { ProfileShareModal } from "@/account/ui/profile/profile-share-modal";
import { ProfileSignOut } from "@/account/ui/profile/profile-sign-out";
import { ProfileSkeleton } from "@/account/ui/profile/profile-skeleton";
import type { Me } from "@/people/domain/person";
import { useMe } from "@/people/ui/use-me";
import { PixKeyDialog } from "@/settlements/ui/pix-key/pix-key-dialog";
import { InstallContext } from "@/shared/device/install";
import { IconButton } from "@/shared/ui/icon-button";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { SettingRow } from "@/shared/ui/setting-row";
import { useAppStore } from "@/store/app-store";

export function ProfileScreen() {
  const me = useMe();
  return me ? <Profile key={me.id} me={me} /> : <ProfileSkeleton />;
}

function Profile({ me }: { me: Me }) {
  const ownPix = useAppStore((state) => state.ownPix);
  const install = useContext(InstallContext);
  const [pixOpen, setPixOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  return (
    <div className="mx-auto max-w-lg">
      <ScreenHeader
        title="Perfil"
        action={
          <IconButton
            nativeButton={false}
            role="link"
            aria-label="Configurações"
            render={<Link href="/app/settings" />}
          >
            <Settings className="size-5" />
          </IconButton>
        }
      />
      <div className="space-y-6 px-4 pt-1 pb-6">
        <ProfileIdentityCard me={me} onShare={() => setShareOpen(true)} />

        <section>
          <SectionHeading title="Conta" />
          <SectionCard>
            <ProfilePixRow status={ownPix} onOpen={() => setPixOpen(true)} />
            <SettingRow icon={Receipt} title="Minhas contas" href="/app/bills" />
            {install && (
              <SettingRow
                icon={Download}
                title={install.pending ? "Instalando…" : "Instalar no celular"}
                disabled={install.pending}
                onClick={() => void install.start()}
              />
            )}
            <SettingRow icon={Lock} title="Login e segurança" href="/app/settings#seguranca" />
          </SectionCard>
        </section>

        <ProfilePreferences />

        <section>
          <SectionHeading title="Ajuda" />
          <SectionCard>
            <SettingRow icon={LifeBuoy} title="Suporte" href="/suporte" />
            <SettingRow icon={FileText} title="Termos de uso" href="/terms" />
            <SettingRow icon={Shield} title="Privacidade" href="/privacy" />
          </SectionCard>
        </section>

        <ProfileSignOut />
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
        onSaved={() => {
          if (alive.current) toast.success("Chave Pix atualizada");
        }}
      />
    </div>
  );
}
