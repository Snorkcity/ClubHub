import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { useLocation } from "wouter";
import {
  AlertTriangle, ArrowLeft, Check, ChevronDown, Loader2, RotateCcw, Share2, Shirt, Trash2, X,
} from "lucide-react";
import {
  useGetLineup, getGetLineupQueryKey, useGetMe, getGetMeQueryKey,
  useSaveLineup, useShareLineup, getListChatsQueryKey, getListMessagesQueryKey,
  type LineupState, type LineupWorkspace,
} from "@workspace/api-client-react";
import type { LineupPlayer, LineupSlot } from "@/components/lineup/lineup-pitch";
import { LineupJersey, LineupPitch } from "@/components/lineup/lineup-pitch";
import { useActiveTeam } from "@/lib/active-team";
import { selectLineupTeam } from "@/lib/lineup-team";
import { Button } from "@/components/ui/button";
import { LoadingScreen, ErrorState } from "@/components/ui/states";

const FORMATIONS = ["4-3-3", "4-4-2", "4-2-3-1", "3-5-2", "3-4-3 box", "3-4-3 diamond"];
const COLORS = [
  { value: "sky", label: "Sky" }, { value: "navy", label: "Navy" }, { value: "red", label: "Red" },
  { value: "white", label: "White" }, { value: "yellow", label: "Yellow" },
  { value: "royal", label: "Royal" }, { value: "black", label: "Black" },
];
const COLOR_SWATCH: Record<string, string> = { sky: "#75c9e8", navy: "#132d54", red: "#c94c51", white: "#f5f2e9", yellow: "#e8bf51", royal: "#3157b7", black: "#24313a", green: "#60a979", pink: "#e78fa8" };
const DEFAULT_STYLE = { title: "Match day lineup", outfieldColor: "sky", keeperColor: "green", pattern: "plain", pitch: "grass" } as const;
const CACHE_PREFIX = "nahreo.lineup.v1";

function formationRows(formation: LineupState["formation"]): string[][] {
  switch (formation) {
    case "4-4-2": return [["ST", "ST"], ["LM", "CM", "CM", "RM"], ["LB", "CB", "CB", "RB"]];
    case "4-2-3-1": return [["ST"], ["LW", "AM", "RW"], ["DM", "DM"], ["LB", "CB", "CB", "RB"]];
    case "3-5-2": return [["ST", "ST"], ["LM", "CM", "AM", "CM", "RM"], ["CB", "CB", "CB"]];
    case "3-4-3 box": return [["LW", "ST", "RW"], ["AM", "AM"], ["DM", "DM"], ["CB", "CB", "CB"]];
    case "3-4-3 diamond": return [["LW", "ST", "RW"], ["AM"], ["CM", "CM"], ["DM"], ["CB", "CB", "CB"]];
    default: return [["LW", "ST", "RW"], ["CM", "CM", "CM"], ["LB", "CB", "CB", "RB"]];
  }
}

function positionsFor(formation: LineupState["formation"]): LineupSlot[] {
  const rows = formationRows(formation);
  const slots: LineupSlot[] = [{ label: "GK", x: 50, y: 89, playerId: null }];
  const usableYs = rows.length === 5 ? [16, 30, 44, 58, 72] : rows.length === 4 ? [18, 35, 52, 69] : [23, 46, 67];
  rows.forEach((row, r) => {
    const y = usableYs[r] ?? 24 + r * 18;
    row.forEach((label, i) => {
      const x = ((i + 1) / (row.length + 1)) * 100;
      slots.push({ label, x: Math.round(x), y, playerId: null });
    });
  });
  return slots.slice(0, 11);
}

function makeDefaultState(): LineupState {
  return {
    ...DEFAULT_STYLE,
    formation: "4-3-3",
    starters: positionsFor("4-3-3"),
    substitutes: [],
  };
}

