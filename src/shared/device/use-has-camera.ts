"use client";

import { useEffect, useState } from "react";

async function findCamera(): Promise<boolean> {
  if (typeof navigator.mediaDevices?.enumerateDevices !== "function") return false;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.some((device) => device.kind === "videoinput");
  } catch {
    return true;
  }
}

/** False once the device is known to have no camera. A refused permission still counts as having one. */
export function useHasCamera(): boolean {
  const [hasCamera, setHasCamera] = useState(true);

  useEffect(() => {
    let active = true;
    void findCamera().then((found) => {
      if (active) setHasCamera(found);
    });
    return () => {
      active = false;
    };
  }, []);

  return hasCamera;
}
