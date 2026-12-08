import { randomUUID } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  db, lineupsTable, lineupSnapshotsTable, teamsTable, clubsTable, usersTable,
  teamMembersTable, clubMembersTable, chatsTable, chatMembersTable, messagesTable,
} from "@workspace/db";
import { SaveLineupBody, ShareLineupBody, type LineupState } from "@workspace/api-zod";
import { requireAuth, type AuthedRequest } from "../lib/auth";

const router = Router();

// A club administrator/manager is not implicitly a coach. Even admins need
// an actual coaching membership to see private tactical material.
const coachOnly: RequestHandler = async (req, res, next) => {
  const { localUser, clubId } = req as AuthedRequest;
  const teamId = Number(req.params.teamId);
  if (!Number.isSafeInteger(teamId) || teamId <= 0) {
    res.status(400).json({ error: "Invalid team." }); return;
  }
  const [member] = await db.select({ id: teamMembersTable.id }).from(teamMembersTable)
    .innerJoin(teamsTable, eq(teamsTable.id, teamMembersTable.teamId))
    .where(and(eq(teamsTable.clubId, clubId), eq(teamsTable.id, teamId),
      eq(teamMembersTable.userId, localUser.id), eq(teamMembersTable.role, "coach")));
  if (!member) { res.status(403).json({ error: "Lineups are private to this team's coaches." }); return; }
  next();
};