type StoredDraft = { version: number; state: LineupState; dirty: boolean };
function storageKey(personId: number, teamId: number) {
  return `${CACHE_PREFIX}:${personId}:${teamId}`;
}
function readStored(personId: number, teamId: number): StoredDraft | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(personId, teamId)) ?? "null") as StoredDraft | null;
    if (parsed && Number.isInteger(parsed.version) && parsed.state?.starters?.length === 11) return parsed;
  } catch { /* browser storage can be unavailable or contain an old draft */ }
  return null;
}
function writeStored(personId: number, teamId: number, value: StoredDraft) {
  try { localStorage.setItem(storageKey(personId, teamId), JSON.stringify(value)); } catch { /* keep current session editable */ }
}

function LineupLoading() {
  return (
    <div className="lineup-page lineup-loading" aria-label="Loading lineup">
      <header className="lineup-topbar"><div className="lineup-loading-bar lineup-loading-heading" /><div className="lineup-loading-pill" /></header>
      <div className="lineup-workspace">
        <div className="lineup-loading-bar lineup-loading-title" />
        <div className="lineup-loading-pitch">
          <div className="lineup-loading-circle" />
          {[0, 1, 2, 3, 4].map((item) => <i key={item} className={`lineup-loading-shirt lineup-loading-shirt-${item}`} />)}
        </div>
        <div className="lineup-loading-bar lineup-loading-bench" />
      </div>
    </div>
  );
}

function LineupModal({ children, onClose, share = false }: { children: ReactNode; onClose: () => void; share?: boolean }) {
  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="lineup-sheet-backdrop" />
      <Dialog.Content aria-describedby={undefined} className={`lineup-modal ${share ? "lineup-share-dialog" : "lineup-player-sheet"}`}>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export default function LineupPage() {
  const { activeTeamId, setActiveTeamId } = useActiveTeam();
  const { data: me, isLoading, isError, refetch } = useGetMe({ query: { queryKey: getGetMeQueryKey() } });
  const [, setLocation] = useLocation();
  const coachTeams = useMemo(
    () => (me?.memberships ?? []).filter((membership) => membership.role === "coach"),
    [me?.memberships],
  );
  const selected = selectLineupTeam(coachTeams, activeTeamId);

  const goBack = () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      setLocation("/home");
    }
  };

  if (isLoading) return <LoadingScreen message="Loading your coaching teams..." />;
  if (isError || !me) return <ErrorState onRetry={() => void refetch()} />;

  if (!selected) {
    return (
      <div className="lineup-page">
        <header className="lineup-topbar">
          <div className="lineup-topbar-left">
            <button type="button" onClick={goBack} className="lineup-back-btn" aria-label="Go back" data-testid="button-lineup-back">
              <ArrowLeft className="h-4 w-4" />
              <span>Back</span>
            </button>
            <div className="min-w-0"><div className="lineup-eyebrow">NAHREO / COACH TOOLS</div><h1>Lineup</h1></div>
          </div>
        </header>
        <main className="lineup-team-picker">
          <span className="lineup-picker-mark"><Shirt className="h-6 w-6" /></span>
          <p className="lineup-eyebrow">YOUR COACHING WORKSPACE</p>
          <h2>{activeTeamId !== null ? <>Coach access<br />needed for this team.</> : <>Choose a team<br />to set the shape.</>}</h2>
          <p className="text-sm leading-6 text-muted-foreground">{activeTeamId !== null
            ? "Lineups are private to each team's coaches. Use the main team menu to switch to a team you coach."
            : "Your squad is already here. Pick a team you coach to build a lineup from its roster."}</p>
          {coachTeams.length === 0 ? (
            <div className="lineup-no-team">Lineup is available to coaches on their teams. Your account has no coach membership at the moment.</div>
          ) : activeTeamId === null ? (
            <div className="lineup-team-options">
              {coachTeams.map((membership) => (
                <button
                  key={membership.teamId}
                  type="button"
                  className="lineup-team-option"
                  data-testid={`button-choose-team-${membership.teamId}`}
                  onClick={() => { setActiveTeamId(membership.teamId); setLocation("/lineup"); }}
                >
                  <span className="lineup-team-icon">{membership.teamName.slice(0, 1).toUpperCase()}</span>
                  <span className="min-w-0 flex-1 text-left"><strong>{membership.teamName}</strong><small>Coach workspace</small></span>
                  <span aria-hidden="true">→</span>
                </button>
              ))}
            </div>
          ) : null}
        </main>
      </div>
    );
  }

  return <LineupEditor key={`${me.person.id}:${selected.teamId}`} personId={me.person.id} teamId={selected.teamId} />;
}

