import { motion } from "framer-motion";
import { Bell, ChevronRight, Moon, Receipt, Sparkles } from "lucide-react";
import Link from "next/link";
import { Label } from "@/shared/ui/label";
import { Separator } from "@/shared/ui/separator";
import { Switch } from "@/shared/ui/switch";

interface ProfilePreferencesCardProps {
  darkMode: boolean;
  onToggleDark: () => void;
  celebrations: boolean;
  onToggleCelebrations: () => void;
}

export function ProfilePreferencesCard({
  darkMode,
  onToggleDark,
  celebrations,
  onToggleCelebrations,
}: ProfilePreferencesCardProps) {
  return (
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
  );
}
