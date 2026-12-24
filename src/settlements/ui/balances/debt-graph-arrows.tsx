export function DebtGraphArrows() {
  return (
    <defs>
      <marker
        id="arrow-primary"
        markerWidth="8"
        markerHeight="8"
        refX="4"
        refY="2"
        orient="auto"
      >
        <path d="M 0 0 L 4 2 L 0 4 Z" className="fill-primary" />
      </marker>
      <marker
        id="arrow-success"
        markerWidth="8"
        markerHeight="8"
        refX="4"
        refY="2"
        orient="auto"
      >
        <path d="M 0 0 L 4 2 L 0 4 Z" className="fill-success" />
      </marker>
      <marker
        id="arrow-muted"
        markerWidth="8"
        markerHeight="8"
        refX="4"
        refY="2"
        orient="auto"
      >
        <path d="M 0 0 L 4 2 L 0 4 Z" className="fill-muted-foreground" />
      </marker>
      <marker
        id="arrow-destructive"
        markerWidth="8"
        markerHeight="8"
        refX="4"
        refY="2"
        orient="auto"
      >
        <path d="M 0 0 L 4 2 L 0 4 Z" className="fill-destructive" />
      </marker>
    </defs>
  );
}
