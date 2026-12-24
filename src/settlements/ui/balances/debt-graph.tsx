"use client";

import { AnimatePresence, useReducedMotion } from "framer-motion";
import { CheckCheck, Eye } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { displayNames } from "@/people/domain/display-name";
import type { DebtEdge } from "@/ledger/domain/balances";
import { formatBRL } from "@/shared/kernel/cents";
import { DebtGraphArrows } from "./debt-graph-arrows";
import { GraphEdge, type EdgeAnimationMode } from "./debt-graph-edge";
import { getNodePosition, VIEWBOX } from "./debt-graph-geometry";
import { GraphNode, type DebtGraphNode } from "./debt-graph-node";
import { useRawEdgePhase } from "./use-raw-edge-phase";

interface DebtGraphProps {
  participants: DebtGraphNode[];
  viewerId?: string;
  edges: DebtEdge[];
  rawEdges?: DebtEdge[];
  replayKey?: number;
  selected?: { from: string; to: string } | null;
  onSelectEdge?: (edge: { from: string; to: string } | null) => void;
  highlightEdge?: { from: string; to: string };
  fadingEdges?: { from: string; to: string }[];
  dimOthers?: boolean;
}

export function DebtGraph({
  participants,
  viewerId,
  edges,
  rawEdges,
  replayKey = 0,
  selected = null,
  onSelectEdge,
  highlightEdge,
  fadingEdges = [],
  dimOthers = false,
}: DebtGraphProps) {
  const reducedMotion = useReducedMotion();
  const labels = displayNames(participants, { style: "short", viewerId });
  const accessibleLabels = displayNames(participants, { style: "full" });
  const hasRawPhase = rawEdges !== undefined;
  const animateRaw = hasRawPhase && !reducedMotion;
  const mode: EdgeAnimationMode = !hasRawPhase
    ? "draw"
    : animateRaw
      ? "crossfade"
      : "instant";
  const { showingRaw, toggleRawView } = useRawEdgePhase({ replayKey, animateRaw });
  const displayedEdges = showingRaw && rawEdges ? rawEdges : edges;

  const positions = participants.map((_, i) =>
    getNodePosition(i, participants.length),
  );

  const positionMap = new Map(
    participants.map((p, i) => [p.id, positions[i]]),
  );

  const isHighlighted = (fromId: string, toId: string) =>
    (highlightEdge?.from === fromId && highlightEdge?.to === toId) ||
    (selected !== null && selected.from === fromId && selected.to === toId);

  const isFading = (fromId: string, toId: string) =>
    fadingEdges.some((e) => e.from === fromId && e.to === toId);

  function handleSelectEdge(fromId: string, toId: string) {
    if (!onSelectEdge) return;
    if (selected && selected.from === fromId && selected.to === toId) {
      onSelectEdge(null);
      return;
    }
    onSelectEdge({ from: fromId, to: toId });
  }

  function handleSelectNode(nodeId: string) {
    if (!onSelectEdge) return;
    const edge = displayedEdges.find(
      (e) => e.fromUserId === nodeId || e.toUserId === nodeId,
    );
    if (!edge) {
      onSelectEdge(null);
      return;
    }
    handleSelectEdge(edge.fromUserId, edge.toUserId);
  }

  return (
    <>
      <svg
        viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}
        className="w-full max-w-xs mx-auto"
        role="group"
        aria-label="Grafo de dívidas"
      >
        <DebtGraphArrows />

        <AnimatePresence>
          {displayedEdges.map((edge) => {
            const fromPos = positionMap.get(edge.fromUserId);
            const toPos = positionMap.get(edge.toUserId);
            if (!fromPos || !toPos) return null;

            const highlighted = isHighlighted(edge.fromUserId, edge.toUserId);
            const fading = isFading(edge.fromUserId, edge.toUserId);
            const dimmed = dimOthers && !(highlighted || fading);
            const hasReverse = displayedEdges.some(
              (e) => e.fromUserId === edge.toUserId && e.toUserId === edge.fromUserId,
            );
            const fromName = accessibleLabels.get(edge.fromUserId);
            const toName = accessibleLabels.get(edge.toUserId);

            return (
              <GraphEdge
                key={`${edge.fromUserId}->${edge.toUserId}`}
                edge={edge}
                fromPos={fromPos}
                toPos={toPos}
                hasReverse={hasReverse}
                highlighted={highlighted}
                fading={fading}
                dimmed={dimmed}
                mode={mode}
                label={`${fromName} paga ${formatBRL(edge.amountCents)} para ${toName}`}
                onActivate={
                  onSelectEdge
                    ? () => handleSelectEdge(edge.fromUserId, edge.toUserId)
                    : undefined
                }
              />
            );
          })}
        </AnimatePresence>

        {participants.map((participant, i) => (
          <GraphNode
            key={participant.id}
            participant={participant}
            position={positions[i]}
            label={labels.get(participant.id)}
            accessibleLabel={accessibleLabels.get(participant.id)}
            onSelect={onSelectEdge ? () => handleSelectNode(participant.id) : undefined}
          />
        ))}
      </svg>
      {hasRawPhase && (
        <div className="flex justify-center pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={toggleRawView}
          >
            {showingRaw ? (
              <CheckCheck data-icon="inline-start" />
            ) : (
              <Eye data-icon="inline-start" />
            )}
            {showingRaw ? "Ver plano simplificado" : "Ver dívidas originais"}
          </Button>
        </div>
      )}
    </>
  );
}
