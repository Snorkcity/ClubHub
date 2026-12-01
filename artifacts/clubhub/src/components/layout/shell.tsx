import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useClerk, useUser } from "@clerk/react";
import { 
  Home, Users, CalendarDays, MessageSquare, Settings, 
  LogOut, ChevronDown, UserSquare2, ClipboardCheck, Activity, Bell,
  PanelLeftClose, PanelLeftOpen, BarChart3, Shirt
} from "lucide-react";
import {
  useGetMe, useGetClub, useListNotifications,
  getGetMeQueryKey, getGetClubQueryKey, getListNotificationsQueryKey
} from "@workspace/api-client-react";

import { Button } from "@/components/ui/button";
import { PostComposer } from "@/components/feed/post-composer";
import { TeamSwitcher, useTeamUnreads } from "@/components/layout/team-switcher";
import { useActiveTeam } from "@/lib/active-team";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { 
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, 
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger 
} from "@/components/ui/dropdown-menu";
import { useTeamFeatures } from "@/lib/team-features";

const DESKTOP_NAV_COLLAPSED_KEY = "nahreo-desktop-nav-collapsed";

function getInitialDesktopNavCollapsed() {
  try {
    return window.localStorage.getItem(DESKTOP_NAV_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

export default function Shell({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const [isNavCollapsed, setIsNavCollapsed] = useState(getInitialDesktopNavCollapsed);
  const { signOut } = useClerk();
  const { user: clerkUser } = useUser();

  const toggleDesktopNav = () => {
    const next = !isNavCollapsed;
    setIsNavCollapsed(next);
    try {
      window.localStorage.setItem(DESKTOP_NAV_COLLAPSED_KEY, String(next));
    } catch {
      // Keep the current session usable if browser storage is unavailable.
    }
  };

  // We use the same query keys that the generated hook uses internally 
  const { data: me, isLoading: isLoadingMe } = useGetMe({ 
    query: { queryKey: getGetMeQueryKey() } 
  });
  
  const { data: club } = useGetClub({
    query: { queryKey: getGetClubQueryKey() }
  });

  // Unread badge on the Home tab: unread in the ACTIVE team (or any team
  // when viewing "All teams").
  const { activeTeamId } = useActiveTeam();
  const { featuresFor, playerEligible } = useTeamFeatures();
  const { data: unreads } = useTeamUnreads();
  const homeUnread = (unreads ?? [])
    .filter((t) => (activeTeamId == null ? true : t.teamId === activeTeamId))
    .some((t) => t.unreadPosts + t.unreadMessages > 0);

  const { data: notificationsData } = useListNotifications(
    undefined,
    {
      query: {
        queryKey: getListNotificationsQueryKey(),
        refetchInterval: 20000,
        refetchOnWindowFocus: true,
      },
    },
  );
  const notificationsUnread = notificationsData?.unreadCount ?? 0;

  // Staff (club admins, coaches, managers) see the full menu; players get a
  // simpler app: Home, Schedule, Check-in and Messages.
  const isStaff =
    !!me?.isClubAdmin ||
    !!me?.memberships?.some((m: any) => m.role === "coach" || m.role === "manager");
  const canCoach = !!me?.memberships?.some((m: any) => m.role === "coach");
  // Check-in is a player thing — parents (guardians) and staff don't need it.
  const isPlayer = !!me?.memberships?.some((m: any) => m.role === "player");

  // Monitoring tab (staff): the active team if they actually staff it,
  // otherwise the first team they coach/manage. Club admins can open any team.
  const staffedTeamIds = new Set(
    (me?.memberships ?? [])
      .filter((m: any) => m.role === "coach" || m.role === "manager")
      .map((m: any) => m.teamId),
  );
  const staffTeamId = me?.isClubAdmin
    ? (activeTeamId ?? me?.memberships?.[0]?.teamId ?? null)
    : activeTeamId != null && staffedTeamIds.has(activeTeamId)
      ? activeTeamId
      : (staffedTeamIds.values().next().value as number | undefined) ?? null;

  const navItems = [
    { label: "Home", href: "/home", icon: Home },
    { label: "Schedule", href: "/schedule", icon: CalendarDays },
    ...(isPlayer && playerEligible ? [{ label: "Check-in", href: "/checkin", icon: ClipboardCheck }] : []),
    { label: "Messages", href: "/messages", icon: MessageSquare },
    ...(isStaff ? [{ label: "Team Members", href: "/people", icon: UserSquare2 }] : []),
    ...(canCoach ? [{ label: "Lineup", href: "/lineup", icon: Shirt }] : []),
    ...(isStaff ? [{ label: "Reports", href: "/reports", icon: BarChart3 }] : []),
    ...(isStaff && staffTeamId != null
      ? [
          ...(featuresFor(staffTeamId).monitoring && (activeTeamId === null || activeTeamId === staffTeamId)
            ? [{ label: "Monitoring", href: `/teams/${staffTeamId}/monitoring`, icon: Activity }] : []),
        ]
      : []),
  ];

  // Bottom tab bar (mobile): max 4 tabs + everything else lives in the
  // avatar menu. Players: Home/Schedule/Check-in/Messages.
  // Parents: Home/Schedule/Messages. Staff: Home/Schedule/Messages/Monitoring.
  const tabItems = navItems.filter((i) =>
      isStaff
       ? i.label !== "Check-in" && i.label !== "Team Members" && i.label !== "Player Feedback" && i.label !== "Reports" && i.label !== "Lineup"
        : i.label !== "Monitoring" && i.label !== "Team Members" && i.label !== "Player Feedback" && i.label !== "Reports" && i.label !== "Lineup",
  );

  return (
    <div className="min-h-screen bg-muted/20 flex flex-col md:flex-row overflow-x-clip">
      {/* Sidebar for Desktop */}
      <aside className={`hidden md:flex flex-col ${isNavCollapsed ? "w-20" : "w-72"} bg-background border-r shrink-0 sticky top-0 h-screen transition-[width] duration-200 ease-in-out`}>
        <div className={`h-16 flex items-center border-b shrink-0 ${isNavCollapsed ? "justify-center gap-0 px-0" : "justify-between px-6"}`}>
          <div className={isNavCollapsed ? "shrink-0" : "min-w-0 flex-1"}>
            <TeamSwitcher club={club} collapsed={isNavCollapsed} />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            onClick={toggleDesktopNav}
            aria-label={isNavCollapsed ? "Expand navigation" : "Collapse navigation"}
            aria-expanded={!isNavCollapsed}
            aria-controls="desktop-primary-navigation"
            title={isNavCollapsed ? "Expand navigation" : "Collapse navigation"}
            data-testid="button-toggle-desktop-nav"
          >
            {isNavCollapsed
              ? <PanelLeftOpen className="h-4 w-4" />
              : <PanelLeftClose className="h-4 w-4" />}
          </Button>
        </div>

        <nav
          id="desktop-primary-navigation"
          aria-label="Primary navigation"
          className={`flex-1 overflow-y-auto py-6 flex flex-col gap-1 ${isNavCollapsed ? "px-2" : "px-4"}`}
        >
          {!isNavCollapsed && (
            <div className="px-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
              Menu
            </div>
          )}
          {navItems.map((item) => {
            const isActive = location.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-label={item.label}
                aria-current={isActive ? "page" : undefined}
                title={isNavCollapsed ? item.label : undefined}
                data-testid={`link-nav-${item.label.toLowerCase().replace(/\s+/g, "-")}`}
                className={`flex items-center rounded-xl text-sm font-medium transition-colors ${
                  isNavCollapsed
                    ? "mx-auto h-12 w-12 justify-center px-0"
                    : "gap-3 px-3 py-2.5"
                } ${
                  isActive 
                    ? "bg-primary text-primary-foreground shadow-sm shadow-primary/20" 
                    : "text-foreground hover:bg-muted"
                }`}
              >
                <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                {!isNavCollapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        <div className={`border-t shrink-0 flex flex-col gap-2 ${isNavCollapsed ? "items-center p-2" : "p-4"}`}>
          <Link
            href="/notifications"
            aria-label={`Notifications${notificationsUnread > 0 ? `, ${notificationsUnread} unread` : ""}`}
            title={isNavCollapsed ? "Notifications" : undefined}
            data-testid="link-nav-notifications"
            className={`relative flex items-center rounded-xl text-sm font-medium transition-colors ${
              isNavCollapsed
                ? "mx-auto h-12 w-12 justify-center px-0"
                : "justify-between px-3 py-2"
            } ${
            location.startsWith("/notifications")
              ? "bg-primary text-primary-foreground shadow-sm shadow-primary/20"
              : "text-foreground hover:bg-muted"
            }`}
          >
            <div className={`flex items-center ${isNavCollapsed ? "" : "gap-3"}`}>
              <Bell className="h-5 w-5" aria-hidden="true" />
              {!isNavCollapsed && <span>Notifications</span>}
            </div>
            {notificationsUnread > 0 && (
              isNavCollapsed
                ? <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-destructive ring-2 ring-background" />
                : <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    location.startsWith("/notifications")
                      ? "bg-primary-foreground text-primary"
                      : "bg-primary text-primary-foreground"
                  }`}>
                    {notificationsUnread}
                  </span>
            )}
          </Link>
          <UserMenu
            me={me}
            clerkUser={clerkUser}
            onSignOut={() => signOut({ redirectUrl: "/" })}
            avatarOnly={isNavCollapsed}
            isStaff={isStaff}
            canCoach={canCoach}
            notificationsUnread={notificationsUnread}
          />
        </div>
      </aside>

      {/* Mobile Header — only on Home; other pages have their own compact headers */}
      {location === "/home" && (
      <header className="md:hidden sticky top-0 z-40 isolate shrink-0 border-b-2 border-primary/25 bg-background px-3 py-2 shadow-sm before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:bg-primary/10 dark:before:bg-primary/15">
        <div className="flex h-12 min-w-0 items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <TeamSwitcher club={club} />
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Link
              href="/notifications"
              aria-label={`Notifications${notificationsUnread > 0 ? `, ${notificationsUnread} unread` : ""}`}
              aria-current={location.startsWith("/notifications") ? "page" : undefined}
              data-testid="link-mobile-notifications"
              className="relative flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/10 hover:text-foreground"
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
              {notificationsUnread > 0 && (
                <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-destructive ring-2 ring-background" />
              )}
            </Link>
            <UserMenu
              me={me}
              clerkUser={clerkUser}
              onSignOut={() => signOut({ redirectUrl: "/" })}
              avatarOnly
              isStaff={isStaff}
              canCoach={canCoach}
              notificationsUnread={notificationsUnread}
            />
          </div>
        </div>
      </header>
      )}

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col w-full max-w-full overflow-hidden pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
        {children}
      </main>

      {/* Mobile: floating new-post button, pinned above the tab bar.
          Hidden inside a chat, where it would cover the message composer. */}
      {/* New-post button: staff only (server rejects non-staff posts anyway),
          and only on the Home feed. */}
      {(isStaff || me?.clubRole === "announcer") && location === "/home" && <PostComposer variant="fab" />}

      {/* Mobile Bottom Tab Bar (Heja-style) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-background border-t flex items-stretch pb-[env(safe-area-inset-bottom)]">
        {tabItems.map((item) => {
          const isActive = location.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex-1 flex flex-col items-center justify-center gap-0.5 py-2 min-h-14 ${
                isActive ? "text-primary" : "text-muted-foreground"
              }`}
            >
              <span className="relative">
                <item.icon className={`h-6 w-6 ${isActive ? "" : "opacity-80"}`} strokeWidth={isActive ? 2.4 : 2} />
                {item.label === "Home" && homeUnread && (
                  <span className="absolute -top-0.5 -right-1 h-2.5 w-2.5 rounded-full bg-destructive ring-2 ring-background" />
                )}
              </span>
              <span className={`text-[11px] leading-none ${isActive ? "font-bold" : "font-medium"}`}>
                {item.label}
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/** Managers and coaches share the same permissions; managers show as "Team Admin". */
function roleLabel(me: any) {
  if (me?.isClubAdmin) return "Club Admin";
  if (me?.clubRole === "announcer") return "Club Announcer";
  if (me?.memberships?.some((m: any) => m.role === "manager")) return "Team Admin";
  if (me?.memberships?.some((m: any) => m.role === "coach")) return "Coach";
  return "Member";
}

function UserMenu({ me, clerkUser, onSignOut, avatarOnly = false, isStaff = false, canCoach = false, notificationsUnread = 0 }: { me: any, clerkUser: any, onSignOut: () => void, avatarOnly?: boolean, isStaff?: boolean, canCoach?: boolean, notificationsUnread?: number }) {
  const avatarUrl = me?.person?.avatarUrl || clerkUser?.imageUrl;
  const name = me?.person?.fullName || clerkUser?.fullName || "Loading...";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {avatarOnly ? (
          <Button variant="ghost" size="icon" className="rounded-full" aria-label="Account menu" title="Account menu">
            <Avatar className="h-9 w-9 border border-border/50">
              <AvatarImage src={avatarUrl} />
              <AvatarFallback className="bg-primary/10 text-primary font-semibold text-sm">
                {name.charAt(0)}
              </AvatarFallback>
            </Avatar>
          </Button>
        ) : (
        <Button variant="ghost" className="w-full justify-start p-2 h-auto rounded-xl hover:bg-muted">
          <div className="flex items-center gap-3 w-full">
            <Avatar className="h-9 w-9 shrink-0 border border-border/50">
              <AvatarImage src={avatarUrl} />
              <AvatarFallback className="bg-primary/10 text-primary font-semibold text-sm">
                {name.charAt(0)}
              </AvatarFallback>
            </Avatar>
            <div className="flex flex-col items-start flex-1 min-w-0">
              <span className="font-semibold text-sm truncate w-full text-left">{name}</span>
              <span className="text-xs text-muted-foreground truncate w-full text-left">
                {roleLabel(me)}
              </span>
            </div>
            <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
          </div>
        </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 rounded-2xl p-2 shadow-xl border-border/50">
        <DropdownMenuLabel className="font-normal p-2">
          <div className="flex flex-col space-y-1">
            <p className="text-sm font-medium leading-none">{name}</p>
            <p className="text-xs leading-none text-muted-foreground">
              {clerkUser?.primaryEmailAddress?.emailAddress}
            </p>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />

        <DropdownMenuItem asChild className="min-h-11 rounded-xl py-2.5 cursor-pointer text-base" data-testid="link-account-join-team">
          <Link href="/join-team" className="flex items-center w-full">
            <Users className="mr-2 h-4 w-4 text-muted-foreground" />
            <span>Join a team with a code</span>
          </Link>
        </DropdownMenuItem>

        {me?.guardianOf?.length > 0 && (
          <>
            <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Family Accounts
            </div>
            {me.guardianOf.map((ward: any) => (
              <DropdownMenuItem key={ward.id} className="min-h-11 rounded-xl py-2.5 cursor-pointer text-base">
                <Avatar className="h-6 w-6 mr-2 shrink-0">
                  <AvatarImage src={ward.avatarUrl} />
                  <AvatarFallback className="text-[10px]">{ward.firstName?.charAt(0)}</AvatarFallback>
                </Avatar>
                <div className="flex flex-col flex-1">
                   <span className="text-base">{ward.fullName}</span>
                </div>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}

        <DropdownMenuItem asChild className="min-h-11 rounded-xl py-2.5 cursor-pointer text-base md:hidden">
          <Link href="/notifications" className="flex items-center w-full justify-between">
            <div className="flex items-center">
              <Bell className="mr-2 h-4 w-4 text-muted-foreground" />
              <span>Notification Inbox</span>
            </div>
            {notificationsUnread > 0 && (
              <span className="bg-destructive text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                {notificationsUnread}
              </span>
            )}
          </Link>
        </DropdownMenuItem>

        {isStaff && (
          <DropdownMenuItem asChild className="min-h-11 rounded-xl py-2.5 cursor-pointer text-base md:hidden">
            <Link href="/people" className="flex items-center w-full" data-testid="link-account-team-members">
              <UserSquare2 className="mr-2 h-4 w-4 text-muted-foreground" />
              <span>Team Members</span>
            </Link>
          </DropdownMenuItem>
        )}

        {canCoach && (
          <DropdownMenuItem asChild className="min-h-11 rounded-xl py-2.5 cursor-pointer text-base md:hidden">
            <Link href="/lineup" className="flex items-center w-full" data-testid="link-account-lineup">
              <Shirt className="mr-2 h-4 w-4 text-muted-foreground" />
              <span>Lineup</span>
            </Link>
          </DropdownMenuItem>
        )}

        {isStaff && (
          <DropdownMenuItem asChild className="min-h-11 rounded-xl py-2.5 cursor-pointer text-base md:hidden">
            <Link href="/reports" className="flex items-center w-full">
              <BarChart3 className="mr-2 h-4 w-4 text-muted-foreground" />
              <span>Reports</span>
            </Link>
          </DropdownMenuItem>
        )}

        <DropdownMenuItem asChild className="min-h-11 rounded-xl py-2.5 cursor-pointer text-base">
          <Link href="/settings" className="flex items-center w-full">
            <Settings className="mr-2 h-4 w-4 text-muted-foreground" />
            <span>Profile & Settings</span>
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onSignOut} className="min-h-11 rounded-xl py-2.5 cursor-pointer text-base text-destructive focus:text-destructive focus:bg-destructive/10">
          <LogOut className="mr-2 h-4 w-4" />
          <span>Log out</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
