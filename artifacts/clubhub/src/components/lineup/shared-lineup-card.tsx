import { Link } from "wouter";
import { ArrowUpRight } from "lucide-react";
import { useGetLineupSnapshot, getGetLineupSnapshotQueryKey } from "@workspace/api-client-react";
import { LineupPitch, type LineupPlayer, type LineupState } from "@/components/lineup/lineup-pitch";

const SNAPSHOT_ID = /^Nahreo lineup: ([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

export function isLineupShareBody(body: string) {
  return SNAPSHOT_ID.test(body);
}

export function getLineupSnapshotId(body: string) {
  return body.match(SNAPSHOT_ID)?.[1] ?? null;
}

export function SharedLineupCard({ snapshotId, compact = false }: { snapshotId: string; compact?: boolean }) {
  const query = useGetLineupSnapshot(snapshotId, {
    query: { queryKey: getGetLineupSnapshotQueryKey(snapshotId), enabled: !!snapshotId },
  });
  if (query.isLoading) return <div className="shared-lineup-skeleton" aria-label="Loading shared lineup" />;
  if (query.isError || !query.data) return <div className="rounded-xl border border-border/70 bg-background/70 p-3 text-xs text-muted-foreground">This shared lineup is unavailable.</div>;
  const snapshot = query.data;
  return (
    <Link
      href={`/lineup/shared/${encodeURIComponent(snapshot.id)}`}
      className={`shared-lineup-card ${compact ? "shared-lineup-compact" : ""}`}
      data-testid={`link-shared-lineup-${snapshot.id}`}
    >
      <div className="flex items-center justify-between gap-3 px-3 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{snapshot.state.title}</p>
          <p className="text-[11px] text-muted-foreground">{snapshot.teamName} · {snapshot.state.formation}</p>
        </div>
        <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground" />
      </div>
      <LineupPitch state={snapshot.state as LineupState} players={snapshot.players as LineupPlayer[]} readOnly includeBench />
    </Link>
  );
}

export function LineupMessagePreview({ body }: { body: string }) {
  const snapshotId = getLineupSnapshotId(body);
  return snapshotId ? <SharedLineupCard snapshotId={snapshotId} compact /> : null;
}
