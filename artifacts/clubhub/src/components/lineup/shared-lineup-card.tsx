import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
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
  const [expanded, setExpanded] = useState(false);
  const query = useGetLineupSnapshot(snapshotId, {
    query: { queryKey: getGetLineupSnapshotQueryKey(snapshotId), enabled: !!snapshotId },
  });
  if (query.isLoading) return <div className="shared-lineup-skeleton" aria-label="Loading shared lineup" />;
  if (query.isError || !query.data) return <div className="rounded-xl border border-border/70 bg-background/70 p-3 text-xs text-muted-foreground">This shared lineup is unavailable.</div>;
  const snapshot = query.data;
  const pitchState = snapshot.state as LineupState;
  const pitchPlayers = snapshot.players as LineupPlayer[];

  return (
    <>
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className={`shared-lineup-card ${compact ? "shared-lineup-compact" : ""}`}
        aria-label={`View ${snapshot.state.title} lineup picture`}
        data-testid={`button-shared-lineup-${snapshot.id}`}
      >
        <LineupPitch state={pitchState} players={pitchPlayers} readOnly includeBench />
      </button>

      <Dialog.Root open={expanded} onOpenChange={setExpanded}>
        <Dialog.Portal>
          <Dialog.Overlay className="shared-lineup-lightbox-backdrop" />
          <Dialog.Content
            aria-describedby={undefined}
            className="shared-lineup-lightbox"
          >
            <Dialog.Title className="sr-only">{snapshot.state.title}</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                className="shared-lineup-lightbox-close"
                aria-label="Close lineup picture"
                data-testid="button-close-shared-lineup"
              >
                <X className="h-5 w-5" />
              </button>
            </Dialog.Close>
            <div className="shared-lineup-lightbox-frame">
              <LineupPitch state={pitchState} players={pitchPlayers} readOnly includeBench />
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

export function LineupMessagePreview({ body }: { body: string }) {
  const snapshotId = getLineupSnapshotId(body);
  return snapshotId ? <SharedLineupCard snapshotId={snapshotId} compact /> : null;
}
