/** Respect the shared team context; only infer a team from an unfiltered view. */
export function selectLineupTeam<T extends { teamId: number }>(
  coachTeams: readonly T[],
  activeTeamId: number | null,
): T | undefined {
  if (activeTeamId !== null) return coachTeams.find((team) => team.teamId === activeTeamId);
  return coachTeams.length === 1 ? coachTeams[0] : undefined;
}
