"use client";

import { easeBack } from "./scene-motion";

export const CENTER_X = 120;
export const CENTER_Y = 75;
export const RADIUS_X = 96;
export const RADIUS_Y = 44;
const BASE_ANGLES = [-150, -30, 90].map((degrees) => (degrees * Math.PI) / 180);
const ORBIT_MS = 22000;

export type OrbitLayerName = "back" | "front";
export type OrbitNodes = Record<OrbitLayerName, (HTMLDivElement | null)[]>;
export type OrbitRegister = (layer: OrbitLayerName, index: number, node: HTMLDivElement | null) => void;
export type OrbitRegisterWrapper = (layer: OrbitLayerName, node: HTMLDivElement | null) => void;

interface OrbitPose {
  transform: string;
  front: boolean;
}

function orbitPose(baseAngle: number, angle: number): OrbitPose {
  const a = baseAngle + angle;
  const depth = Math.sin(a);
  const x = CENTER_X + Math.cos(a) * RADIUS_X;
  const y = CENTER_Y + depth * RADIUS_Y;
  const scale = 0.95 + (0.35 * (depth + 1)) / 2;
  return {
    transform: `translate(${(((x - 15) / 30) * 100).toFixed(3)}%, ${(((y - 15) / 30) * 100).toFixed(3)}%) scale(${scale.toFixed(3)})`,
    front: depth > 0,
  };
}

export const BASE_POSES = BASE_ANGLES.map((baseAngle) => orbitPose(baseAngle, 0));

const ORBIT_KEYFRAMES = Array.from({ length: 73 }, (_, k) => ({
  transform: orbitPose(0, (Math.PI * 2 * k) / 72).transform,
}));

const ORBIT_OPACITY: Record<OrbitLayerName, Keyframe[]> = {
  back: [
    { opacity: 0, easing: "step-end" },
    { opacity: 1, easing: "step-end", offset: 0.5 },
    { opacity: 0 },
  ],
  front: [
    { opacity: 1, easing: "step-end" },
    { opacity: 0, easing: "step-end", offset: 0.5 },
    { opacity: 1 },
  ],
};

export const GROW_KEYFRAMES = Array.from({ length: 25 }, (_, k) => ({
  transform: `scale(${easeBack(k / 24).toFixed(4)})`,
  offset: k / 24,
}));

export function createOrbitAnimations(nodes: OrbitNodes): Animation[] {
  const animations: Animation[] = [];
  for (const layer of ["back", "front"] as const) {
    BASE_ANGLES.forEach((baseAngle, index) => {
      const node = nodes[layer][index];
      if (!node) return;
      const phase = ((((baseAngle / (Math.PI * 2)) % 1) + 1) % 1) * ORBIT_MS;
      const options: KeyframeAnimationOptions = {
        duration: ORBIT_MS,
        iterations: Infinity,
        easing: "linear",
        delay: -phase,
      };
      animations.push(node.animate(ORBIT_KEYFRAMES, options));
      animations.push(node.animate(ORBIT_OPACITY[layer], options));
    });
  }
  return animations;
}
