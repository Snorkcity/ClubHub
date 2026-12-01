import { pgTable, serial, integer, text, jsonb, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { teamsTable } from "./teams";
import { usersTable } from "./users";
import { chatsTable } from "./chats";

export const lineupsTable = pgTable("lineups", {
  id: serial("id").primaryKey(),
  teamId: integer("team_id").notNull().references(() => teamsTable.id),
  coachId: integer("coach_id").notNull().references(() => usersTable.id),
  version: integer("version").notNull().default(1),
  state: jsonb("state").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("lineups_team_coach_unique").on(t.teamId, t.coachId)]);

export const lineupSnapshotsTable = pgTable("lineup_snapshots", {
  id: text("id").primaryKey(),
  teamId: integer("team_id").notNull().references(() => teamsTable.id),
  coachId: integer("coach_id").notNull().references(() => usersTable.id),
  chatId: integer("chat_id").notNull().references(() => chatsTable.id),
  teamName: text("team_name").notNull(),
  state: jsonb("state").notNull(),
  players: jsonb("players").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertLineupSchema = createInsertSchema(lineupsTable).omit({ id: true, updatedAt: true });
export type InsertLineup = z.infer<typeof insertLineupSchema>;
export type Lineup = typeof lineupsTable.$inferSelect;
export const insertLineupSnapshotSchema = createInsertSchema(lineupSnapshotsTable).omit({ createdAt: true });
export type InsertLineupSnapshot = z.infer<typeof insertLineupSnapshotSchema>;
export type LineupSnapshot = typeof lineupSnapshotsTable.$inferSelect;
