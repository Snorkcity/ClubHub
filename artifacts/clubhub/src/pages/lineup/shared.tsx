import { Link, useParams } from "wouter";
import { ArrowLeft, CalendarDays, ShieldCheck } from "lucide-react";
import { useGetLineupSnapshot, getGetLineupSnapshotQueryKey } from "@workspace/api-client-react";
import { LineupPitch, type LineupPlayer, type LineupState } from "@/components/lineup/lineup-pitch";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingScreen } from "@/components/ui/states";

export default function SharedLineupPage() {
  const { snapshotId = "" } = useParams<{ snapshotId: string }>();
  const snapshot = useGetLineupSnapshot(snapshotId, {
    query: { queryKey: getGetLineupSnapshotQueryKey(snapshotId), enabled: !!snapshotId },
  });
  if (snapshot.isLoading) return <LoadingScreen message="Opening shared lineup..." />;
  if (snapshot.isError || !snapshot.data) return <ErrorState onRetry={() => void snapshot.refetch()} />;
  const { state, players } = snapshot.data;
  const assigned = state.starters.filter((slot) => slot.playerId != null).length;
  return (
    <div className="lineup-page lineup-shared-page">
      <header className="lineup-topbar">
        <Button asChild variant="ghost" size="icon" aria-label="Back to messages" className="rounded-xl">
          <Link href="/messages"><ArrowLeft className="h-5 w-5" /></Link>
        </Button>
        <div className="min-w-0 flex-1">
          <div className="lineup-eyebrow">NAHREO / SHARED BOARD</div>
          <h1 className="truncate text-base font-bold">{snapshot.data.teamName}</h1>
        </div>
        <div className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
          <ShieldCheck className="h-4 w-4" /> Read only
        </div>
      </header>
      <main className="lineup-shared-content">
        <section className="lineup-board-head">
          <div>
            <p className="lineup-eyebrow">MATCH PLAN</p>
            <h2>{state.title}</h2>
            <p>{snapshot.data.teamName} <span className="lineup-dot" /> {state.formation.replaceAll("_", " ")}</p>
          </div>
          <div className="lineup-player-count">{assigned}<span> / 11<br />starters</span></div>
        </section>
        <div className="lineup-shared-pitch">
          <LineupPitch state={state as LineupState} players={players as LineupPlayer[]} readOnly includeBench />
        </div>
        <section className="sr-only">
          <div className="lineup-section-title"><span>SUBSTITUTES</span><span>{state.substitutes.filter((id) => id != null).length}</span></div>
          {state.substitutes.some((id) => id != null) ? (
            <div className="lineup-sub-chips">
              {state.substitutes.map((id) => {
                const player = players.find((item) => item.id === id);
                return player ? <div key={id} className="lineup-sub-chip"><span className="lineup-sub-number">{player.jerseyNumber ?? "—"}</span>{player.name}</div> : null;
              })}
            </div>
          ) : <p className="text-sm text-muted-foreground">No substitutes selected.</p>}
        </section>
        <p className="lineup-snapshot-date"><CalendarDays className="h-3.5 w-3.5" /> Shared {new Date(snapshot.data.createdAt).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}</p>
      </main>
    </div>
  );
}