function LineupEditor({ personId, teamId }: { personId: number; teamId: number }) {
  const queryClient = useQueryClient();
  const query = useGetLineup(teamId, { query: {
    queryKey: getGetLineupQueryKey(teamId), enabled: teamId > 0, staleTime: 0, refetchOnMount: "always",
  } });
  const save = useSaveLineup();
  const share = useShareLineup();
  const [state, setState] = useState<LineupState | null>(null);
  const [selection, setSelection] = useState<number | null>(null);
  const [benchSelection, setBenchSelection] = useState<number | null>(null);
  const [showShare, setShowShare] = useState(false);
  const [selectedCoaches, setSelectedCoaches] = useState<number[]>([]);
  const [status, setStatus] = useState<"saving" | "saved" | "error">("saved");
  const [shareError, setShareError] = useState("");
  const [saveError, setSaveError] = useState("");
  const versionRef = useRef(0);
  const stateRef = useRef<LineupState | null>(null);
  const generationRef = useRef(0);
  const savedGenerationRef = useRef(0);
  const hydratedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const flushRef = useRef<() => Promise<void>>(async () => {});
  const shareMutateRef = useRef(share.mutateAsync);
  shareMutateRef.current = share.mutateAsync;
  const saveMutateRef = useRef(save.mutateAsync);
  saveMutateRef.current = save.mutateAsync;
  const [, setLocation] = useLocation();
  const players = query.data?.players ?? [];
  const coachList = (query.data?.coaches ?? []).filter((coach) => coach.id !== personId);

  useEffect(() => {
    // Wait for this mount's fresh read, not a previous visit's cached draft.
    if (!query.data || query.isFetching || hydratedRef.current) return;
    hydratedRef.current = true;
    const stored = readStored(personId, teamId);
    const server = query.data.draft;
    const sameAsSaved = stored && JSON.stringify(stored.state) === JSON.stringify(server.state);
    const hasLocalEdits = stored?.dirty && !sameAsSaved;
    const initialDraft = hasLocalEdits ? stored.state : server.state ?? makeDefaultState();
    const initial = query.data.belcoKits && initialDraft.outfieldColor !== "sky" && initialDraft.outfieldColor !== "navy"
      ? { ...initialDraft, outfieldColor: "sky" as const }
      : initialDraft;
    versionRef.current = hasLocalEdits ? stored.version : server.version;
    stateRef.current = initial;
    setState(initial);
    savedGenerationRef.current = 0;
    setStatus("saved");
    const dirty = !!hasLocalEdits || !server.state || initial !== initialDraft;
    writeStored(personId, teamId, { version: versionRef.current, state: initial, dirty });
    if (dirty) {
      generationRef.current += 1;
      setStatus("saving");
    }
  }, [query.data, query.isFetching, personId, teamId]);

  const replaceState = (next: LineupState | ((current: LineupState) => LineupState)) => {
    const current = stateRef.current;
    if (!current) return;
    const updated = typeof next === "function" ? next(current) : next;
    stateRef.current = updated;
    generationRef.current += 1;
    writeStored(personId, teamId, { version: versionRef.current, state: updated, dirty: true });
    setSaveError("");
    setStatus("saving");
    setState(updated);
  };

  const flushSave = async () => {
    if (inFlightRef.current) return inFlightRef.current;
    const currentState = stateRef.current;
    const sentGeneration = generationRef.current;
    if (!currentState || sentGeneration === savedGenerationRef.current) return;
    setStatus("saving");
    let failed = false;
    const pending = (async () => {
      try {
        const result = await saveMutateRef.current({
          teamId,
          data: { version: versionRef.current, state: currentState },
        });
        versionRef.current = result.version;
        queryClient.setQueryData<LineupWorkspace>(getGetLineupQueryKey(teamId), (workspace) =>
          workspace ? { ...workspace, draft: result } : workspace);
        writeStored(personId, teamId, { version: result.version, state: stateRef.current ?? currentState,
          dirty: generationRef.current !== sentGeneration });
        savedGenerationRef.current = sentGeneration;
        if (generationRef.current === sentGeneration) setStatus("saved");
      } catch (error) {
        failed = true;
        const apiError = error as { data?: { error?: string } };
        setSaveError(apiError.data?.error ?? "Your edits are kept on this device. Check your connection and retry.");
        setStatus("error");
      } finally {
        inFlightRef.current = null;
        if (!failed && generationRef.current !== savedGenerationRef.current && stateRef.current) {
          window.setTimeout(() => { void flushRef.current(); }, 80);
        }
      }
    })();
    inFlightRef.current = pending;
    return pending;
  };
  flushRef.current = flushSave;

  useEffect(() => {
    if (!state || generationRef.current === savedGenerationRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { void flushRef.current(); }, 720);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [state]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    // Unsaved edits are already in the user/team-scoped local draft. Let the
    // next mount resume them instead of racing a new editor on navigation.
  }, []);

  const retrySave = async () => {
    const result = await query.refetch();
    if (!result.data || !stateRef.current) return;
    const remote = result.data.draft;
    if (JSON.stringify(remote.state) === JSON.stringify(stateRef.current)) {
      versionRef.current = remote.version;
      savedGenerationRef.current = generationRef.current;
      writeStored(personId, teamId, { version: remote.version, state: stateRef.current, dirty: false });
      setSaveError("");
      setStatus("saved");
      return;
    }
    if (remote.version !== versionRef.current &&
      !window.confirm("Another window saved a different lineup. Replace that saved version with the draft you can see here? Cancel keeps both versions unchanged.")) return;
    versionRef.current = remote.version;
    await flushRef.current();
  };

  const chooseFormation = (label: string) => {
    const formation = label as LineupState["formation"];
    replaceState((current) => ({
      ...current,
      formation,
      starters: positionsFor(formation).map((slot, index) => ({ ...slot, playerId: current.starters[index]?.playerId ?? null })),
    }));
  };

  const assignPlayer = (index: number, playerId: number | null) => {
    replaceState((current) => ({
      ...current,
      starters: current.starters.map((slot, i) => i === index ? { ...slot, playerId } : slot),
      substitutes: playerId == null ? current.substitutes : current.substitutes.map((id) => id === playerId ? null : id),
      substituteKeeperSlots: playerId == null ? current.substituteKeeperSlots : (current.substituteKeeperSlots ?? []).filter((slot) => current.substitutes[slot] !== playerId),
    }));
    setSelection(null);
  };

  const assignSubstitute = (index: number, playerId: number | null) => {
    replaceState((current) => {
      const substitutes = Array.from({ length: Math.max(6, current.substitutes.length) }, (_, i) => current.substitutes[i] ?? null);
      substitutes[index] = playerId;
      return { ...current, substitutes, substituteKeeperSlots: playerId === null ? (current.substituteKeeperSlots ?? []).filter((slot) => slot !== index) : current.substituteKeeperSlots };
    });
    setBenchSelection(null);
  };

  const resetPositions = () => {
    if (!state || !window.confirm("Reset the formation positions? Player selections and substitutes will stay in place.")) return;
    replaceState((current) => ({
      ...current,
      starters: positionsFor(current.formation).map((slot, index) => ({ ...slot, playerId: current.starters[index]?.playerId ?? null })),
    }));
  };

  const clearLineup = () => {
    if (!state || !window.confirm("Clear all starters and substitutes? This cannot be undone.")) return;
    replaceState((current) => ({
      ...current,
      starters: current.starters.map((slot) => ({ ...slot, playerId: null })),
      substitutes: [],
      substituteKeeperSlots: [],
    }));
  };

  const shareWithCoaches = async () => {
    if (!state || selectedCoaches.length === 0) return;
    setShareError("");
    await flushRef.current();
    if (generationRef.current !== savedGenerationRef.current) {
      setShareError("Your lineup has not saved yet. Try sharing again in a moment.");
      return;
    }
    try {
      const result = await shareMutateRef.current({ teamId, data: { version: versionRef.current, coachIds: selectedCoaches } });
      void queryClient.invalidateQueries({ queryKey: getListChatsQueryKey() });
      void queryClient.invalidateQueries({ queryKey: getListMessagesQueryKey(result.chatId) });
      setLocation(`/messages/${result.chatId}`);
    } catch {
      setShareError("Couldn’t share this lineup. Please try again.");
    }
  };

  const goBack = () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      setLocation("/home");
    }
  };

  if (query.isLoading) return <LineupLoading />;
  if (query.isError || !query.data) return <ErrorState onRetry={() => void query.refetch()} />;
  if (!state) return <LineupLoading />;

  const assignedCount = state.starters.filter((slot) => slot.playerId != null).length;
  const usedPlayerIds = new Set([...state.starters.flatMap((slot) => slot.playerId == null ? [] : [slot.playerId]), ...state.substitutes]);
  const statusLabel = status === "saving" ? "Saving changes" : status === "error" ? "Not saved" : "All changes saved";

  return (
    <div className="lineup-page">
      <header className="lineup-topbar">
        <div className="lineup-topbar-left">
          <button type="button" onClick={goBack} className="lineup-back-btn" aria-label="Go back" data-testid="button-lineup-back">
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>
          <div className="min-w-0">
            <div className="lineup-eyebrow">NAHREO / COACH TOOLS</div>
            <h1>{query.data.teamName}<span>Lineup workspace</span></h1>
          </div>
        </div>
        <div className={`lineup-save-state lineup-save-${status}`} role="status" data-testid="status-lineup-save">
          {status === "saving" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : status === "saved" ? <Check className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
          <span>{statusLabel}</span>
          {status === "error" && <button type="button" onClick={() => void retrySave()} className="ml-1 underline underline-offset-2">Retry</button>}
        </div>
      </header>

      <main className="lineup-workspace">
        {status === "error" && <p role="alert" className="lineup-inline-error">{saveError}</p>}
        <section className="lineup-intro">
          <div className="lineup-intro-copy">
            <p className="lineup-eyebrow">SET THE FIRST XI</p>
            <h2>Build your shape.<br /><em>Keep the squad.</em></h2>
            <p>Tap any shirt to choose a player. Drag to fine-tune their position.</p>
          </div>
          <div className="lineup-intro-stat"><strong>{assignedCount}<i>/11</i></strong><span>players on the pitch</span></div>
        </section>

        <section className="lineup-board">
          <div className="lineup-board-toolbar">
            <div><span className="lineup-live-dot" />FIELD VIEW <span className="lineup-toolbar-divider">/</span> {state.formation.replaceAll("_", " ")}</div>
            <div className="lineup-field-count">{assignedCount} selected</div>
          </div>
          <LineupPitch
            state={state}
            players={players as LineupPlayer[]}
            onMove={(index, x, y) => replaceState((current) => ({
              ...current,
              starters: current.starters.map((slot, i) => i === index ? { ...slot, x: Math.round(x), y: Math.round(y) } : slot),
            }))}
            onSelect={setSelection}
          />
          <div className="lineup-hint"><span className="lineup-hint-dot" />Drag a shirt to adjust · tap a position to pick a player</div>
        <section className="lineup-bench" aria-label="Substitutes">
          <div className="lineup-bench-head">
            <h3>Substitutes <span>{state.substitutes.filter((id) => id != null).length}/6</span></h3>
            <p>Tap a shirt to choose</p>
          </div>
          <div className="lineup-sub-list">
            {Array.from({ length: 6 }, (_, index) => {
              const id = state.substitutes[index];
              const player = players.find((item) => item.id === id);
              const keeper = state.substituteKeeperSlots?.includes(index) ?? false;
              return (
                <button key={index} type="button" className="lineup-sub-card" onClick={() => setBenchSelection(index)} aria-label={`Substitute ${index + 1}${keeper ? ", goalkeeper" : ""}: ${player?.name ?? (id ? "No longer on roster" : "Choose player")}`} data-testid={`lineup-substitute-${index}`}>
                  <LineupJersey color={keeper ? state.keeperColor : state.outfieldColor} pattern={state.pattern} number={player?.jerseyNumber ?? (keeper ? "GK" : id ? "—" : "＋")} />
                  <span className="lineup-sub-name" title={player?.name}>{player?.name ?? (id ? "Left roster" : `Sub ${index + 1}`)}</span>
                  {keeper && <span className="lineup-sub-keeper-badge">GK</span>}
                </button>
              );
            })}
          </div>
          {state.substitutes.slice(6).some((id) => id != null) && <div className="lineup-legacy-subs">
            <p>Your earlier draft has extra substitutes. Remove these to use the six-player bench.</p>
            {state.substitutes.slice(6).map((id, index) => id == null ? null : <button type="button" key={id} onClick={() => assignSubstitute(index + 6, null)}>Remove {players.find((player) => player.id === id)?.name ?? "extra substitute"}</button>)}
          </div>}
        </section>
        </section>

        <section className="lineup-controls-top">
          <label className="lineup-title-field">
            <span>LINEUP TITLE</span>
            <input aria-label="Lineup title" data-testid="input-lineup-title" placeholder="Matchday title" maxLength={100} value={state.title === DEFAULT_STYLE.title ? "" : state.title} onChange={(event) => replaceState((current) => ({ ...current, title: event.target.value || DEFAULT_STYLE.title }))} />
          </label>
          <label className="lineup-formation-select">
            <span>FORMATION</span>
            <span className="lineup-select-wrap">
              <select
                aria-label="Formation"
                data-testid="select-lineup-formation"
                value={state.formation}
                onChange={(event) => chooseFormation(event.target.value)}
              >
                {FORMATIONS.map((formation) => <option key={formation} value={formation}>{formation}</option>)}
              </select>
              <ChevronDown className="h-4 w-4" />
            </span>
          </label>
        </section>

        <section className="lineup-customise">
          <div className="lineup-customise-heading"><div><p className="lineup-eyebrow">ON THE TOUCHLINE</p><h3>Make it yours</h3></div><span>Saved for this team</span></div>
          <div className="lineup-options-grid">
            <fieldset className="lineup-option-group">
              <legend>Outfield kit</legend>
              <div className="lineup-swatch-row">
                {COLORS.filter((color) => !query.data.belcoKits || color.value === "sky" || color.value === "navy").map((color) => (
                  <button key={color.value} type="button" aria-label={`${color.label} outfield kit`} aria-pressed={state.outfieldColor === color.value} title={color.label} className={`lineup-swatch ${state.outfieldColor === color.value ? "is-selected" : ""}`} style={{ "--swatch": COLOR_SWATCH[color.value] } as CSSProperties} onClick={() => replaceState((current) => ({ ...current, outfieldColor: color.value as LineupState["outfieldColor"] }))} />
                ))}
              </div>
            </fieldset>
            <fieldset className="lineup-option-group">
              <legend>Goalkeeper</legend>
              <div className="lineup-choice-row">
                {["green", "pink"].map((color) => <button key={color} type="button" aria-pressed={state.keeperColor === color} className={`lineup-color-choice ${state.keeperColor === color ? "is-selected" : ""}`} onClick={() => replaceState((current) => ({ ...current, keeperColor: color as LineupState["keeperColor"] }))}><i style={{ background: COLOR_SWATCH[color] }} />{color}</button>)}
              </div>
            </fieldset>
            <fieldset className="lineup-option-group">
              <legend>Shirt pattern</legend>
              <div className="lineup-choice-row">
                {["plain", "stripes", "hoops", "trim"].map((pattern) => <button key={pattern} type="button" aria-pressed={state.pattern === pattern || pattern === "trim" && state.pattern === "halves"} className={`lineup-text-choice ${state.pattern === pattern || pattern === "trim" && state.pattern === "halves" ? "is-selected" : ""}`} onClick={() => replaceState((current) => ({ ...current, pattern: pattern as LineupState["pattern"] }))}>{pattern}</button>)}
              </div>
            </fieldset>
            <fieldset className="lineup-option-group">
              <legend>Pitch</legend>
              <div className="lineup-choice-row">
                {[["grass", "Grass"], ["dark", "Deep green"], ["blue", "Blue"]].map(([pitch, label]) => <button key={pitch} type="button" aria-pressed={state.pitch === pitch} className={`lineup-text-choice ${state.pitch === pitch ? "is-selected" : ""}`} onClick={() => replaceState((current) => ({ ...current, pitch: pitch as LineupState["pitch"] }))}>{label}</button>)}
              </div>
            </fieldset>
          </div>
        </section>

        <footer className="lineup-actions">
          <div className="lineup-reset-actions">
            <Button type="button" variant="outline" className="rounded-xl" onClick={resetPositions} data-testid="button-reset-positions"><RotateCcw className="mr-2 h-4 w-4" />Reset positions</Button>
            <Button type="button" variant="ghost" className="rounded-xl text-destructive hover:text-destructive" onClick={clearLineup} data-testid="button-clear-lineup"><Trash2 className="mr-2 h-4 w-4" />Clear lineup</Button>
          </div>
          <Button type="button" className="lineup-share-button rounded-xl" onClick={() => { setSelectedCoaches([]); setShareError(""); setShowShare(true); }} data-testid="button-share-lineup">
            <Share2 className="mr-2 h-4 w-4" />Share lineup
          </Button>
        </footer>
      </main>

      {selection !== null && (
        <LineupModal onClose={() => setSelection(null)}>
            <div className="lineup-sheet-grip" />
            <div className="lineup-sheet-head"><div><p className="lineup-eyebrow">POSITION {selection + 1}</p><Dialog.Title asChild><h2>Choose {state.starters[selection]?.label}</h2></Dialog.Title></div><button type="button" className="lineup-icon-button" aria-label="Close player picker" onClick={() => setSelection(null)}><X className="h-5 w-5" /></button></div>
            <div className="lineup-roster-list">
              <button type="button" className="lineup-roster-option lineup-clear-position" onClick={() => assignPlayer(selection, null)}><span className="lineup-roster-badge">×</span><span>Leave position open</span></button>
              {players.map((player) => {
                const inAnotherPosition = state.starters.some((slot, index) => index !== selection && slot.playerId === player.id);
                const alreadySub = state.substitutes.includes(player.id);
                return (
                  <button key={player.id} type="button" disabled={inAnotherPosition} className="lineup-roster-option" onClick={() => assignPlayer(selection, player.id)} data-testid={`button-assign-player-${player.id}`}>
                    <span className="lineup-roster-badge">{player.jerseyNumber ?? "—"}</span>
                    <span className="flex-1 text-left">{player.name}{alreadySub && <small className="ml-2 text-muted-foreground">Substitute</small>}</span>
                    {state.starters[selection]?.playerId === player.id && <Check className="h-4 w-4 text-primary" />}
                  </button>
                );
              })}
              {players.length === 0 && <p className="lineup-roster-empty">Your team roster is empty. Add players in Team Members first.</p>}
            </div>
        </LineupModal>
      )}

      {benchSelection !== null && (
        <LineupModal onClose={() => setBenchSelection(null)}>
            <div className="lineup-sheet-grip" />
            <div className="lineup-sheet-head"><div><p className="lineup-eyebrow">TEAM ROSTER</p><Dialog.Title asChild><h2>Choose substitute {benchSelection + 1}</h2></Dialog.Title></div><button type="button" className="lineup-icon-button" aria-label="Close substitute picker" onClick={() => setBenchSelection(null)}><X className="h-5 w-5" /></button></div>
            <label className="lineup-keeper-toggle">
              <span><strong>Goalkeeper</strong><small>Use the {state.keeperColor} keeper jersey for this substitute</small></span>
              <input type="checkbox" role="switch" aria-label="Substitute goalkeeper" data-testid="switch-substitute-goalkeeper"
                checked={state.substituteKeeperSlots?.includes(benchSelection) ?? false}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  replaceState((current) => ({
                    ...current,
                    substituteKeeperSlots: enabled
                      ? [...new Set([...(current.substituteKeeperSlots ?? []), benchSelection])]
                      : (current.substituteKeeperSlots ?? []).filter((slot) => slot !== benchSelection),
                  }));
                }} />
            </label>
            <div className="lineup-roster-list">
              <button type="button" className="lineup-roster-option lineup-clear-position" onClick={() => assignSubstitute(benchSelection, null)}><span className="lineup-roster-badge">×</span><span>Leave substitute open</span></button>
              {players.map((player) => (
                <button key={player.id} type="button" disabled={usedPlayerIds.has(player.id) && state.substitutes[benchSelection] !== player.id} className="lineup-roster-option" onClick={() => assignSubstitute(benchSelection, player.id)} data-testid={`button-add-sub-${player.id}`}>
                  <span className="lineup-roster-badge">{player.jerseyNumber ?? "—"}</span><span className="flex-1 text-left">{player.name}</span>
                  {state.substitutes[benchSelection] === player.id && <Check className="h-4 w-4 text-primary" />}
                </button>
              ))}
              {players.length === 0 && <p className="lineup-roster-empty">Your team roster is empty. Add players in Team Members first.</p>}
            </div>
        </LineupModal>
      )}

      {showShare && (
        <LineupModal share onClose={() => setShowShare(false)}>
            <div className="lineup-sheet-head"><div><p className="lineup-eyebrow">PRIVATE COACH SHARE</p><Dialog.Title asChild><h2>Send to coaches</h2></Dialog.Title><p>We’ll make a read-only snapshot and open a private chat.</p></div><button type="button" className="lineup-icon-button" aria-label="Close share dialog" onClick={() => setShowShare(false)}><X className="h-5 w-5" /></button></div>
            <div className="lineup-coach-list">
              {coachList.length === 0 && <p className="text-sm text-muted-foreground">No other coaches are available for this team.</p>}
              {coachList.map((coach) => (
                <label key={coach.id} className="lineup-coach-option">
                  <input type="checkbox" checked={selectedCoaches.includes(coach.id)} onChange={(event) => setSelectedCoaches((current) => event.target.checked ? [...current, coach.id] : current.filter((id) => id !== coach.id))} />
                  <span className="lineup-coach-avatar">{coach.name.slice(0, 1).toUpperCase()}</span><span>{coach.name}</span>
                </label>
              ))}
            </div>
            {shareError && <p role="alert" className="lineup-inline-error">{shareError}</p>}
            <div className="lineup-share-footer">
              <Button type="button" variant="outline" className="rounded-xl" onClick={() => setShowShare(false)}>Cancel</Button>
              <Button type="button" className="rounded-xl" disabled={!selectedCoaches.length || share.isPending} onClick={() => void shareWithCoaches()} data-testid="button-send-lineup">
                {share.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Share2 className="mr-2 h-4 w-4" />}Create private chat
              </Button>
            </div>
        </LineupModal>
      )}
    </div>
  );
}
