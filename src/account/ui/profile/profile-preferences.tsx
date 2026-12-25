"use client";

import { Bell, Moon, PartyPopper, Volume2 } from "lucide-react";
import { useState } from "react";
import { hasSounds, readSoundPreference, setSoundPreference } from "@/shared/device/sounds";
import { readThemePreference, resolveTheme, setThemePreference } from "@/shared/device/theme";
import { readCelebrationPreference, setCelebrationPreference } from "@/shared/ui/celebration-preference";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { SettingRow, SettingSwitch } from "@/shared/ui/setting-row";

export function ProfilePreferences() {
  const [darkMode, setDarkMode] = useState(
    () => resolveTheme(readThemePreference(), window.matchMedia("(prefers-color-scheme: dark)").matches) === "dark",
  );
  const [celebrations, setCelebrations] = useState(readCelebrationPreference);
  const [sounds, setSounds] = useState(readSoundPreference);

  return (
    <section>
      <SectionHeading title="Preferências" />
      <SectionCard>
        <SettingRow icon={Bell} title="Notificações" href="/app/settings#notificacoes" />
        <SettingSwitch
          icon={Moon}
          title="Modo escuro"
          checked={darkMode}
          onCheckedChange={(dark) => {
            setDarkMode(dark);
            setThemePreference(dark ? "dark" : "light");
          }}
        />
        <SettingSwitch
          icon={PartyPopper}
          title="Comemorações"
          checked={celebrations}
          onCheckedChange={(on) => {
            setCelebrations(on);
            setCelebrationPreference(on);
          }}
        />
        {hasSounds() && (
          <SettingSwitch
            icon={Volume2}
            title="Sons"
            checked={sounds}
            onCheckedChange={(on) => {
              setSounds(on);
              setSoundPreference(on);
            }}
          />
        )}
      </SectionCard>
    </section>
  );
}
