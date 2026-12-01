import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { LineupPlayer, LineupSlot, LineupState } from "@workspace/api-client-react";

export type { LineupPlayer, LineupSlot, LineupState };

type Props = {
  state: LineupState;
  players: LineupPlayer[];
  readOnly?: boolean;
  includeBench?: boolean;
  onMove?: (index: number, x: number, y: number) => void;
  onSelect?: (index: number) => void;
};

const colorMap: Record<string, string> = {
  sky: "#75c9e8", navy: "#132d54", red: "#c94c51", white: "#f6f3e9",
  yellow: "#e8bf51", royal: "#3157b7", black: "#24313a", green: "#60a979", pink: "#e78fa8",
};
const pitchMap: Record<string, { base: string; stripe: string; line: string }> = {
  grass: { base: "#42875b", stripe: "#4b9364", line: "rgba(240,248,235,.7)" },
  dark: { base: "#244d3c", stripe: "#2d5b47", line: "rgba(236,244,227,.58)" },
  blue: { base: "#397f9d", stripe: "#438ba8", line: "rgba(239,247,244,.68)" },
};

function Kit({ color, pattern, id }: { color: string; pattern: string; id: string }) {
  const fill = colorMap[color] ?? colorMap.navy;
  const darkKit = color === "navy" || color === "royal" || color === "black" || color === "red";
  const detail = darkKit ? "#f7f5ed" : "#27404a";
  const patternId = `kit-${id}`;
  return (
    <g>
      <defs>
        <pattern id={patternId} width={pattern === "hoops" ? 28 : 14} height="24" patternUnits="userSpaceOnUse">
          {pattern === "stripes" && <rect width="5" height="24" fill={detail} opacity=".78" />}
          {pattern === "hoops" && <rect y="7" width="28" height="8" fill={detail} opacity=".78" />}
        </pattern>
      </defs>
      <path d="M-13 -9 L-8 -16 L-3 -13 L3 -13 L8 -16 L13 -9 L19 -4 L14 2 L11 -1 L11 15 Q0 19 -11 15 L-11 -1 L-14 2 L-19 -4 Z" fill={fill} stroke="rgba(15,32,42,.28)" strokeWidth="1.6" />
      {["stripes", "hoops"].includes(pattern) && <path d="M-13 -9 L-8 -16 L-3 -13 L3 -13 L8 -16 L13 -9 L19 -4 L14 2 L11 -1 L11 15 Q0 19 -11 15 L-11 -1 L-14 2 L-19 -4 Z" fill={`url(#${patternId})`} />}
      {(pattern === "trim" || pattern === "halves") && (
        <g fill="none" stroke={detail} strokeWidth="3.6" strokeLinejoin="round" data-kit-trim="">
          <path d="M-8 -15 L-3 -12 Q0 -6 3 -12 L8 -15" />
          <path d="M-18 -4 L-14 1 M18 -4 L14 1" />
          <path d="M-12 -8 L-8 -13 M12 -8 L8 -13" strokeWidth="2.8" />
        </g>
      )}
      {pattern !== "trim" && pattern !== "halves" && <path d="M-4 -13 Q0 -9 4 -13" fill="none" stroke={detail} strokeWidth="2" opacity=".75" />}
    </g>
  );
}

export function LineupJersey({ color, pattern, number }: { color: string; pattern: string; number: string | number }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="-27 -23 54 48" aria-hidden="true" className="lineup-bench-jersey">
      <Kit color={color} pattern={pattern} id={`bench-${id}`} />
      <text y="4" textAnchor="middle" className={`lineup-shirt-number ${["white", "yellow", "sky"].includes(color) ? "lineup-shirt-number-dark" : ""}`}>{number}</text>
    </svg>
  );
}

