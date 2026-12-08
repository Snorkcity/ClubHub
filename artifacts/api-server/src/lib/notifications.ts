import { and, asc, eq, inArray, ne } from "drizzle-orm";
import webpush from "web-push";
import { personBelongsToClub } from "./club-membership";
import {
  clubMembersTable, db, guardianshipsTable, notificationRecipientsTable, notificationsTable,
  pushSubscriptionsTable, teamMembersTable, teamsTable, usersTable,
} from "@workspace/db";

export type InvitedRole = "coaches" | "players" | "parents";

/** Resolves only users belonging to this club, including guardians of team players. */
export async function resolveTeamRecipients(
  clubId: number,
  teamId: number,
  roles: readonly InvitedRole[],
  actorId: number,
) {
  const [team] = await db.select({ id: teamsTable.id }).from(teamsTable)
    .where(and(eq(teamsTable.id, teamId), eq(teamsTable.clubId, clubId)));
  if (!team) return [];
  const ids = new Set<number>();
  const members = await db.select({ userId: teamMembersTable.userId, role: teamMembersTable.role })
    .from(teamMembersTable).innerJoin(usersTable, eq(teamMembersTable.userId, usersTable.id))
    .where(and(eq(teamMembersTable.teamId, teamId), personBelongsToClub(clubId)));
  if (roles.includes("coaches")) {
    for (const member of members)
      if (member.role === "coach" || member.role === "manager") ids.add(member.userId);
  }
  if (roles.includes("players")) {
    for (const member of members) if (member.role === "player") ids.add(member.userId);
  }
  // Player event invitations are actionable by their linked guardians too;
  // `parents` additionally supports guardian-only invitations.
  if (roles.includes("players") || roles.includes("parents")) {
    const players = members.filter((m) => m.role === "player").map((m) => m.userId);
    if (players.length) {
      const guardians = await db.select({ guardianId: guardianshipsTable.guardianId })
        .from(guardianshipsTable).innerJoin(usersTable, eq(guardianshipsTable.guardianId, usersTable.id))
        .where(and(inArray(guardianshipsTable.playerId, players), personBelongsToClub(clubId)));
      for (const guardian of guardians) ids.add(guardian.guardianId);
    }
  }
  ids.delete(actorId);
  return [...ids];
}

export async function resolvePostRecipients(clubId: number, teamIds: readonly number[], actorId: number) {
  const recipients = new Set<number>();
  for (const teamId of teamIds) {
    for (const id of await resolveTeamRecipients(clubId, teamId, ["coaches", "players", "parents"], actorId))
      recipients.add(id);
  }
  return [...recipients];
}

function configured() {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  return Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT);
}

export async function deliverPush(userIds: number[], payload: { title: string; body: string; deepLink: string }) {
  if (!configured() || !userIds.length) return;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  webpush.setVapidDetails(VAPID_SUBJECT!, VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);
  const subscriptions = await db.select().from(pushSubscriptionsTable)
    .innerJoin(usersTable, eq(pushSubscriptionsTable.userId, usersTable.id))
    .where(and(inArray(pushSubscriptionsTable.userId, userIds), eq(usersTable.pushNotificationsEnabled, true)));
  const safe = JSON.stringify({ title: payload.title.slice(0, 100), body: payload.body.slice(0, 180), deepLink: payload.deepLink.startsWith("/") ? payload.deepLink : "/" });
  await Promise.allSettled(subscriptions.map(async ({ push_subscriptions: subscription }) => {
    try {
      await webpush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, safe);
    } catch (error: unknown) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410)
        await db.delete(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.id, subscription.id));
    }
  }));
}

export async function createNotification(input: {
  clubId: number; actorId: number; kind: "event" | "post" | "development" | "member"; title: string; body: string;
  deepLink: string; recipientIds: number[];
}) {
  const recipientIds = [...new Set(input.recipientIds)].filter((id) => id !== input.actorId);
  if (!recipientIds.length) return;
  const [notification] = await db.insert(notificationsTable).values({
    ...input, title: input.title.slice(0, 100), body: input.body.slice(0, 180),
    deepLink: input.deepLink.startsWith("/") ? input.deepLink : "/",
  }).returning();
  await db.insert(notificationRecipientsTable).values(recipientIds.map((userId) => ({ notificationId: notification.id, userId })));
  // Notifications are durable before this intentionally best-effort operation.
  await deliverPush(recipientIds, notification).catch(() => undefined);
}

/**
 * Resolves the single contact for new-member join alerts on a team:
 * the earliest coach or manager added to the team (excluding the joining user),
 * falling back to the club admin if the team has no coach or manager yet.
 */
export async function resolveTeamJoinAlertRecipients(
  clubId: number,
  teamId: number,
  excludeUserId: number,
): Promise<number[]> {
  const [team] = await db.select({ id: teamsTable.id }).from(teamsTable)
    .where(and(eq(teamsTable.id, teamId), eq(teamsTable.clubId, clubId)));
  if (!team) return [];

  const [firstStaff] = await db
    .select({ userId: teamMembersTable.userId })
    .from(teamMembersTable)
    .innerJoin(usersTable, eq(teamMembersTable.userId, usersTable.id))
    .where(and(
      eq(teamMembersTable.teamId, teamId),
      inArray(teamMembersTable.role, ["coach", "manager"]),
      ne(teamMembersTable.userId, excludeUserId),
      personBelongsToClub(clubId),
    ))
    .orderBy(asc(teamMembersTable.id))
    .limit(1);
  if (firstStaff) return [firstStaff.userId];

  const [clubAdmin] = await db
    .select({ userId: clubMembersTable.userId })
    .from(clubMembersTable)
    .innerJoin(usersTable, eq(clubMembersTable.userId, usersTable.id))
    .where(and(
      eq(clubMembersTable.clubId, clubId),
      eq(clubMembersTable.role, "admin"),
      ne(clubMembersTable.userId, excludeUserId),
    ))
    .orderBy(asc(clubMembersTable.id))
    .limit(1);
  return clubAdmin ? [clubAdmin.userId] : [];
}

const JOIN_ROLE_LABELS: Record<"player" | "manager" | "coach" | "guardian", string> = {
  player: "Player",
  manager: "Manager",
  coach: "Coach",
  guardian: "Parent/Guardian",
};

export async function notifyTeamMemberJoined(input: {
  clubId: number;
  teamId: number;
  teamName: string;
  userId: number;
  memberName: string;
  role: "player" | "manager" | "coach" | "guardian";
  pendingGuardianChildName?: string;
}) {
  const recipientIds = await resolveTeamJoinAlertRecipients(
    input.clubId,
    input.teamId,
    input.userId,
  );
  if (!recipientIds.length) return;

  const isGuardianRequest = Boolean(input.pendingGuardianChildName);
  const title = isGuardianRequest
    ? `New join request for ${input.teamName}`
    : `New member joined ${input.teamName}`;
  const body = isGuardianRequest
    ? `${input.memberName} requested to join ${input.teamName} as a Parent/Guardian for ${input.pendingGuardianChildName}.`
    : `${input.memberName} joined ${input.teamName} as a ${JOIN_ROLE_LABELS[input.role]}.`;
  const deepLink = isGuardianRequest ? "/people" : `/people/${input.userId}`;

  await createNotification({
    clubId: input.clubId,
    actorId: input.userId,
    kind: "member",
    title,
    body,
    deepLink,
    recipientIds,
  });
}