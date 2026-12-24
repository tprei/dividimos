import { initialsOf } from "@/people/domain/display-name";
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

export function GraphNode({
  participant,
  position,
  label,
  accessibleLabel,
  onSelect,
}: GraphNodeProps) {
  const initials = initialsOf(participant.name);
  const tone = avatarStyle(participant.id);

  return (
    <g
      {...(onSelect
        ? selectable(accessibleLabel ?? participant.name, onSelect)
        : {})}
    >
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
        strokeDasharray={participant.isGuest ? "3 3" : undefined}
        strokeWidth={1.5}
      />
      <text
        x={position.x}
        y={position.y + 5}
        textAnchor="middle"
        className="text-sm font-semibold pointer-events-none"
        style={{ fill: tone.color }}
      >
        {initials}
      </text>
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
