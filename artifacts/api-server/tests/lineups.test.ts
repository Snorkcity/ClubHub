import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import type { LineupState } from "@workspace/api-zod";

vi.mock("@clerk/express", () => ({
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: { headers: Record<string, string> }) => ({ userId: req.headers["x-test-user"] ?? null }),
  clerkClient: { users: { getUser: vi.fn() } },
}));

import {
  db, pool, clubsTable, teamsTable, usersTable, clubMembersTable, teamMembersTable,
  lineupsTable, lineupSnapshotsTable, chatsTable, chatMembersTable, messagesTable,
} from "@workspace/db";
import app from "../src/app";

let clubId: number, otherClubId: number, teamId: number, otherTeamId: number;
const ids: Record<string, number> = {};
let version = 0, snapshotId: string, chatId: number;
const as = (role: string) => ({ "x-test-user": `lineup_${role}` });
const state = (): LineupState => ({
  title: "Saturday XI", formation: "4-2-3-1", outfieldColor: "sky", keeperColor: "green",
  pattern: "stripes", pitch: "grass",
  starters: Array.from({ length: 11 }, (_, i) => ({ label: i === 0 ? "GK" : `P${i}`, x: 50, y: 5 + i * 8, playerId: i === 0 ? ids.player : null })),
  substitutes: [],
});
const save = (role: string, v: number, data = state()) =>
  request(app).put(`/api/teams/${teamId}/lineup`).set(as(role)).send({ version: v, state: data });

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("clubhub_test")) throw Error("Disposable DB required");
  [clubId, otherClubId] = (await db.insert(clubsTable).values([
    { name: "Belconnen Lineup Test" }, { name: "Other Lineup Test" },
  ]).returning()).map((c) => c.id);
  [teamId, otherTeamId] = (await db.insert(teamsTable).values([
    { clubId, name: "Lineup Seniors", ageGroup: "Seniors" },
    { clubId: otherClubId, name: "Other Seniors", ageGroup: "Seniors" },
  ]).returning()).map((t) => t.id);
  for (const role of ["coach", "coach2", "coach3", "manager", "player", "admin", "outsider"]) {
    const home = role === "outsider" ? otherClubId : clubId;
    const [u] = await db.insert(usersTable).values({
      clubId: home, clerkUserId: `lineup_${role}`, firstName: role, lastName: "Test",
      email: `lineup_${role}@example.test`, phone: "0400000000",
    }).returning();
    ids[role] = u.id;
    await db.insert(clubMembersTable).values({ clubId: home, userId: u.id, role: role === "admin" ? "admin" : "member" });
    if (role !== "admin") await db.insert(teamMembersTable).values({
      teamId: role === "outsider" ? otherTeamId : teamId, userId: u.id,
      role: role.startsWith("coach") || role === "outsider" ? "coach" : role,
    });
  }
});

afterAll(async () => {
  const snapshots = await db.select().from(lineupSnapshotsTable).where(eq(lineupSnapshotsTable.teamId, teamId));
  const chats = snapshots.map((s) => s.chatId);
  await db.delete(lineupSnapshotsTable).where(eq(lineupSnapshotsTable.teamId, teamId));
  if (chats.length) {
    await db.delete(messagesTable).where(inArray(messagesTable.chatId, chats));
    await db.delete(chatMembersTable).where(inArray(chatMembersTable.chatId, chats));
    await db.delete(chatsTable).where(inArray(chatsTable.id, chats));
  }
  await db.delete(lineupsTable).where(eq(lineupsTable.teamId, teamId));
  await db.delete(teamMembersTable).where(inArray(teamMembersTable.teamId, [teamId, otherTeamId]));
  await db.delete(clubMembersTable).where(inArray(clubMembersTable.clubId, [clubId, otherClubId]));
  await db.delete(usersTable).where(inArray(usersTable.id, Object.values(ids)));
  await db.delete(teamsTable).where(inArray(teamsTable.id, [teamId, otherTeamId]));
  await db.delete(clubsTable).where(inArray(clubsTable.id, [clubId, otherClubId]));
  await pool.end();
});

