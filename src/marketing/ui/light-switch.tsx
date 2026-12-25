"use client";

import { useRef } from "react";
import { haptics } from "@/shared/device/haptics";
import { switchLights, useLightsOn } from "./lights";
import styles from "./light-switch.module.css";

export function LightSwitch() {
  const lightsOn = useLightsOn();
  const iconRef = useRef<SVGSVGElement>(null);

  const flip = () => {
    haptics.tap();
    if (iconRef.current) switchLights(iconRef.current);
  };

  return (
    <button
      type="button"
      className={styles.switch}
      aria-label={lightsOn === false ? "Mudar pro modo claro" : "Mudar pro modo escuro"}
      onClick={flip}
    >
      <svg ref={iconRef} className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
        <path className={styles.moon} d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5Z" />
        <path
          className={styles.sun}
          d="M7.8 12a4.2 4.2 0 1 0 8.4 0a4.2 4.2 0 1 0-8.4 0M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"
        />
      </svg>
    </button>
  );
}
