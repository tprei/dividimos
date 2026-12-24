import { motion } from "framer-motion";
import { Pencil, QrCode } from "lucide-react";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { Me } from "@/people/domain/person";

interface ProfileIdentityCardProps {
  me: Me;
  editing: boolean;
  onEdit: () => void;
  onShare: () => void;
}

export function ProfileIdentityCard({ me, editing, onEdit, onShare }: ProfileIdentityCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="flex items-center gap-4 large-text:max-[360px]:flex-wrap"
    >
      <UserAvatar
        id={me.id}
        name={me.name}
        avatarUrl={me.avatarUrl}
        size="lg"
        priority
        isBot={me.isBot}
      />
      <div className="flex-1 min-w-0 large-text:max-[360px]:order-last large-text:max-[360px]:basis-full">
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-bold truncate">{me.name}</h2>
          {!editing && (
            <button
              onClick={onEdit}
              className="-mx-2 -my-1 flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground"
              aria-label="Editar perfil"
            >
              <Pencil className="h-4 w-4" />
            </button>
          )}
        </div>
        <p className="text-sm text-muted-foreground wrap-anywhere">@{me.handle}</p>
        {me.email && (
          <p className="text-xs text-muted-foreground truncate">{me.email}</p>
        )}
      </div>
      <button
        onClick={onShare}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl large-text:max-[360px]:ml-auto bg-primary/10 text-primary-text transition-colors hover:bg-primary/20"
        aria-label="Compartilhar perfil"
      >
        <QrCode className="h-5 w-5" />
      </button>
    </motion.div>
  );
}