describe("Private coach lineups", () => {
  it("denies unauthenticated, player, manager, admin-only and cross-club access", async () => {
    expect((await request(app).get(`/api/teams/${teamId}/lineup`)).status).toBe(401);
    for (const role of ["player", "manager", "admin", "outsider"]) {
      expect((await request(app).get(`/api/teams/${teamId}/lineup`).set(as(role))).status).toBe(403);
      expect((await save(role, 0)).status).toBe(403);
      expect((await request(app).post(`/api/teams/${teamId}/lineup/share`).set(as(role))
        .send({ version: 1, coachIds: [ids.coach] })).status).toBe(403);
    }
  });
  it("returns a real, contact-free roster and only eligible coach recipients", async () => {
    const r = await request(app).get(`/api/teams/${teamId}/lineup`).set(as("coach"));
    expect(r.status).toBe(200);
    expect(r.body.draft).toEqual({ version: 0, state: null });
    expect(r.body.belcoKits).toBe(true);
    expect(r.body.players).toEqual([{ id: ids.player, name: "player Test", jerseyNumber: null }]);
    expect(r.body.coaches.map((c: { id: number }) => c.id).sort()).toEqual([ids.coach2, ids.coach3].sort());
    expect(JSON.stringify(r.body)).not.toMatch(/example\.test|0400000000|clerkUserId/);
  });
  it("saves positions, kits, subs and title, retaining the exact last view on reload", async () => {
    const s = state();
    s.starters[4].x = 27.4;
    s.starters[4].y = 64.2;
    s.substitutes = [null, null, null, null, null, null];
    const r = await save("coach", 0, s);
    expect(r.status).toBe(200);
    version = r.body.version;
    const loaded = await request(app).get(`/api/teams/${teamId}/lineup`).set(as("coach"));
    expect(loaded.body.draft).toEqual({ version: 1, state: s });
    expect((await request(app).get(`/api/teams/${teamId}/lineup`).set(as("coach2"))).body.draft.state).toBeNull();
  });
  it("rejects duplicates, foreign players, invalid bounds and invalid Belco kit", async () => {
    const duplicate = state(); duplicate.substitutes = [ids.player];
    expect((await save("coach", version, duplicate)).status).toBe(400);
    const foreign = state(); foreign.starters[1].playerId = ids.outsider;
    expect((await save("coach", version, foreign)).status).toBe(400);
    const bounds = state(); bounds.starters[0].x = -1;
    expect((await save("coach", version, bounds)).status).toBe(400);
    const kit = state(); kit.outfieldColor = "red";
    expect((await save("coach", version, kit)).status).toBe(400);
    const seventh = state();
    seventh.starters[0].playerId = null;
    seventh.substitutes = [null, null, null, null, null, null, ids.player];
    expect((await save("coach", version, seventh)).status).toBe(400);
  });
  it("preserves a selected sixth substitute without filling or shifting empty jerseys", async () => {
    const s = state();
    s.starters[0].playerId = null;
    s.substitutes = [null, null, null, null, null, ids.player];
    const saved = await save("coach3", 0, s);
    expect(saved.status).toBe(200);
    const loaded = await request(app).get(`/api/teams/${teamId}/lineup`).set(as("coach3"));
    expect(loaded.body.draft.state.substitutes).toEqual(s.substitutes);
    const duplicate = { ...s, substitutes: [ids.player, null, null, null, null, ids.player] };
    expect((await save("coach3", saved.body.version, duplicate)).status).toBe(400);
  });
  it("retains substitute goalkeeper designations and trim in saved and shared lineups", async () => {
    const s = state();
    s.pattern = "trim";
    s.keeperColor = "pink";
    s.starters[0].playerId = null;
    s.substitutes = [null, null, null, null, null, ids.player];
    s.substituteKeeperSlots = [5];
    const current = await request(app).get(`/api/teams/${teamId}/lineup`).set(as("coach3"));
    const saved = await save("coach3", current.body.draft.version, s);
    expect(saved.status).toBe(200);
    const loaded = await request(app).get(`/api/teams/${teamId}/lineup`).set(as("coach3"));
    expect(loaded.body.draft.state).toEqual(s);
    const shared = await request(app).post(`/api/teams/${teamId}/lineup/share`).set(as("coach3"))
      .send({ version: saved.body.version, coachIds: [ids.coach2] });
    expect(shared.status).toBe(201);
    const snapshot = await request(app).get(`/api/lineup-snapshots/${shared.body.snapshotId}`).set(as("coach2"));
    expect(snapshot.body.state.substituteKeeperSlots).toEqual([5]);
    expect(snapshot.body.state.pattern).toBe("trim");
    expect(snapshot.body.state.keeperColor).toBe("pink");
    const invalid = { ...s, substituteKeeperSlots: [6] };
    expect((await save("coach3", saved.body.version, invalid)).status).toBe(400);
    const cleared = { ...s, substituteKeeperSlots: [] };
    expect((await save("coach3", saved.body.version, cleared)).status).toBe(200);
    const retained = await request(app).get(`/api/lineup-snapshots/${shared.body.snapshotId}`).set(as("coach2"));
    expect(retained.body.state.substituteKeeperSlots).toEqual([5]);
  });
  it("never silently overwrites another window and serialises simultaneous initial saves", async () => {
    expect((await save("coach", 0)).status).toBe(409);
    const responses = await Promise.all([save("coach2", 0), save("coach2", 0)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  });
  it("blocks sharing to players, managers, admins, other clubs, self or a stale draft", async () => {
    for (const id of [ids.player, ids.manager, ids.admin, ids.outsider, ids.coach]) {
      const r = await request(app).post(`/api/teams/${teamId}/lineup/share`).set(as("coach"))
        .send({ version, coachIds: [id] });
      expect(r.status).toBe(403);
    }
    expect((await request(app).post(`/api/teams/${teamId}/lineup/share`).set(as("coach"))
      .send({ version: 999, coachIds: [ids.coach2] })).status).toBe(409);
  });
  it("shares an immutable snapshot to a new private coach chat only", async () => {
    const r = await request(app).post(`/api/teams/${teamId}/lineup/share`).set(as("coach"))
      .send({ version, coachIds: [ids.coach2] });
    expect(r.status).toBe(201);
    ({ snapshotId, chatId } = r.body);
    const members = await db.select().from(chatMembersTable).where(eq(chatMembersTable.chatId, chatId));
    expect(members.map((m) => m.userId).sort()).toEqual([ids.coach, ids.coach2].sort());
    const msg = await request(app).get(`/api/chats/${chatId}/messages`).set(as("coach2"));
    expect(msg.status).toBe(200);
    expect(msg.body[0].body).toBe(`Nahreo lineup: ${snapshotId}`);
    const edited = state(); edited.title = "Changed after sharing";
    const saved = await save("coach", version, edited);
    expect(saved.status).toBe(200); version = saved.body.version;
    const image = await request(app).get(`/api/lineup-snapshots/${snapshotId}`).set(as("coach2"));
    expect(image.status).toBe(200);
    expect(image.body.state.title).toBe("Saturday XI");
    expect(image.body.players[0]).toEqual({ id: ids.player, name: "player Test", jerseyNumber: null });
    expect(image.headers["cache-control"]).toContain("no-store");
  });
  it("reuses an existing direct chat with the same coach instead of creating a new chat", async () => {
    const second = await request(app).post(`/api/teams/${teamId}/lineup/share`).set(as("coach"))
      .send({ version, coachIds: [ids.coach2] });
    expect(second.status).toBe(201);
    expect(second.body.chatId).toBe(chatId);
    expect(second.body.snapshotId).not.toBe(snapshotId);

    const msgs = await request(app).get(`/api/chats/${chatId}/messages`).set(as("coach2"));
    expect(msgs.status).toBe(200);
    expect(msgs.body.map((m: { body: string }) => m.body)).toContain(`Nahreo lineup: ${second.body.snapshotId}`);
  });
  it("reuses a pre-existing group chat only when membership matches exactly and never reuses a team chat", async () => {
    const [teamChat] = await db.insert(chatsTable).values({
      clubId, teamId, name: "All team chat", type: "team",
    }).returning();
    await db.insert(chatMembersTable).values([ids.coach, ids.coach2, ids.coach3].map((userId) => ({ chatId: teamChat.id, userId })));

    const [groupChat] = await db.insert(chatsTable).values({
      clubId, teamId: null, name: "Coaching staff", type: "group",
    }).returning();
    await db.insert(chatMembersTable).values([ids.coach, ids.coach2, ids.coach3].map((userId) => ({ chatId: groupChat.id, userId })));

    const shared = await request(app).post(`/api/teams/${teamId}/lineup/share`).set(as("coach"))
      .send({ version, coachIds: [ids.coach2, ids.coach3] });
    expect(shared.status).toBe(201);
    expect(shared.body.chatId).toBe(groupChat.id);
    expect(shared.body.chatId).not.toBe(teamChat.id);

    await db.delete(chatMembersTable).where(eq(chatMembersTable.chatId, teamChat.id));
    await db.delete(chatsTable).where(eq(chatsTable.id, teamChat.id));
  });
  it("a copied snapshot ID never grants access to unselected coaches or other roles", async () => {
    for (const role of ["coach3", "player", "manager", "admin", "outsider"]) {
      expect((await request(app).get(`/api/lineup-snapshots/${snapshotId}`).set(as(role))).status).toBe(403);
    }
  });
  it("revokes snapshot access when a recipient ceases to coach the team", async () => {
    await db.update(teamMembersTable).set({ role: "manager" })
      .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.userId, ids.coach2)));
    expect((await request(app).get(`/api/lineup-snapshots/${snapshotId}`).set(as("coach2"))).status).toBe(403);
  });
  it("retains historical snapshot names but prevents selecting departed players in a new save", async () => {
    await db.delete(teamMembersTable).where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.userId, ids.player)));
    expect((await save("coach", version)).status).toBe(400);
    const image = await request(app).get(`/api/lineup-snapshots/${snapshotId}`).set(as("coach"));
    expect(image.status).toBe(200);
    expect(image.body.players[0].name).toBe("player Test");
  });
});
