import { BOOT_SPLASH_HANDOFF_SCRIPT, BOOT_SPLASH_ID } from "@/shared/device/boot-splash";
import styles from "@/shell/ui/frame/boot-splash.module.css";

function Bar({ className }: { className: string }) {
  return <rect className={className} x="-2.5" y="-8" width="5" height="16" rx="2.5" />;
}

export function BootSplash() {
  return (
    <>
      <div id={BOOT_SPLASH_ID} aria-hidden="true" className={styles.splash}>
        <svg viewBox="0 0 24 24" className={styles.mark}>
          <g transform="translate(12 12)">
            <g className={styles.spin}>
              <g className={styles.zoom}>
                <Bar className={styles.page} />
                <g className={styles.white}>
                  <Bar className={styles.logo} />
                </g>
                <circle className={styles.logo} cx="-8" r="3" />
                <circle className={styles.logo} cx="8" r="3" />
              </g>
            </g>
          </g>
        </svg>
      </div>
      <script dangerouslySetInnerHTML={{ __html: BOOT_SPLASH_HANDOFF_SCRIPT }} />
    </>
  );
}
