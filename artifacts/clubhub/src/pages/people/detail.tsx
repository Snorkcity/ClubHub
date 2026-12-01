import { useParams, useSearch, Link } from "wouter";
import { Mail, Phone, ShieldCheck, Users, ArrowLeft, CalendarDays, Brain } from "lucide-react";
import { useGetPerson, getGetPersonQueryKey, useGetMe, useListPeople, getListPeopleQueryKey, useListPlayerDevelopmentReports, getListPlayerDevelopmentReportsQueryKey, useGetPersonLearningPreferences, getGetPersonLearningPreferencesQueryKey, useGetCoachLearningPreferences, getGetCoachLearningPreferencesQueryKey } from "@workspace/api-client-react";
import { format } from "date-fns";

import { LoadingScreen, ErrorState } from "@/components/ui/states";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { LinkGuardianDialog, RemoveGuardianButton } from "@/components/admin/family-admin";
import { TrendingUp } from "lucide-react";
import { LearningPreferenceResult } from "@/components/people/learning-preferences";
import { useTeamFeatures } from "@/lib/team-features";
import { personBackLink } from "@/lib/person-navigation";
import { ManageMemberRole } from "@/components/people/manage-member-role";

export default function PersonDetail() {
  const params = useParams();
  const backLink = personBackLink(useSearch());
  const personId = Number(params.personId);

  const { data, isLoading, error, refetch } = useGetPerson(personId, {
    query: { enabled: !!personId, queryKey: getGetPersonQueryKey(personId) }
  });
  const { data: me } = useGetMe();
  const { featuresFor, activeTeamId } = useTeamFeatures();

  const isAdmin = !!me?.isClubAdmin;
  const coachingTeams = me?.memberships.filter(m => m.role === "coach") ?? [];
  const familyTeamId = coachingTeams.find(m => m.teamId === activeTeamId)?.teamId ??
    (activeTeamId === null && coachingTeams.length === 1 ? coachingTeams[0].teamId : undefined);
  const familyParams = { teamId: familyTeamId };
  const { data: familyTeamPeople } = useListPeople(familyParams, { query: {
    enabled: !isAdmin && familyTeamId !== undefined,
    queryKey: getListPeopleQueryKey(familyParams),
  } });
  const canCorrectFamilyFor = (id: number) => isAdmin || !!familyTeamPeople?.some(p => p.id === id && p.teamRoles.includes("player"));
  const canLinkPlayer = isAdmin || !!familyTeamPeople?.some(p => p.id === personId);
  const targetMemberships = data?.memberships ?? [];
  const playerTeamIds = targetMemberships.filter((membership) =>
    membership.role === "player" &&
    (activeTeamId === null || activeTeamId === membership.teamId) &&
    featuresFor(membership.teamId).learningPreferences,
  ).map((membership) => membership.teamId);
  const targetIsPlayer = playerTeamIds.length > 0;
  const targetIsCoach = targetMemberships.some((membership) => membership.role === "coach");
  const isSelf = data?.person.id === me?.person.id;
  const sharesPlayerTeam = !!me?.memberships.some((membership) =>
    (membership.role === "coach" || membership.role === "manager") && playerTeamIds.includes(membership.teamId),
  );
  const canViewLearningPreferences = targetIsPlayer && (isAdmin || sharesPlayerTeam);
  const {
    data: learningPreferences,
    isLoading: isLoadingLearningPreferences,
    isError: isLearningPreferencesError,
    refetch: refetchLearningPreferences,
  } = useGetPersonLearningPreferences(personId, {
    query: {
      enabled: !!personId && canViewLearningPreferences,
      queryKey: [...getGetPersonLearningPreferencesQueryKey(personId), { activeTeamId }],
    },
  });
  const canViewCoachLearningPreferences = targetIsCoach && (isAdmin || isSelf);
  const {
    data: coachLearningPreferences,
    isLoading: isLoadingCoachLearningPreferences,
    isError: isCoachLearningPreferencesError,
    refetch: refetchCoachLearningPreferences,
  } = useGetCoachLearningPreferences(personId, {
    query: {
      enabled: !!personId && canViewCoachLearningPreferences,
      queryKey: getGetCoachLearningPreferencesQueryKey(personId),
    },
  });

  const { data: reports, isLoading: isLoadingReports } = useListPlayerDevelopmentReports(personId, {
    query: {
      enabled: !!personId,
      queryKey: getListPlayerDevelopmentReportsQueryKey(personId)
    }
  });

  if (isLoading) return <LoadingScreen message="Loading profile..." />;
  if (error || !data) return <ErrorState onRetry={() => refetch()} />;

  const { person, memberships, guardians, wards } = data;
  const guardianIds = guardians.map((g) => g.guardian.id);
  const wardIds = wards.map((w) => w.player.id);

  return (
    <div className="flex-1 overflow-y-auto overflow-x-hidden bg-muted/5">
      {/* Cover Profile */}
      <div className="h-32 md:h-48 w-full bg-gradient-to-r from-primary to-primary/80 shrink-0 relative overflow-hidden">
        <div className="absolute inset-0 bg-black/10" />
        <div className="container relative mx-auto px-4 py-3 md:px-8 lg:max-w-4xl">
          <Link href={backLink.href} className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-bold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            <ArrowLeft className="h-4 w-4" /> {backLink.label}
          </Link>
        </div>
      </div>
      
      <div className="container mx-auto px-4 md:px-8 pb-12 lg:max-w-4xl -mt-8 md:-mt-12">
        <div className="bg-card border rounded-3xl p-6 shadow-sm mb-8 relative">
          <div className="flex flex-col md:flex-row gap-6 items-start md:items-center">
            <Avatar className="h-24 w-24 md:h-32 md:w-32 rounded-3xl border-4 border-card shadow-md z-10 -mt-12 md:-mt-16 bg-card">
              <AvatarImage src={person.avatarUrl || undefined} />
              <AvatarFallback className="text-4xl font-bold bg-primary/10 text-primary">
                {person.firstName?.charAt(0)}{person.lastName?.charAt(0)}
              </AvatarFallback>
            </Avatar>

            <div className="flex-1 min-w-0 w-full pt-2">
              <div className="flex items-center gap-3 mb-2">
                <h1 className="text-3xl md:text-4xl font-display font-bold tracking-tight truncate">
                  {person.fullName}
                </h1>
                {person.isMinor && <Badge variant="secondary" className="font-semibold bg-amber-100 text-amber-800 hover:bg-amber-100 border-transparent">Minor</Badge>}
              </div>
              
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground font-medium">
                {person.email && (
                  <span className="flex items-center"><Mail className="h-4 w-4 mr-2 opacity-70" /> {person.email}</span>
                )}
                {person.phone && (
                  <span className="flex items-center"><Phone className="h-4 w-4 mr-2 opacity-70" /> {person.phone}</span>
                )}
                {person.dateOfBirth && (
                  <span className="flex items-center"><CalendarDays className="h-4 w-4 mr-2 opacity-70" /> Born {format(new Date(person.dateOfBirth), "MMM d, yyyy")}</span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-8">
          <div className="space-y-8">
            {/* Teams */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3"><h2 className="text-xl font-display font-bold flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-primary" /> Teams
              </h2>
              {me && <ManageMemberRole personId={personId} name={person.fullName} memberships={memberships} activeTeamId={activeTeamId} me={me} />}
              </div>
              {memberships.length === 0 ? (
                <Card className="p-6 text-center border-dashed bg-muted/20 rounded-2xl">
                  <p className="text-muted-foreground text-sm">Not assigned to any teams.</p>
                </Card>
              ) : (
                <div className="grid gap-3">
                  {memberships.map((membership) => (
                    <Link key={membership.id} href={`/teams/${membership.teamId}`}>
                      <Card className="p-4 rounded-2xl flex items-center justify-between hover:shadow-md transition-shadow group border-transparent hover:border-border cursor-pointer">
                        <div className="flex flex-col">
                          <span className="font-bold text-lg group-hover:text-primary transition-colors">{membership.teamName}</span>
                          <span className="text-sm font-semibold text-muted-foreground capitalize">{membership.role}</span>
                        </div>
                        {(membership.jerseyNumber || membership.position) && (
                          <div className="text-right">
                            {membership.jerseyNumber && <div className="font-bold font-mono text-primary text-xl leading-none mb-1">#{membership.jerseyNumber}</div>}
                            {membership.position && <div className="text-xs font-semibold text-muted-foreground uppercase">{membership.position}</div>}
                          </div>
                        )}
                      </Card>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Player Development Reports */}
            {reports && reports.length > 0 && (
              <div className="space-y-4">
                <h2 className="text-xl font-display font-bold flex items-center gap-2">
                  <TrendingUp className="h-5 w-5 text-primary" /> Development Reports
                </h2>
                <div className="grid gap-3">
                  {reports.map((report) => (
                    <Link key={report.id} href={`/development/reports/${report.id}`}>
                      <Card className="p-4 rounded-2xl flex flex-col hover:shadow-md transition-shadow group border-transparent hover:border-border cursor-pointer">
                        <div className="flex items-start justify-between">
                          <div>
                            <span className="font-bold text-lg group-hover:text-primary transition-colors block leading-tight mb-1">
                              {report.reportingPeriod} Review
                            </span>
                            <span className="text-sm font-semibold text-muted-foreground">
                              Released {format(new Date(report.releasedAt), "MMM d, yyyy")}
                            </span>
                          </div>
                          <TrendingUp className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors opacity-50" />
                        </div>
                      </Card>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-8">
            {canViewCoachLearningPreferences && (
              <section className="space-y-4" aria-labelledby="coach-learning-preferences-heading">
                <h2 id="coach-learning-preferences-heading" className="text-xl font-display font-bold flex items-center gap-2">
                  <Brain className="h-5 w-5 text-primary" /> Coach communication preferences
                </h2>
                <Card className="rounded-3xl border p-5 shadow-sm md:p-6">
                  {isLoadingCoachLearningPreferences ? (
                    <div className="space-y-4" aria-label="Loading coach preferences">
                      <div className="h-5 w-48 animate-pulse rounded bg-muted" />
                      <div className="h-14 animate-pulse rounded-xl bg-muted" />
                      <div className="h-14 animate-pulse rounded-xl bg-muted" />
                    </div>
                  ) : isCoachLearningPreferencesError ? (
                    <div>
                      <p className="font-semibold">Coach preferences could not be loaded.</p>
                      <p className="mt-1 text-sm text-muted-foreground">Only the coach and club admins can view this snapshot.</p>
                      <button type="button" onClick={() => void refetchCoachLearningPreferences()} className="mt-3 min-h-10 rounded-xl border px-4 text-sm font-semibold hover:bg-muted">Try again</button>
                    </div>
                  ) : !coachLearningPreferences?.completed ? (
                    <div className="rounded-2xl border border-dashed bg-muted/20 p-5">
                      <p className="font-semibold">No snapshot yet</p>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">This coach has not completed their private learning preferences check-in.</p>
                    </div>
                  ) : (
                    <>
                      <p className="mb-5 text-sm leading-relaxed text-muted-foreground">
                        A private, self-reported snapshot to help club admins understand how this coach may prefer to receive new information.
                      </p>
                      <LearningPreferenceResult result={coachLearningPreferences} coachView />
                    </>
                  )}
                </Card>
              </section>
            )}
            {/* Family (Guardians/Wards) */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-display font-bold flex items-center gap-2">
                  <Users className="h-5 w-5 text-primary" /> Family
                </h2>
                {(canLinkPlayer || canCorrectFamilyFor(personId)) && (
                  <div className="flex items-center gap-1">
                    {canCorrectFamilyFor(personId) && <LinkGuardianDialog personId={personId} direction="addGuardian" excludeIds={guardianIds} teamId={isAdmin ? undefined : familyTeamId} />}
                    {canLinkPlayer && <LinkGuardianDialog personId={personId} direction="addPlayer" excludeIds={wardIds} teamId={isAdmin ? undefined : familyTeamId} />}
                  </div>
                )}
              </div>
              
              {guardians.length === 0 && wards.length === 0 ? (
                <Card className="p-6 text-center border-dashed bg-muted/20 rounded-2xl">
                  <p className="text-muted-foreground text-sm">
                    No family members linked.{canLinkPlayer ? " Use the buttons above to link a guardian or player." : ""}
                  </p>
                </Card>
              ) : (
                <Card className="rounded-3xl border shadow-sm overflow-hidden flex flex-col divide-y">
                  {guardians.length > 0 && (
                    <div className="p-4 bg-muted/30">
                      <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Guardians</h3>
                      <div className="space-y-3">
                        {guardians.map(g => (
                          <div key={g.id} className="flex items-center gap-3 p-2 -mx-2 rounded-xl hover:bg-background transition-colors">
                            <Link href={`/people/${g.guardian.id}`} className="flex items-center gap-3 flex-1 min-w-0">
                              <Avatar className="h-10 w-10 border shadow-sm">
                                <AvatarImage src={g.guardian.avatarUrl || undefined} />
                                <AvatarFallback>{g.guardian.firstName?.charAt(0)}</AvatarFallback>
                              </Avatar>
                              <div className="flex flex-col min-w-0">
                                <span className="font-bold text-sm truncate">{g.guardian.fullName}</span>
                                <span className="text-xs text-muted-foreground capitalize">{g.relationship}</span>
                              </div>
                            </Link>
                            {canCorrectFamilyFor(personId) && (
                              <RemoveGuardianButton guardianshipId={g.id} personId={personId} otherId={g.guardian.id} />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  
                  {wards.length > 0 && (
                    <div className="p-4">
                      <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Linked Players</h3>
                      <div className="space-y-3">
                        {wards.map(w => (
                          <div key={w.id} className="flex items-center gap-3 p-2 -mx-2 rounded-xl hover:bg-muted transition-colors">
                            <Link href={`/people/${w.player.id}`} className="flex items-center gap-3 flex-1 min-w-0">
                              <Avatar className="h-10 w-10 border shadow-sm">
                                <AvatarImage src={w.player.avatarUrl || undefined} />
                                <AvatarFallback>{w.player.firstName?.charAt(0)}</AvatarFallback>
                              </Avatar>
                              <div className="flex flex-col min-w-0">
                                <span className="font-bold text-sm truncate">{w.player.fullName}</span>
                                <span className="text-xs text-muted-foreground capitalize">{w.relationship}</span>
                              </div>
                            </Link>
                            {canCorrectFamilyFor(w.player.id) && (
                              <RemoveGuardianButton guardianshipId={w.id} personId={personId} otherId={w.player.id} />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>
              )}
            </div>
            {canViewLearningPreferences && (
              <section className="space-y-4" aria-labelledby="learning-preferences-heading">
                <h2 id="learning-preferences-heading" className="text-xl font-display font-bold flex items-center gap-2">
                  <Brain className="h-5 w-5 text-primary" /> Learning preferences
                </h2>
                <Card className="rounded-3xl border p-5 shadow-sm md:p-6">
                  {isLoadingLearningPreferences ? (
                    <div className="space-y-4" aria-label="Loading learning preferences">
                      <div className="h-5 w-48 animate-pulse rounded bg-muted" />
                      <div className="h-14 animate-pulse rounded-xl bg-muted" />
                      <div className="h-14 animate-pulse rounded-xl bg-muted" />
                    </div>
                  ) : isLearningPreferencesError ? (
                    <div>
                      <p className="font-semibold">Learning preferences could not be loaded.</p>
                      <p className="mt-1 text-sm text-muted-foreground">You may no longer have access to this player summary.</p>
                      <button type="button" onClick={() => void refetchLearningPreferences()} className="mt-3 min-h-10 rounded-xl border px-4 text-sm font-semibold hover:bg-muted">Try again</button>
                    </div>
                  ) : !learningPreferences?.completed ? (
                    <div className="rounded-2xl border border-dashed bg-muted/20 p-5">
                      <p className="font-semibold">No snapshot yet</p>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">This player has not completed the learning preferences check-in.</p>
                    </div>
                  ) : (
                    <>
                      <p className="mb-5 text-sm leading-relaxed text-muted-foreground">
                        A coaching context shared by the player. Use it as one helpful starting point, not as a label or a limit.
                      </p>
                      <LearningPreferenceResult result={learningPreferences} coachView />
                    </>
                  )}
                </Card>
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
