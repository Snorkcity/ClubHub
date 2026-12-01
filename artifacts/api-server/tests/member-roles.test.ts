import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";

vi.mock("@clerk/express", () => ({
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: { headers: Record<string, string> }) => ({ userId: req.headers["x-test-user"] ?? null }),
  clerkClient: { users: { getUser: async () => { throw Error("Unexpected provisioning"); } } },
}));
import {
  db, pool, clubsTable, teamsTable, usersTable, clubMembersTable, teamMembersTable,
  guardianshipsTable, chatsTable, chatMembersTable, teamReadsTable,
} from "@workspace/db";
import app from "../src/app";

beforeAll(() => { if (!process.env.DATABASE_URL?.includes("clubhub_test")) throw Error("Disposable DB required"); });
afterAll(() => pool.end());

async function fixture() {
  const id = randomUUID();
  const [club, foreignClub] = await db.insert(clubsTable).values([{ name: id }, { name: `${id} foreign` }]).returning();
  const [team, other, foreign] = await db.insert(teamsTable).values([
    { clubId: club.id, name: "Role team", ageGroup: "U14" },
    { clubId: club.id, name: "Other team", ageGroup: "U14" },
    { clubId: foreignClub.id, name: "Foreign", ageGroup: "U14" },
  ]).returning();
  const people: Record<string, typeof usersTable.$inferSelect> = {};
  for (const role of ["admin", "coach", "otherCoach", "manager", "player", "child", "parent", "foreign"]) {
    const clubId = role === "foreign" ? foreignClub.id : club.id;
    const [p] = await db.insert(usersTable).values({
      clubId, clerkUserId: `${id}_${role}`, firstName: role, lastName: "Role test", email: `${id}_${role}@example.test`,
    }).returning();
    people[role] = p;
    await db.insert(clubMembersTable).values({ clubId, userId: p.id, role: role === "admin" ? "admin" : "member" });
    if (["coach", "otherCoach", "manager", "player", "child", "foreign"].includes(role))
      await db.insert(teamMembersTable).values({
        teamId: role === "otherCoach" ? other.id : role === "foreign" ? foreign.id : team.id,
        userId: p.id, role: role.includes("Coach") || role === "coach" ? "coach" : role === "manager" ? "manager" : "player",
        jerseyNumber: role === "player" ? 7 : null,
      });
  }
  await db.insert(guardianshipsTable).values({ guardianId: people.parent.id, playerId: people.child.id });
  const [chat] = await db.insert(chatsTable).values({ clubId: club.id, teamId: team.id, name: "Team", type: "team" }).returning();
  const auth = (who = "coach") => ({ "x-test-user": people[who].clerkUserId!, "X-Nahreo-Club": String(club.id) });
  const correct = (target: string, role: string, extra = {}, actor = "coach", targetTeam = team.id) => request(app)
    .post(`/api/teams/${targetTeam}/people/${people[target].id}/role`).set(auth(actor)).send({ role, ...extra });
  const members = (who: string) => db.select().from(teamMembersTable)
    .where(and(eq(teamMembersTable.userId, people[who].id), eq(teamMembersTable.teamId, team.id)));
  return { club, team, other, foreign, people, chat, auth, correct, members };
}

