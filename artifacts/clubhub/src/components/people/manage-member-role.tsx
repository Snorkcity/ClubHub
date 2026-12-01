import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCorrectMemberRole, useListPeople, getListPeopleQueryKey, useListTeams, getListTeamsQueryKey,
  type TeamMembership,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

type Props = {
  personId: number;
  name: string;
  memberships: TeamMembership[];
  activeTeamId: number | null;
  me: { isClubAdmin: boolean; memberships: TeamMembership[] };
};
type Role = "player" | "coach" | "manager" | "guardian";
const labels: Record<Role, string> = { player: "Player", coach: "Coach", manager: "Manager", guardian: "Parent / guardian" };

export function ManageMemberRole({ personId, name, memberships, activeTeamId, me }: Props) {
  const [open, setOpen] = useState(false);
  const [teamId, setTeamId] = useState<number | null>(activeTeamId);
  const [membershipId, setMembershipId] = useState("");
  const [role, setRole] = useState<Role>("player");
  const [playerId, setPlayerId] = useState("");
  const [relationship, setRelationship] = useState<"parent" | "guardian">("parent");
  const [confirming, setConfirming] = useState(false);
  const { data: clubTeams } = useListTeams({ query: { enabled: open && me.isClubAdmin, queryKey: getListTeamsQueryKey() } });
  const teams = me.isClubAdmin ? (clubTeams ?? []).map(t => ({ teamId: t.id, teamName: t.name }))
    : me.memberships.filter(m => m.role === "coach");
  const { data: people, isFetching } = useListPeople({ teamId: teamId ?? undefined }, { query: {
    enabled: open && teamId !== null, queryKey: getListPeopleQueryKey({ teamId: teamId ?? undefined }),
  } });
  const mutation = useCorrectMemberRole();
  const qc = useQueryClient();
  const { toast } = useToast();
  const teamMemberships = memberships.filter(m => m.teamId === teamId);
  const current = teamMemberships.find(m => m.id === Number(membershipId));
  const team = teams.find(t => t.teamId === teamId);
  const players = (people ?? []).filter(p => p.id !== personId && p.teamRoles.includes("player"));
  const targetVisible = people?.some(p => p.id === personId);
  const canManage = me.isClubAdmin || me.memberships.some(m => m.role === "coach");

  useEffect(() => {
    if (!open) return;
    const eligible = teams.find(t => t.teamId === activeTeamId) ??
      (teams.length === 1 ? teams[0] : undefined);
    setTeamId(eligible?.teamId ?? null);
    setPlayerId(""); setConfirming(false); setRelationship("parent");
  // Team loading must not overwrite a coach's explicit choice.
  }, [open, activeTeamId, clubTeams]);

  useEffect(() => {
    const initial = memberships.filter(m => m.teamId === teamId)[0];
    setMembershipId(initial ? String(initial.id) : "");
    setRole((initial?.role as Role) ?? "player");
    setPlayerId(""); setConfirming(false);
  }, [teamId, memberships, open]);

  if (!canManage) return null;

  async function save() {
    if (!teamId) return;
    try {
      await mutation.mutateAsync({ teamId, personId, data: {
        role, ...(membershipId ? { membershipId: Number(membershipId) } : {}),
        ...(role === "guardian" ? { playerId: Number(playerId), relationship } : {}),
      } });
      await qc.invalidateQueries();
      toast({ title: "Role updated", description: `${name} is now ${labels[role].toLowerCase()} for ${team?.teamName}.` });
      setOpen(false);
    } catch (error) {
      const message = (error as { data?: { error?: string } }).data?.error;
      toast({ title: "Could not update role", description: message ?? "Refresh the profile and try again.", variant: "destructive" });
      setConfirming(false);
    }
  }

  const selectClass = "w-full min-h-11 rounded-xl border bg-background px-3 text-sm";
  return <Dialog open={open} onOpenChange={value => { if (!mutation.isPending) setOpen(value); }}>
    <DialogTrigger asChild><Button size="sm" variant="outline" data-testid="button-manage-role">Manage role</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Manage role</DialogTitle>
        <DialogDescription>Correct {name}'s access to this team. Team-role changes affect only this team. Club-admin access, accounts and saved history are unchanged.</DialogDescription>
      </DialogHeader>
      {confirming ? <div className="space-y-4">
        <p className="text-sm">Change <strong>{name}</strong> from <strong>{current ? labels[current.role as Role] : "Parent / guardian"}</strong> to <strong>{labels[role]}</strong> for <strong>{team?.teamName}</strong>?</p>
        {role === "guardian" && <p className="text-sm text-muted-foreground">Link to <strong>{players.find(p => p.id === Number(playerId))?.fullName}</strong> as {relationship}. A new link allows managing the player's responses. Family links belong to the people, not just this team. The selected mistaken team role will be removed. Existing family links and permissions are kept.</p>}
        {role !== "guardian" && <p className="text-sm text-muted-foreground">Any existing parent/guardian links will stay in place. Coach and Manager roles grant team-staff access; only coaches can manage roles and private lineups.</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={mutation.isPending} onClick={() => setConfirming(false)}>Back</Button>
          <Button onClick={() => void save()} disabled={mutation.isPending} data-testid="button-confirm-role">{mutation.isPending ? "Saving..." : "Confirm change"}</Button>
        </div>
      </div> : <div className="space-y-4">
        <label className="grid gap-2 text-sm font-semibold">Team
          <select aria-label="Team for role correction" className={selectClass} value={teamId ?? ""} onChange={e => setTeamId(Number(e.target.value) || null)}>
            <option value="">Choose a team</option>
            {teams.map(t => <option key={t.teamId} value={t.teamId}>{t.teamName}</option>)}
          </select>
        </label>
        {teamId && !isFetching && !targetVisible && <p className="text-sm text-destructive">This person is not connected to this team. Choose their team instead.</p>}
        {teamMemberships.length > 1 && <label className="grid gap-2 text-sm font-semibold">Existing role to correct
          <select aria-label="Existing role to correct" className={selectClass} value={membershipId} onChange={e => { setMembershipId(e.target.value); setRole(teamMemberships.find(m => m.id === Number(e.target.value))?.role as Role); }}>
            {teamMemberships.map(m => <option key={m.id} value={m.id}>{labels[m.role as Role]}</option>)}
          </select>
        </label>}
        <label className="grid gap-2 text-sm font-semibold">Correct role
          <select aria-label="Correct role" className={selectClass} value={role} onChange={e => setRole(e.target.value as Role)}>
            {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {role === "guardian" && <>
          <label className="grid gap-2 text-sm font-semibold">Linked player
            <select aria-label="Linked player" className={selectClass} value={playerId} onChange={e => setPlayerId(e.target.value)}>
              <option value="">Choose their player</option>
              {players.map(p => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold">Relationship
            <select aria-label="Relationship" className={selectClass} value={relationship} onChange={e => setRelationship(e.target.value as "parent" | "guardian")}>
              <option value="parent">Parent</option><option value="guardian">Guardian</option>
            </select>
          </label>
          <p className="text-sm text-muted-foreground">Parent/guardian is a family link, not a team role. To keep a genuine Coach or Player role and just add family access, use Link player in the Family section instead.</p>
        </>}
        <div className="flex justify-end"><Button data-testid="button-review-role" disabled={!team || !targetVisible || isFetching || mutation.isPending || (role === "guardian" && !playerId) || current?.role === role} onClick={() => setConfirming(true)}>Review change</Button></div>
      </div>}
    </DialogContent>
  </Dialog>;
}
