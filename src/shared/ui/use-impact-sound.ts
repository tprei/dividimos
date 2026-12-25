import { useCallback, useRef, type AnimationEvent } from "react";
import { playSound, type SoundName } from "@/shared/device/sounds";

export function useImpactSound(sound: SoundName | undefined) {
  const played = useRef(false);
  return useCallback(
    (event: AnimationEvent<HTMLElement>): void => {
      if (!sound || played.current) return;
      if (!(event.target instanceof HTMLElement) || event.target.dataset.impact === undefined) return;
      played.current = true;
      playSound(sound);
    },
    [sound],
  );
}