export function LineupPitch({ state, players, readOnly = false, includeBench = false, onMove, onSelect }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const instanceId = useId().replace(/:/g, "");
  const dragRef = useRef<{ index: number; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const pitch = pitchMap[state.pitch] ?? pitchMap.grass;
  const playerById = useMemo(() => new Map(players.map((player) => [player.id, player])), [players]);
  const lastOccupiedSub = state.substitutes.reduce<number>((last, id, index) => id != null ? index : last, -1);
  const benchSlots = Math.max(6, lastOccupiedSub + 1);
  const benchHeight = includeBench ? 150 + Math.max(0, Math.ceil(benchSlots / 6) - 1) * 80 : 0;

  const moveFromPointer = (event: PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!drag || !rect || !onMove) return;
    const x = Math.max(5, Math.min(95, ((event.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(5, Math.min(95, ((event.clientY - rect.top) / rect.height) * 100));
    if (Math.abs(x - drag.x) + Math.abs(y - drag.y) > 1.1) {
      drag.moved = true;
      suppressClick.current = true;
      onMove(drag.index, x, y);
    }
  };

  return (
    <div className={`lineup-field lineup-field-${state.pitch}`} data-testid="lineup-pitch">
      <svg
        ref={svgRef}
        viewBox={`0 0 600 ${840 + benchHeight}`}
        role="img"
        aria-label={`${state.title}, ${state.formation} formation`}
        className={`lineup-svg ${readOnly ? "lineup-svg-static" : ""}`}
        onPointerMove={readOnly ? undefined : moveFromPointer}
        onPointerUp={() => {
          const drag = dragRef.current;
          if (drag && !drag.moved && !readOnly) onSelect?.(drag.index);
          if (drag?.moved) window.setTimeout(() => { suppressClick.current = false; }, 30);
          dragRef.current = null;
          setDragging(null);
        }}
        onPointerCancel={() => { dragRef.current = null; setDragging(null); }}
      >
        <defs>
          <clipPath id={`field-clip-${instanceId}`}><rect x="12" y="12" width="576" height="816" rx="20" /></clipPath>
        </defs>
        <g clipPath={`url(#field-clip-${instanceId})`}>
          <rect x="12" y="12" width="576" height="816" rx="20" fill={pitch.base} />
          {[0, 1, 2, 3, 4, 5, 6].map((stripe) => (
            <rect key={stripe} x="12" y={12 + stripe * 117} width="576" height="117" fill={pitch.stripe} opacity={stripe % 2 ? ".42" : ".16"} />
          ))}
        </g>
        <g fill="none" stroke={pitch.line} strokeWidth="2.2">
          <rect x="25" y="25" width="550" height="790" rx="14" />
          <line x1="25" y1="420" x2="575" y2="420" />
          <circle cx="300" cy="420" r="78" />
          <circle cx="300" cy="420" r="3" fill={pitch.line} />
          <path d="M174 25 V116 H426 V25 M228 25 V65 H372 V25" />
          <path d="M174 815 V724 H426 V815 M228 815 V775 H372 V815" />
          {/* Only the part of the penalty-spot circle outside each box is visible. */}
          <path d="M254 116 A57 50.5 0 0 0 346 116 M254 724 A57 50.5 0 0 1 346 724" />
          <circle cx="300" cy="85.7" r="2.5" fill={pitch.line} />
          <circle cx="300" cy="754.3" r="2.5" fill={pitch.line} />
        </g>
        {state.starters.map((slot, index) => {
          const player = slot.playerId == null ? null : playerById.get(slot.playerId);
          const firstName = player?.name.split(" ")[0];
          const duplicateFirst = firstName && players.some((p) => p.id !== player?.id && p.name.split(" ")[0] === firstName);
          const displayName = player ? duplicateFirst ? `${firstName} ${player.name.split(" ").at(-1)?.charAt(0)}.` : firstName : null;
          const isKeeper = index === 0;
          const kitColor = isKeeper ? state.keeperColor : state.outfieldColor;
          const number = player ? player.jerseyNumber ?? "—" : "＋";
          return (
            <g
              key={`${slot.label}-${index}`}
              transform={`translate(${slot.x * 6} ${slot.y * 8.4})`}
              className={`lineup-marker ${dragging === index ? "lineup-marker-dragging" : ""} ${readOnly ? "lineup-marker-readonly" : ""}`}
              onPointerDown={(event) => {
                if (readOnly) return;
                event.preventDefault();
                event.stopPropagation();
                dragRef.current = { index, x: slot.x, y: slot.y, moved: false };
                setDragging(index);
                svgRef.current?.setPointerCapture(event.pointerId);
              }}
              onClick={(event) => {
                event.stopPropagation();
                if (suppressClick.current) { suppressClick.current = false; return; }
                if (!readOnly && event.detail === 0) onSelect?.(index);
              }}
              onKeyDown={(event: KeyboardEvent<SVGGElement>) => {
                if (readOnly) return;
                const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
                if (arrows[event.key]) {
                  event.preventDefault();
                  const [dx, dy] = arrows[event.key];
                  onMove?.(index, Math.max(5, Math.min(95, slot.x + dx)), Math.max(5, Math.min(95, slot.y + dy)));
                  return;
                }
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                onSelect?.(index);
              }}
              role={readOnly ? undefined : "button"}
              tabIndex={readOnly ? undefined : 0}
              aria-label={`${slot.label}: ${player?.name ?? (slot.playerId != null ? "No longer on roster" : "Choose player")}`}
              data-testid={`lineup-position-${index}`}
            >
            <circle r="48" fill="transparent" />
              <circle r="30" fill="rgba(12,34,30,.18)" />
              <g transform="scale(1.35)">
              <Kit color={kitColor} pattern={state.pattern} id={`${instanceId}-${index}-${state.pattern}`} />
              <text y="3" textAnchor="middle" className={`lineup-shirt-number ${kitColor === "white" || kitColor === "yellow" || kitColor === "sky" ? "lineup-shirt-number-dark" : ""}`}>
                {number ?? "＋"}
              </text>
              </g>
              <rect x="-54" y="24" width="108" height="20" rx="10" fill="rgba(17,36,32,.72)" />
              <text y="38" textAnchor="middle" textLength={displayName && displayName.length > 13 ? 102 : undefined} lengthAdjust="spacingAndGlyphs" className="lineup-player-name">{displayName ?? (slot.playerId != null ? "Left roster" : slot.label)}</text>
              {!player && !readOnly && <text y="58" textAnchor="middle" className="lineup-empty-hint">tap to add</text>}
              <title>{`${slot.label} · ${player?.name ?? "Unassigned"}`}</title>
            </g>
          );
        })}
        {includeBench && (
          <g>
            <rect x="12" y="840" width="576" height={benchHeight} rx="16" fill="#183c2e" />
            <text x="32" y="870" fill="#eef8ef" fontSize="15" fontFamily="sans-serif" fontWeight="bold">SUBSTITUTES · {state.substitutes.filter((id) => id != null).length}</text>
            {Array.from({ length: benchSlots }, (_, index) => {
              const id = state.substitutes[index];
              const player = id == null ? undefined : playerById.get(id);
              const keeper = state.substituteKeeperSlots?.includes(index) ?? false;
              const color = keeper ? state.keeperColor : state.outfieldColor;
              const name = player?.name.split(" ")[0] ?? (id ? "Player" : `Sub ${index + 1}`);
              return <g key={index} transform={`translate(${62 + (index % 6) * 95} ${910 + Math.floor(index / 6) * 80})`}>
                <Kit color={color} pattern={state.pattern} id={`${instanceId}-sub-${index}`} />
                <text y="4" textAnchor="middle" className={`lineup-shirt-number ${["sky", "white", "yellow"].includes(color) ? "lineup-shirt-number-dark" : ""}`}>{player?.jerseyNumber ?? (keeper ? "GK" : id ? "—" : "＋")}</text>
                {keeper && <text x="25" y="-10" fill="#eef8ef" fontSize="12" fontWeight="bold">GK</text>}
                <text y="42" textAnchor="middle" fill="#eef8ef" fontFamily="sans-serif" fontSize="16"
                  textLength={name.length > 9 ? 87 : undefined} lengthAdjust="spacingAndGlyphs">{name}</text>
                <title>{player?.name ?? `Substitute ${index + 1}`}</title>
              </g>;
            })}
          </g>
        )}
      </svg>
    </div>
  );
}
