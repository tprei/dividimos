"use client";

import { useState } from "react";
import { BRAND } from "@/shared/kernel/brand";
import { haptics } from "@/shared/device/haptics";
import { BrandMark } from "@/shared/ui/brand-mark";
import { cn } from "@/shared/ui/cn";
import styles from "./login-brand.module.css";

interface LoginBrandProps {
  awake: boolean;
}

export function LoginBrand({ awake }: LoginBrandProps) {
  const [pokes, setPokes] = useState(0);
  const [sways, setSways] = useState(0);

  const poke = () => {
    haptics.tap();
    setPokes(pokes + 1);
  };

  return (
    <button
      type="button"
      aria-label={BRAND.domain}
      onClick={poke}
      className="flex touch-manipulation flex-col items-center rounded-intro-control outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span aria-hidden="true" data-awake={awake} className={styles.brand}>
        <span className={styles.float} onAnimationIteration={() => setSways(sways + 1)}>
          <span key={pokes} className={styles.hop}>
            <BrandMark state={sways % 2 === 1 ? "blinking" : "logo"} className={styles.mark} />
          </span>
        </span>
        <span className={styles.shadow} />
        <span
          key={pokes}
          className={cn(
            styles.wordmark,
            "text-auth-story-title-wide leading-none font-extrabold intro-tiny:text-auth-story-title",
          )}
        >
          <span>divid</span>
          <span>imos</span>
          <span className="text-primary-text">.ai</span>
        </span>
      </span>
    </button>
  );
}
