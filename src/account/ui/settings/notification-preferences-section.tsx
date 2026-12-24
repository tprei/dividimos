"use client";

import { useRef, useState } from "react";
import toast from "react-hot-toast";
import { Banknote, BellRing, MessageSquare, Receipt, Users, type LucideIcon } from "lucide-react";
import { useMe } from "@/people/ui/use-me";
import { useAppStore } from "@/store/app-store";
import { updateProfile } from "@/account/application/update-profile";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { SectionCard } from "@/shared/ui/section-card";
import { SettingSwitch } from "@/shared/ui/setting-row";
import type { NotificationCategory } from "@/people/domain/notification-preferences";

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
    description: "Convites e gente nova",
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
    <SectionCard>
      {CATEGORIES.map((cat) => (
        <SettingSwitch
          key={cat.key}
          icon={cat.icon}
          title={cat.label}
          detail={saving[cat.key] ? "Salvando..." : cat.description}
          checked={prefs[cat.key] !== false}
          onCheckedChange={() => toggleCategory(cat.key)}
          problem={failed[cat.key] && (
            <button
              type="button"
              onClick={() => toggleCategory(cat.key)}
              className="inline-flex min-h-11 items-center text-left font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
            >
              Não salvou. Tentar novamente
            </button>
          )}
        />
      ))}
    </SectionCard>
  );
}
