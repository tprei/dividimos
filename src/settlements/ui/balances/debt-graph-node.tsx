import { useId } from "react";
import { initialsOf } from "@/people/domain/display-name";
import { guestLook } from "@/people/domain/guest-look";
import { avatarStyle } from "@/people/ui/user-avatar";
import { cn } from "@/shared/ui/cn";
import styles from "./debt-graph.module.css";
import { NODE_RADIUS, TARGET_SIZE } from "./debt-graph-geometry";
import { selectable } from "./debt-graph-selectable";

export interface DebtGraphNode {
  id: string;
  name: string;
  handle?: string | null;
  isGuest?: boolean;
}

interface GraphNodeProps {
  participant: DebtGraphNode;
  position: { x: number; y: number };
  label: string | undefined;
  accessibleLabel: string | undefined;
  onSelect?: () => void;
}

export function GraphNode({ participant, position, label, accessibleLabel, onSelect }: GraphNodeProps) {
  const faceId = useId();
  const tone = avatarStyle(participant.id);

  return (
    <g {...(onSelect ? selectable(accessibleLabel ?? participant.name, onSelect) : {})}>
      <title>{participant.name}</title>
      {onSelect && (
        <rect
          x={position.x - TARGET_SIZE / 2}
          y={position.y - TARGET_SIZE / 2}
          width={TARGET_SIZE}
          height={TARGET_SIZE}
          fill="transparent"
        />
      )}
      <circle
        cx={position.x}
        cy={position.y}
        r={NODE_RADIUS}
        style={{ fill: tone.backgroundColor, stroke: tone.color }}
        strokeWidth={1.5}
      />
      {participant.isGuest ? (
        <>
          <clipPath id={faceId}>
            <circle cx={position.x} cy={position.y} r={NODE_RADIUS - 1} />
          </clipPath>
          <image
            href={`/guest-animals/${guestLook(participant.id).animal}.svg`}
            x={position.x - NODE_RADIUS}
            y={position.y - NODE_RADIUS}
            width={NODE_RADIUS * 2}
            height={NODE_RADIUS * 2}
            clipPath={`url(#${faceId})`}
            className="pointer-events-none"
          />
        </>
      ) : (
        <text
          x={position.x}
          y={position.y + 5}
          textAnchor="middle"
          className="text-sm font-semibold pointer-events-none"
          style={{ fill: tone.color }}
        >
          {initialsOf(participant.name)}
        </text>
      )}
      <text
        x={position.x}
        y={position.y + NODE_RADIUS + 13}
        textAnchor="middle"
        className={cn("fill-muted-foreground pointer-events-none", styles.graphLabel)}
      >
        {label}
      </text>
    </g>
  );
}