async function roster(teamId: number, role: "player" | "coach") {
  const rows = await db.select({
    id: usersTable.id, firstName: usersTable.firstName, lastName: usersTable.lastName,
    jerseyNumber: teamMembersTable.jerseyNumber,
  }).from(teamMembersTable)
    .innerJoin(usersTable, eq(usersTable.id, teamMembersTable.userId))
    .innerJoin(teamsTable, eq(teamsTable.id, teamMembersTable.teamId))
    .innerJoin(clubMembersTable, and(eq(clubMembersTable.userId, usersTable.id),
      eq(clubMembersTable.clubId, teamsTable.clubId)))
    .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.role, role)));
  return [...new Map(rows.map((r) => [r.id, {
    id: r.id, name: `${r.firstName} ${r.lastName}`.trim(), jerseyNumber: r.jerseyNumber,
  }])).values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function identity(teamId: number) {
  const [team] = await db.select({ name: teamsTable.name, clubName: clubsTable.name })
    .from(teamsTable).innerJoin(clubsTable, eq(clubsTable.id, teamsTable.clubId))
    .where(eq(teamsTable.id, teamId));
  return { teamName: team.name, belcoKits: /belconnen|belco/i.test(team.clubName) };
}

function selectionError(state: LineupState, playerIds: Set<number>, belco: boolean) {
  const selected = [...state.starters.flatMap((s) => s.playerId == null ? [] : [s.playerId]), ...state.substitutes.filter((id): id is number => id != null)];
  if (state.substitutes.slice(6).some((id) => id != null)) return "Choose up to six substitutes. Remove the extra substitutes from your earlier draft before saving.";
  if (new Set(selected).size !== selected.length) return "A player can only appear once in the lineup or substitutes.";
  if (selected.some((id) => !playerIds.has(id))) return "A selected player is no longer on this team's roster. Remove them before saving.";
  if (belco && !["sky", "navy"].includes(state.outfieldColor)) return "Belco's outfield kit must be sky or navy.";
  return null;
}

router.get("/teams/:teamId/lineup", requireAuth, coachOnly, async (req, res): Promise<void> => {
  const { localUser } = req as AuthedRequest;
  const teamId = Number(req.params.teamId);
  const [draft] = await db.select().from(lineupsTable)
    .where(and(eq(lineupsTable.teamId, teamId), eq(lineupsTable.coachId, localUser.id)));
  const [team, players, coaches] = await Promise.all([identity(teamId), roster(teamId, "player"), roster(teamId, "coach")]);
  res.json({ teamId, ...team, players, coaches: coaches.filter((c) => c.id !== localUser.id),
    draft: { version: draft?.version ?? 0, state: draft?.state ?? null } });
});

router.put("/teams/:teamId/lineup", requireAuth, coachOnly, async (req, res): Promise<void> => {
  const parsed = SaveLineupBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Check the lineup settings and player positions." }); return; }
  const { localUser } = req as AuthedRequest;
  const teamId = Number(req.params.teamId);
  const { version, state } = parsed.data;
  const players = await roster(teamId, "player");
  const team = await identity(teamId);
  const error = selectionError(state, new Set(players.map((p) => p.id)), team.belcoKits);
  if (error) { res.status(400).json({ error }); return; }
  const saved = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"lineup:" + teamId + ":" + localUser.id}))`);
    const [existing] = await tx.select().from(lineupsTable)
      .where(and(eq(lineupsTable.teamId, teamId), eq(lineupsTable.coachId, localUser.id))).for("update");
    if ((existing?.version ?? 0) !== version) return null;
    const [row] = existing
      ? await tx.update(lineupsTable).set({ state, version: version + 1, updatedAt: new Date() })
        .where(eq(lineupsTable.id, existing.id)).returning()
      : await tx.insert(lineupsTable).values({ teamId, coachId: localUser.id, version: 1, state }).returning();
    return { version: row.version, state: row.state };
  });
  if (!saved) { res.status(409).json({ error: "This lineup changed in another window. Your edits have not overwritten it." }); return; }
  res.json(saved);
});

router.post("/teams/:teamId/lineup/share", requireAuth, coachOnly, async (req, res): Promise<void> => {
  const parsed = ShareLineupBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Choose at least one coach and save the lineup first." }); return; }
  const { localUser, clubId } = req as AuthedRequest;
  const teamId = Number(req.params.teamId);
  const result = await db.transaction(async (tx) => {
    const [draft] = await tx.select().from(lineupsTable)
      .where(and(eq(lineupsTable.teamId, teamId), eq(lineupsTable.coachId, localUser.id))).for("share");
    if (!draft || draft.version !== parsed.data.version) return { status: 409, error: "Save your latest lineup before sharing." };
    const ids = [...new Set(parsed.data.coachIds)].filter((id) => id !== localUser.id);
    const coaches = await roster(teamId, "coach");
    if (!ids.length || ids.some((id) => !coaches.some((c) => c.id === id)))
      return { status: 403, error: "You can share only with current coaches of this team." };
    const players = await roster(teamId, "player");
    const state = draft.state as LineupState;
    const team = await identity(teamId);
    const error = selectionError(state, new Set(players.map((p) => p.id)), team.belcoKits);
    if (error) return { status: 400, error };
    const selectedIds = new Set([...state.starters.map((s) => s.playerId), ...state.substitutes]);
    const targetMemberIds = [localUser.id, ...ids].sort((a, b) => a - b);
    const targetKey = targetMemberIds.join(",");
    const targetType = ids.length === 1 ? "direct" : "group";

    // Reuse an existing direct/group conversation in this club when its
    // membership is the exact same set of coaches. Never reuse a team chat
    // or any chat containing non-coach or extra members.
    const candidateChats = await tx
      .select({ id: chatsTable.id })
      .from(chatsTable)
      .innerJoin(chatMembersTable, eq(chatMembersTable.chatId, chatsTable.id))
      .where(and(
        eq(chatsTable.clubId, clubId),
        eq(chatsTable.type, targetType),
        eq(chatMembersTable.userId, localUser.id),
      ));
    let chatId: number | null = null;
    if (candidateChats.length) {
      const candidateIds = candidateChats.map((c) => c.id);
      const memberRows = await tx
        .select({ chatId: chatMembersTable.chatId, userId: chatMembersTable.userId })
        .from(chatMembersTable)
        .where(inArray(chatMembersTable.chatId, candidateIds));
      const membersByChat = new Map<number, number[]>();
      for (const row of memberRows) {
        const list = membersByChat.get(row.chatId) ?? [];
        list.push(row.userId);
        membersByChat.set(row.chatId, list);
      }
      const exactChatIds = candidateIds.filter((id) => {
        const members = [...new Set(membersByChat.get(id) ?? [])].sort((a, b) => a - b);
        return members.join(",") === targetKey;
      });
      if (exactChatIds.length === 1) {
        chatId = exactChatIds[0];
      } else if (exactChatIds.length > 1) {
        const [latestMsg] = await tx
          .select({ chatId: messagesTable.chatId })
          .from(messagesTable)
          .where(inArray(messagesTable.chatId, exactChatIds))
          .orderBy(desc(messagesTable.createdAt), desc(messagesTable.id))
          .limit(1);
        chatId = latestMsg?.chatId ?? Math.max(...exactChatIds);
      }
    }
    if (chatId === null) {
      const [created] = await tx.insert(chatsTable).values({
        clubId, teamId, name: `Coaches · ${state.title}`, type: targetType,
      }).returning();
      chatId = created.id;
      await tx.insert(chatMembersTable).values(targetMemberIds.map((userId) => ({ chatId: created.id, userId })));
    }
    const snapshotId = randomUUID();
    await tx.insert(lineupSnapshotsTable).values({
      id: snapshotId, teamId, coachId: localUser.id, chatId, teamName: team.teamName,
      state, players: players.filter((p) => selectedIds.has(p.id)),
    });
    await tx.insert(messagesTable).values({
      chatId, authorId: localUser.id, body: `Nahreo lineup: ${snapshotId}`,
    });
    return { status: 201, snapshotId, chatId };
  });
  if ("error" in result) { res.status(result.status).json({ error: result.error }); return; }
  res.status(201).json({ snapshotId: result.snapshotId, chatId: result.chatId });
});

router.get("/lineup-snapshots/:snapshotId", requireAuth, async (req, res): Promise<void> => {
  const { localUser, clubId } = req as AuthedRequest;
  const id = String(req.params.snapshotId);
  if (!/^[0-9a-f-]{36}$/i.test(id)) { res.status(404).json({ error: "Snapshot not found." }); return; }
  const [row] = await db.select({ s: lineupSnapshotsTable }).from(lineupSnapshotsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, lineupSnapshotsTable.teamId))
    .innerJoin(teamMembersTable, and(eq(teamMembersTable.teamId, teamsTable.id),
      eq(teamMembersTable.userId, localUser.id), eq(teamMembersTable.role, "coach")))
    .innerJoin(chatMembersTable, and(eq(chatMembersTable.chatId, lineupSnapshotsTable.chatId),
      eq(chatMembersTable.userId, localUser.id)))
    .where(and(eq(lineupSnapshotsTable.id, id), eq(teamsTable.clubId, clubId)));
  res.setHeader("Cache-Control", "private, no-store");
  if (!row) { res.status(403).json({ error: "This lineup is available only to the coaches it was shared with." }); return; }
  const s = row.s;
  res.json({ id: s.id, teamName: s.teamName, state: s.state, players: s.players, createdAt: s.createdAt.toISOString() });
});

export default router;
