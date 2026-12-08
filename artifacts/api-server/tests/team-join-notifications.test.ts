/**
 * Integration tests for new-member team join notifications:
 * - Notifies only the earliest coach or manager on the team (skipping players).
 * - Falls back to the club admin when no coach or manager exists on the team
 *   (including when the joiner themselves is the first manager).
 * - Shifts automatically to the next earliest coach/manager if the first leaves.
 * - Fires on team-code joins, new guardian join requests, and first-time
 *   invitation acceptances without spamming on repeat submissions.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import request from "supertest";
import { and, desc, eq, inArray } from "drizzle-orm";

vi.mock("@clerk/express", () => ({
  clerkMiddleware: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: { headers: Record<string, string> }) => ({ userId: req.headers["x-test-user"] ?? null }),
  clerkClient: {
    users: {
      getUser: async (id: string) => ({
        firstName: "Joiner",
        lastName: id,
        primaryEmailAddressId: "p",
        emailAddresses: [{
          id: "p",
          emailAddress: `${id}@join-notif.test`,
          verification: { status: "verified" },
        }],
      }),
    },
  },
}));

import {
  chatMembersTable, chatsTable, clubMembersTable, clubsTable, db,
  guardianshipsTable, notificationRecipientsTable, notificationsTable, pool,
  teamInvitationsTable, teamJoinCodesTable, teamJoinRequestsTable,
  teamMembersTable, teamsTable, usersTable,
} from "@workspace/db";
import app from "../src/app";

const PREFIX = "test_join_notif_";
const as = (id: string) => ({ "x-test-user": PREFIX + id });

let clubId = 0;
let mainTeamId = 0;
let noStaffTeamId = 0;
let mainCode = "";
let noStaffCode = "";
let clubAdminId = 0;
let earlyPlayerId = 0;
let firstStaffId = 0;
let secondCoachId = 0;

async function notificationsFor(userId: number) {
  return db
    .select({
      id: notificationsTable.id,
      kind: notificationsTable.kind,
      title: notificationsTable.title,
      body: notificationsTable.body,
      deepLink: notificationsTable.deepLink,
      actorId: notificationsTable.actorId,
    })
    .from(notificationRecipientsTable)
    .innerJoin(notificationsTable, eq(notificationRecipientsTable.notificationId, notificationsTable.id))
    .where(and(eq(notificationRecipientsTable.userId, userId), eq(notificationsTable.clubId, clubId)))
    .orderBy(desc(notificationsTable.id));
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL?.includes("clubhub_test"))
    throw new Error("Refusing to run outside the disposable clubhub_test database");

  const [club] = await db.insert(clubsTable).values({ name: "Join Alert Club" }).returning();
  clubId = club.id;

  const [mainTeam, noStaffTeam] = await db.insert(teamsTable).values([
    { clubId, name: "NPLM", ageGroup: "Seniors" },
    { clubId, name: "U14 New", ageGroup: "U14" },
  ]).returning();
  mainTeamId = mainTeam.id;
  noStaffTeamId = noStaffTeam.id;

  async function makeUser(slug: string, clubRole: "admin" | "member" = "member") {
    const [u] = await db.insert(usersTable).values({
      clubId,
      clerkUserId: PREFIX + slug,
      email: `${PREFIX}${slug}@join-notif.test`,
      firstName: slug,
      lastName: "User",
    }).returning();
    await db.insert(clubMembersTable).values({ clubId, userId: u.id, role: clubRole });
    return u.id;
  }

  clubAdminId = await makeUser("clubadmin", "admin");
  earlyPlayerId = await makeUser("earlyplayer");
  firstStaffId = await makeUser("firststaff");
  secondCoachId = await makeUser("secondcoach");

  // Insert a player BEFORE any coach/manager so we verify players are never picked.
  await db.insert(teamMembersTable).values({ teamId: mainTeamId, userId: earlyPlayerId, role: "player" });
  await db.insert(teamMembersTable).values({ teamId: mainTeamId, userId: firstStaffId, role: "manager" });
  await db.insert(teamMembersTable).values({ teamId: mainTeamId, userId: secondCoachId, role: "coach" });

  // No-staff team has only a player.
  await db.insert(teamMembersTable).values({ teamId: noStaffTeamId, userId: earlyPlayerId, role: "player" });

  await db.insert(chatsTable).values([
    { clubId, teamId: mainTeamId, type: "team", name: "NPLM chat" },
    { clubId, teamId: noStaffTeamId, type: "team", name: "U14 New chat" },
  ]);

  mainCode = "NPLM2026";
  noStaffCode = "U14N2026";
  await db.insert(teamJoinCodesTable).values([
    { teamId: mainTeamId, code: mainCode },
    { teamId: noStaffTeamId, code: noStaffCode },
  ]);
});

afterAll(async () => {
  const clubUsers = (await db.select({ id: usersTable.id }).from(usersTable)
    .where(eq(usersTable.clubId, clubId))).map((u) => u.id);
  await db.delete(notificationsTable).where(eq(notificationsTable.clubId, clubId));
  await db.delete(teamJoinCodesTable).where(inArray(teamJoinCodesTable.teamId, [mainTeamId, noStaffTeamId]));
  if (clubUsers.length) {
    await db.delete(teamJoinRequestsTable).where(inArray(teamJoinRequestsTable.userId, clubUsers));
    await db.delete(teamInvitationsTable).where(inArray(teamInvitationsTable.personId, clubUsers));
    await db.delete(guardianshipsTable).where(inArray(guardianshipsTable.guardianId, clubUsers));
    await db.delete(chatMembersTable).where(inArray(chatMembersTable.userId, clubUsers));
    await db.delete(teamMembersTable).where(inArray(teamMembersTable.userId, clubUsers));
    await db.delete(clubMembersTable).where(inArray(clubMembersTable.userId, clubUsers));
  }
  await db.delete(chatsTable).where(eq(chatsTable.clubId, clubId));
  await db.delete(teamsTable).where(eq(teamsTable.clubId, clubId));
  if (clubUsers.length) await db.delete(usersTable).where(inArray(usersTable.id, clubUsers));
  await db.delete(clubsTable).where(eq(clubsTable.id, clubId));
  await pool.end();
});

describe("New-member team join notifications", () => {
  it("notifies only the earliest coach/manager when a player joins by code, and skips duplicates", async () => {
    const res = await request(app)
      .post("/api/team-codes/join")
      .set(as("newplayer1"))
      .send({ code: mainCode, role: "player", firstName: "Sam", lastName: "Taylor" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("joined");

    const [joinedUser] = await db.select().from(usersTable)
      .where(eq(usersTable.clerkUserId, PREFIX + "newplayer1"));

    const staffAlerts = await notificationsFor(firstStaffId);
    expect(staffAlerts).toHaveLength(1);
    expect(staffAlerts[0]).toMatchObject({
      kind: "member",
      title: "New member joined NPLM",
      body: "Sam Taylor joined NPLM as a Player.",
      deepLink: `/people/${joinedUser.id}`,
    });

    // Neither the earlier player, nor the second coach, nor the club admin gets notified.
    expect(await notificationsFor(earlyPlayerId)).toHaveLength(0);
    expect(await notificationsFor(secondCoachId)).toHaveLength(0);
    expect(await notificationsFor(clubAdminId)).toHaveLength(0);

    // Re-submitting the same code as an existing player does not create a duplicate alert.
    const repeat = await request(app)
      .post("/api/team-codes/join")
      .set(as("newplayer1"))
      .send({ code: mainCode, role: "player", firstName: "Sam", lastName: "Taylor" });
    expect(repeat.status).toBe(200);
    expect(await notificationsFor(firstStaffId)).toHaveLength(1);

    // Re-submitting as manager upgrades the role and alerts the team contact.
    const upgrade = await request(app)
      .post("/api/team-codes/join")
      .set(as("newplayer1"))
      .send({ code: mainCode, role: "manager", firstName: "Sam", lastName: "Taylor" });
    expect(upgrade.status).toBe(200);
    const afterUpgrade = await notificationsFor(firstStaffId);
    expect(afterUpgrade).toHaveLength(2);
    expect(afterUpgrade[0].body).toBe("Sam Taylor joined NPLM as a Manager.");
  });

  it("notifies the team contact once when a parent/guardian submits a pending join request", async () => {
    const beforeCount = (await notificationsFor(firstStaffId)).length;
    const res = await request(app)
      .post("/api/team-codes/join")
      .set(as("newparent1"))
      .send({ code: mainCode, role: "guardian", firstName: "Pat", lastName: "Morgan", childName: "Alex Morgan" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("pending");

    const after = await notificationsFor(firstStaffId);
    expect(after).toHaveLength(beforeCount + 1);
    expect(after[0]).toMatchObject({
      kind: "member",
      title: "New join request for NPLM",
      body: "Pat Morgan requested to join NPLM as a Parent/Guardian for Alex Morgan.",
      deepLink: "/people",
    });

    // Repeat submission while still pending does not send another alert.
    await request(app)
      .post("/api/team-codes/join")
      .set(as("newparent1"))
      .send({ code: mainCode, role: "guardian", firstName: "Pat", lastName: "Morgan", childName: "Alex Morgan" });
    expect(await notificationsFor(firstStaffId)).toHaveLength(beforeCount + 1);
  });

  it("falls back to the club admin when a team has no coach or manager yet, even if the joiner picks manager", async () => {
    const res = await request(app)
      .post("/api/team-codes/join")
      .set(as("firstmgr"))
      .send({ code: noStaffCode, role: "manager", firstName: "Drew", lastName: "Gallagher" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("joined");

    const [joinedMgr] = await db.select().from(usersTable)
      .where(eq(usersTable.clerkUserId, PREFIX + "firstmgr"));

    const adminAlerts = await notificationsFor(clubAdminId);
    expect(adminAlerts).toHaveLength(1);
    expect(adminAlerts[0]).toMatchObject({
      kind: "member",
      title: "New member joined U14 New",
      body: "Drew Gallagher joined U14 New as a Manager.",
      deepLink: `/people/${joinedMgr.id}`,
    });
    // The joiner never notifies themselves.
    expect(await notificationsFor(joinedMgr.id)).toHaveLength(0);
  });

  it("notifies the next earliest coach/manager after the first staff member leaves, including on invitation acceptance", async () => {
    // Remove firstStaffId from mainTeamId so secondCoachId becomes the earliest staff member.
    await db.delete(teamMembersTable).where(and(
      eq(teamMembersTable.teamId, mainTeamId),
      eq(teamMembersTable.userId, firstStaffId),
    ));

    const [invitedUser] = await db.insert(usersTable).values({
      clubId,
      clerkUserId: PREFIX + "invited1",
      email: `${PREFIX}invited1@join-notif.test`,
      firstName: "Casey",
      lastName: "Jordan",
    }).returning();
    await db.insert(clubMembersTable).values({ clubId, userId: invitedUser.id, role: "member" });
    await db.insert(teamMembersTable).values({ teamId: mainTeamId, userId: invitedUser.id, role: "player" });

    const token = "invite-token-join-notif-1";
    const tokenHash = createHash("sha256").update(token).digest("hex");
    await db.insert(teamInvitationsTable).values({
      clubId,
      teamId: mainTeamId,
      personId: invitedUser.id,
      invitedByUserId: secondCoachId,
      tokenHash,
      expiresAt: new Date(Date.now() + 86400_000),
    });

    const accept = await request(app)
      .post("/api/team-invitations/accept")
      .set(as("invited1"))
      .send({ token });
    expect(accept.status).toBe(200);

    const coachAlerts = await notificationsFor(secondCoachId);
    expect(coachAlerts).toHaveLength(1);
    expect(coachAlerts[0]).toMatchObject({
      kind: "member",
      title: "New member joined NPLM",
      body: "Casey Jordan joined NPLM as a Player.",
      deepLink: `/people/${invitedUser.id}`,
    });

    // Replaying acceptance does not send a duplicate alert.
    const replay = await request(app)
      .post("/api/team-invitations/accept")
      .set(as("invited1"))
      .send({ token });
    expect(replay.status).toBe(200);
    expect(await notificationsFor(secondCoachId)).toHaveLength(1);
  });
});
