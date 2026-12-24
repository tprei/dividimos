"use client";

import { useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  Banknote,
  BellRing,
  MessageSquare,
  Receipt,
  Users,
} from "lucide-react";
import { haptics } from "@/shared/device/haptics";
import { useMe } from "@/people/ui/use-me";
import { useAppStore } from "@/store/app-store";
import { updateProfile } from "@/account/application/update-profile";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { Separator } from "@/shared/ui/separator";
import { Switch } from "@/shared/ui/switch";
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

export function NotificationPreferencesSection() {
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
