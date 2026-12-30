"use client";

import { Pencil, QrCode } from "lucide-react";
import { useState } from "react";
import { ProfileEditForm } from "@/account/ui/profile/profile-edit-form";
import type { Me } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { IconButton } from "@/shared/ui/icon-button";

interface ProfileIdentityCardProps {
  me: Me;
  onShare: () => void;
}

export function ProfileIdentityCard({ me, onShare }: ProfileIdentityCardProps) {
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState(false);

  const avatar = <UserAvatar id={me.id} name={me.name} avatarUrl={me.avatarUrl} size="lg" priority isBot={me.isBot} />;

  if (editing) {
    return (
      <div className="flex items-start gap-4 max-[359px]:gap-3 large-text:max-[440px]:flex-wrap">
        {avatar}
        <div className="min-w-0 flex-1 large-text:max-[440px]:basis-full">
          <ProfileEditForm
            me={me}
            onDone={() => {
              setEditing(false);
              setEdited(true);
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-4 max-[359px]:gap-3 large-text:max-[440px]:flex-wrap">
      {avatar}
      <div className="min-w-0 flex-1 large-text:max-[440px]:order-last large-text:max-[440px]:basis-full">
        <div className="flex items-center gap-1">
          <h2
            title={me.name}
            className="line-clamp-2 min-w-0 text-xl leading-6 font-bold wrap-anywhere max-[359px]:text-lg"
          >
            {me.name}
          </h2>
          <IconButton
            aria-label="Editar perfil"
            autoFocus={edited}
            onClick={() => setEditing(true)}
            className="-my-2 text-muted-foreground"
          >
            <Pencil aria-hidden="true" />
          </IconButton>
        </div>
        <p className="text-sm text-muted-foreground wrap-anywhere">@{me.handle}</p>
        {me.email && (
          <p title={me.email} className="truncate text-xs text-muted-foreground">
            {me.email}
          </p>
        )}
      </div>
      <IconButton
        aria-label="Compartilhar perfil"
        onClick={onShare}
        className="bg-primary/10 text-primary-text hover:bg-primary/20 hover:text-primary-text dark:hover:bg-primary/20 large-text:max-[440px]:ml-auto"
      >
        <QrCode className="size-5" aria-hidden="true" />
      </IconButton>
    </div>
  );
}