describe("coach-managed role and guardian corrections", () => {
  it("updates only this team's role while preserving identity, jersey, club role and history", async () => {
    const f = await fixture();
    await db.insert(teamMembersTable).values({ teamId: f.other.id, userId: f.people.player.id, role: "player" });
    await db.insert(teamReadsTable).values({ teamId: f.team.id, userId: f.people.player.id, section: "home" });
    const result = await f.correct("player", "coach");
    expect(result.status).toBe(200);
    expect((await f.members("player"))[0]).toMatchObject({ role: "coach", jerseyNumber: 7 });
    expect((await db.select().from(teamMembersTable).where(and(eq(teamMembersTable.userId, f.people.player.id), eq(teamMembersTable.teamId, f.other.id))))[0].role).toBe("player");
    expect((await db.select().from(clubMembersTable).where(eq(clubMembersTable.userId, f.people.player.id)))[0].role).toBe("member");
    expect(await db.select().from(teamReadsTable).where(eq(teamReadsTable.userId, f.people.player.id))).toHaveLength(1);
    expect(await db.select().from(chatMembersTable).where(eq(chatMembersTable.userId, f.people.player.id))).toHaveLength(1);
  });

  it("denies managers, players, parents and coaches from another team", async () => {
    const f = await fixture();
    for (const actor of ["manager", "player", "parent", "otherCoach"])
      expect((await f.correct("player", "coach", {}, actor)).status).toBe(403);
    expect((await f.members("player"))[0].role).toBe("player");
    expect((await f.correct("player", "admin")).status).toBe(400);
  });

  it("allows club admins without a coaching role and preserves admin authority", async () => {
    const f = await fixture();
    expect((await f.correct("manager", "coach", {}, "admin")).status).toBe(200);
    expect((await db.select().from(clubMembersTable).where(eq(clubMembersTable.userId, f.people.admin.id)))[0].role).toBe("admin");
  });

  it("converts a mistaken player to a parent atomically, requiring a real player from this team", async () => {
    const f = await fixture();
    expect((await f.correct("player", "guardian", { playerId: f.people.foreign.id })).status).toBe(400);
    expect((await f.members("player"))[0].role).toBe("player");
    expect((await f.correct("player", "guardian", { playerId: f.people.player.id })).status).toBe(400);
    expect((await f.correct("player", "guardian", { playerId: f.people.child.id })).status).toBe(200);
    expect(await f.members("player")).toHaveLength(0);
    expect((await db.select().from(guardianshipsTable).where(eq(guardianshipsTable.guardianId, f.people.player.id)))[0])
      .toMatchObject({ playerId: f.people.child.id, canManage: true, relationship: "parent" });
    expect(await db.select().from(usersTable).where(eq(usersTable.id, f.people.player.id))).toHaveLength(1);
    expect(await db.select().from(chatMembersTable).where(eq(chatMembersTable.userId, f.people.player.id))).toHaveLength(1);
  });

  it("can give a parent a team role without deleting their family links or upgrading existing permissions", async () => {
    const f = await fixture();
    expect((await f.correct("parent", "manager")).status).toBe(200);
    expect((await f.members("parent"))[0].role).toBe("manager");
    await db.update(guardianshipsTable).set({ canManage: false }).where(eq(guardianshipsTable.guardianId, f.people.parent.id));
    expect((await f.correct("parent", "guardian", { playerId: f.people.child.id })).status).toBe(200);
    expect((await db.select().from(guardianshipsTable).where(eq(guardianshipsTable.guardianId, f.people.parent.id)))[0].canManage).toBe(false);
  });

  it("rejects last-coach removal, duplicate roles and stale membership selection", async () => {
    const f = await fixture();
    expect((await f.correct("coach", "manager")).status).toBe(409);
    const [coachRole] = await db.insert(teamMembersTable).values({ teamId: f.team.id, userId: f.people.player.id, role: "coach" }).returning();
    expect((await f.correct("player", "manager")).status).toBe(409);
    expect((await f.correct("player", "player", { membershipId: coachRole.id })).status).toBe(409);
    expect((await f.correct("manager", "player", { membershipId: coachRole.id })).status).toBe(409);
  });

  it("does not let IDs cross team or club boundaries", async () => {
    const f = await fixture();
    expect((await f.correct("foreign", "coach")).status).toBe(404);
    expect((await f.correct("otherCoach", "coach")).status).toBe(403);
    expect((await f.correct("player", "coach", {}, "coach", f.foreign.id)).status).toBe(403);
  });

  it("lets a coach fix family links, with immediate team-chat access changes", async () => {
    const f = await fixture();
    const create = (guardian: string, player: string, actor = "coach") => request(app).post("/api/guardianships").set(f.auth(actor))
      .send({ guardianId: f.people[guardian].id, playerId: f.people[player].id, relationship: "parent", canManage: true });
    expect((await create("manager", "child", "manager")).status).toBe(403);
    expect((await create("manager", "foreign")).status).toBe(403);
    expect((await create("child", "child")).status).toBe(400);
    const added = await create("player", "child");
    expect(added.status).toBe(201);
    expect((await create("player", "child")).status).toBe(409);
    expect((await request(app).delete(`/api/guardianships/${added.body.id}`).set(f.auth("otherCoach"))).status).toBe(403);
    expect((await request(app).delete(`/api/guardianships/${added.body.id}`).set(f.auth())).status).toBe(204);
    // Player still has direct team membership, so removing a family link must not evict them.
    expect(await db.select().from(chatMembersTable).where(eq(chatMembersTable.userId, f.people.player.id))).toHaveLength(1);
    const [parentLink] = await db.select().from(guardianshipsTable).where(eq(guardianshipsTable.guardianId, f.people.parent.id));
    await db.insert(chatMembersTable).values({ chatId: f.chat.id, userId: f.people.parent.id });
    expect((await request(app).delete(`/api/guardianships/${parentLink.id}`).set(f.auth())).status).toBe(204);
    expect(await db.select().from(chatMembersTable).where(eq(chatMembersTable.userId, f.people.parent.id))).toHaveLength(0);
  });

  it("blocks legacy role-change bypass and revokes coach-only lineup access after correction", async () => {
    const f = await fixture();
    const [member] = await f.members("player");
    expect((await request(app).patch(`/api/team-members/${member.id}`).set(f.auth("manager")).send({ role: "coach" })).status).toBe(409);
    expect((await f.correct("player", "coach")).status).toBe(200);
    expect((await request(app).get(`/api/teams/${f.team.id}/lineup`).set(f.auth("player"))).status).toBe(200);
    expect((await f.correct("player", "manager")).status).toBe(200);
    expect((await request(app).get(`/api/teams/${f.team.id}/lineup`).set(f.auth("player"))).status).toBe(403);
  });
});
