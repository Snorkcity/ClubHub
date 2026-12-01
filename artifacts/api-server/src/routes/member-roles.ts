import { Router } from "express";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, usersTable, teamMembersTable, guardianshipsTable } from "@workspace/db";
import { CorrectMemberRoleBody } from "@workspace/api-zod";
import { requireAuth, type AuthedRequest } from "../lib/auth";
import { personBelongsToClub } from "../lib/club-membership";
import { canCorrectTeamRoles, syncMemberTeamChat } from "../lib/member-roles";

const router = Router();

router.post("/teams/:teamId/people/:personId/role", requireAuth, async (req, res) => {
  const { clubId, localUser, isClubAdmin } = req as AuthedRequest;
  const teamId = Number(req.params.teamId), personId = Number(req.params.personId);
  const parsed = CorrectMemberRoleBody.safeParse(req.body);
  if (![teamId, personId].every(id => Number.isSafeInteger(id) && id > 0) || !parsed.success) {
    res.status(400).json({ error: "Choose a valid team, person and role." }); return;
  }
  if (!await canCorrectTeamRoles(localUser.id, teamId, clubId, isClubAdmin)) {
    res.status(403).json({ error: "Only this team's coaches or club admins can correct roles." }); return;
  }
  const [person] = await db.select().from(usersTable)
    .where(and(eq(usersTable.id, personId), personBelongsToClub(clubId)));
  if (!person) { res.status(404).json({ error: "Person not found in this club." }); return; }
  const body = parsed.data;
  const result = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"member-role:" + teamId}))`);
    // Recheck authority under the team correction lock, including self-demotion races.
    if (!isClubAdmin) {
      const [actor] = await tx.select().from(teamMembersTable).where(and(
        eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.userId, localUser.id), eq(teamMembersTable.role, "coach")));
      if (!actor) return { status: 403, error: "Your coaching access has changed. Refresh and try again." };
    }
    const memberships = await tx.select().from(teamMembersTable)
      .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.userId, personId))).for("update");
    const existing = body.membershipId ? memberships.find(m => m.id === body.membershipId)
      : memberships.length === 1 ? memberships[0] : undefined;
    if ((body.membershipId && !existing) || (!body.membershipId && memberships.length > 1))
      return { status: 409, error: "This person's roles have changed. Refresh and choose the role to correct." };
    if (!existing) {
      const wards = await tx.select({ playerId: guardianshipsTable.playerId }).from(guardianshipsTable)
        .where(eq(guardianshipsTable.guardianId, personId));
      const [connected] = wards.length ? await tx.select().from(teamMembersTable).where(and(
        eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.role, "player"),
        inArray(teamMembersTable.userId, wards.map(w => w.playerId)))) : [];
      if (!connected) return { status: 403, error: "This person is not connected to this team." };
    }
    if (existing?.role === "coach" && body.role !== "coach") {
      const coaches = await tx.select().from(teamMembersTable)
        .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.role, "coach")));
      if (coaches.length <= 1) return { status: 409, error: "Keep at least one coach on the team. Assign another coach first." };
    }
    if (body.role === "guardian") {
      if (!body.playerId || body.playerId === personId)
        return { status: 400, error: "Choose the player this parent or guardian is responsible for." };
      const [player] = await tx.select({ id: usersTable.id }).from(usersTable)
        .innerJoin(teamMembersTable, eq(teamMembersTable.userId, usersTable.id))
        .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.role, "player"),
          eq(usersTable.id, body.playerId), personBelongsToClub(clubId)));
      if (!player) return { status: 400, error: "Choose a current player from this team." };
      const [link] = await tx.select().from(guardianshipsTable).where(and(
        eq(guardianshipsTable.guardianId, personId), eq(guardianshipsTable.playerId, body.playerId)));
      if (!link) await tx.insert(guardianshipsTable).values({
        guardianId: personId, playerId: body.playerId, relationship: body.relationship ?? "parent", canManage: true,
      }).onConflictDoNothing();
      // Existing family permissions are deliberately preserved, not silently upgraded.
      if (existing) await tx.delete(teamMembersTable).where(eq(teamMembersTable.id, existing.id));
    } else {
      if (memberships.some(m => m.id !== existing?.id && m.role === body.role))
        return { status: 409, error: "This person already has that role on this team." };
      if (existing) await tx.update(teamMembersTable).set({ role: body.role }).where(eq(teamMembersTable.id, existing.id));
      else await tx.insert(teamMembersTable).values({ userId: personId, teamId, role: body.role });
    }
    await syncMemberTeamChat(tx, personId, teamId);
    return { status: 200 };
  });
  if ("error" in result) { res.status(result.status).json({ error: result.error }); return; }
  res.json({ teamId, personId, role: body.role });
});

export default router;
