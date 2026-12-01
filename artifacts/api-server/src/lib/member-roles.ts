import { and, eq, inArray } from "drizzle-orm";
import { db, teamsTable, teamMembersTable, guardianshipsTable, chatsTable, chatMembersTable } from "@workspace/db";

export type MemberRoleTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Role corrections are more privileged than routine roster editing. */
export async function canCorrectTeamRoles(userId: number, teamId: number, clubId: number, admin: boolean) {
  const [team] = await db.select({ id: teamsTable.id }).from(teamsTable)
    .where(and(eq(teamsTable.id, teamId), eq(teamsTable.clubId, clubId)));
  if (!team) return false;
  if (admin) return true;
  const [coach] = await db.select({ id: teamMembersTable.id }).from(teamMembersTable)
    .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.userId, userId), eq(teamMembersTable.role, "coach")));
  return !!coach;
}

/** A coach can correct family relationships for players on their own team. */
export async function canCorrectPlayerFamily(userId: number, playerId: number, clubId: number, admin: boolean) {
  if (admin) return true;
  const teams = await db.select({ teamId: teamMembersTable.teamId }).from(teamMembersTable)
    .innerJoin(teamsTable, eq(teamsTable.id, teamMembersTable.teamId))
    .where(and(eq(teamsTable.clubId, clubId), eq(teamMembersTable.userId, playerId), eq(teamMembersTable.role, "player")));
  for (const team of teams) if (await canCorrectTeamRoles(userId, team.teamId, clubId, false)) return true;
  return false;
}

/** Keep only the public team chat in sync; never grant private chat access. */
export async function syncMemberTeamChat(tx: MemberRoleTx, userId: number, teamId: number) {
  const [direct] = await tx.select({ id: teamMembersTable.id }).from(teamMembersTable)
    .where(and(eq(teamMembersTable.teamId, teamId), eq(teamMembersTable.userId, userId)));
  const wards = await tx.select({ playerId: guardianshipsTable.playerId }).from(guardianshipsTable)
    .where(eq(guardianshipsTable.guardianId, userId));
  const [ward] = wards.length ? await tx.select({ id: teamMembersTable.id }).from(teamMembersTable)
    .where(and(eq(teamMembersTable.teamId, teamId), inArray(teamMembersTable.userId, wards.map(w => w.playerId)))) : [];
  const chats = await tx.select({ id: chatsTable.id }).from(chatsTable)
    .where(and(eq(chatsTable.teamId, teamId), eq(chatsTable.type, "team")));
  for (const chat of chats) {
    if (direct || ward) await tx.insert(chatMembersTable).values({ chatId: chat.id, userId }).onConflictDoNothing();
    else await tx.delete(chatMembersTable).where(and(eq(chatMembersTable.chatId, chat.id), eq(chatMembersTable.userId, userId)));
  }
}
