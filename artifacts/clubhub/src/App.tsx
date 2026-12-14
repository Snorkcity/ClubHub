import { lazy, useEffect, useRef } from "react";
import { PageLoader } from "@/components/ui/page-loader";
import { ClerkProvider, SignIn, SignUp, SignOutButton, Show, useClerk, useAuth } from '@clerk/react';
import { setAuthTokenGetter, setBaseUrl, setClubIdGetter } from '@workspace/api-client-react';
import { bindClubAccount, selectedClubId, switchClub } from "@/lib/active-club";
import { bindPersistedQueryCache, clearPersistedQueryCache } from "@/lib/query-cache";
import { captureSetupInvitation, getSetupInvitation } from "@/lib/setup-invitation";
import { captureTeamInvitation, getTeamInvitationRedirect } from "@/lib/team-invitation";
import { PendingInvitations } from "@/components/people/pending-invitations";
import { useGetPendingTeamInvitations, getGetPendingTeamInvitationsQueryKey } from "@workspace/api-client-react";
import { ActiveTeamProvider } from '@/lib/active-team';
import { ThemeProvider } from '@/lib/theme';
import { resolveClerkPublishableKey } from "@/lib/clerk-key";
import { shadcn } from '@clerk/themes';
import { Switch, Route, useLocation, Router as WouterRouter, Redirect } from 'wouter';
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";

const Landing = lazy(() => import("@/pages/landing"));
import Privacy from "@/pages/privacy";
import Terms from "@/pages/terms";
import Home from "@/pages/home";
const TeamsList = lazy(() => import("@/pages/teams/index"));
const TeamDetail = lazy(() => import("@/pages/teams/detail"));
const TeamMonitoring = lazy(() => import("@/pages/teams/monitoring"));
const Checkin = lazy(() => import("@/pages/checkin"));
const EventDetail = lazy(() => import("@/pages/events/detail"));
const EventTimekeeping = lazy(() => import("@/pages/events/timekeeping"));
const TeamMinutes = lazy(() => import("@/pages/teams/minutes"));
import { FeaturePage } from "@/components/teams/feature-page";
const Schedule = lazy(() => import("@/pages/schedule"));
const Messages = lazy(() => import("@/pages/messages/index"));
const ChatPage = lazy(() => import("@/pages/messages/chat"));
const PeopleList = lazy(() => import("@/pages/people/index"));
const PersonDetail = lazy(() => import("@/pages/people/detail"));
const Settings = lazy(() => import("@/pages/settings"));
const PhotoStoragePage = lazy(() => import("@/pages/admin/photo-storage"));
const Notifications = lazy(() => import("@/pages/notifications"));
const JoinTeam = lazy(() => import("@/pages/join"));
const JoinTeamByCode = lazy(() => import("@/pages/join-team"));
const TeamDevelopment = lazy(() => import("@/pages/teams/development"));
const DevelopmentCycle = lazy(() => import("@/pages/development/cycle"));
const DevelopmentReport = lazy(() => import("@/pages/development/report"));
const Reports = lazy(() => import("@/pages/reports"));
const AttendanceReport = lazy(() => import("@/pages/reports/attendance"));
const Lineup = lazy(() => import("@/pages/lineup"));
const SharedLineup = lazy(() => import("@/pages/lineup/shared"));
import Shell from "@/components/layout/shell";
const GetStarted = lazy(() => import("@/pages/get-started"));
import {
  useGetOnboardingStatus, getGetOnboardingStatusQueryKey,
  useGetPlatformAccess, getGetPlatformAccessQueryKey,
} from "@workspace/api-client-react";
import { Loader2 } from "lucide-react";

const clerkPubKey = resolveClerkPublishableKey(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

// When the API runs on a different origin (e.g. Railway), point the client at
// it via VITE_API_URL. Left unset on Replit, where /api is same-origin.
setBaseUrl(import.meta.env.VITE_API_URL ?? null);
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env file');
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: "#173F8A",
    colorForeground: "#101828",
    colorMutedForeground: "hsl(215, 16%, 47%)",
    colorDanger: "hsl(0, 84%, 60%)",
    colorBackground: "hsl(0, 0%, 100%)",
    colorInput: "hsl(214, 32%, 91%)",
    colorInputForeground: "hsl(222, 47%, 11%)",
    colorNeutral: "hsl(214, 32%, 91%)",
    fontFamily: "'Inter', sans-serif",
    borderRadius: "0.75rem",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "bg-white dark:bg-zinc-950 rounded-2xl w-[440px] max-w-full overflow-hidden shadow-xl border border-gray-100 dark:border-zinc-800",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "text-2xl font-display font-bold text-gray-900 dark:text-gray-50 tracking-tight",
    headerSubtitle: "text-gray-500 dark:text-gray-400",
    socialButtonsBlockButtonText: "text-gray-600 dark:text-gray-300 font-medium",
    formFieldLabel: "text-gray-700 dark:text-gray-300 font-medium",
    footerActionLink: "text-primary font-bold hover:text-primary/90",
    footerActionText: "text-gray-500",
    dividerText: "text-gray-400 font-medium",
    identityPreviewEditButton: "text-primary hover:text-primary/90",
    formFieldSuccessText: "text-primary",
    alertText: "text-red-600",
    logoBox: "mb-6 flex justify-center",
    logoImage: "h-12 w-auto",
    socialButtonsBlockButton: "!min-h-12 !py-3 border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 rounded-xl transition-colors",
    formButtonPrimary: "!min-h-12 !py-3 bg-primary hover:bg-primary/90 text-white font-semibold rounded-xl shadow-sm transition-all active:scale-[0.98]",
    formFieldInput: "rounded-xl !bg-gray-100 dark:!bg-zinc-800/80 !border !border-gray-300 dark:!border-zinc-700 focus:!border-primary focus:!ring-primary/20",
    footerAction: "mt-6 text-center text-sm",
    dividerLine: "bg-gray-200 dark:bg-zinc-800",
    alert: "bg-red-50 dark:bg-red-950/30 border border-red-100 dark:border-red-900 rounded-xl p-3",
    otpCodeFieldInput: "!bg-gray-100 dark:!bg-zinc-800/80 !border !border-gray-300 dark:!border-zinc-700 !text-gray-900 dark:!text-gray-100 rounded-xl focus:!border-green-600 focus:!ring-green-600/20",
    formFieldRow: "mb-4",
    main: "flex flex-col gap-4",
  },
};

function SignInPage() {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-5 bg-gray-50 dark:bg-zinc-950 px-4 py-8 pattern-grid-lg text-gray-200 dark:text-zinc-900/20">
      <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} forceRedirectUrl={getTeamInvitationRedirect() ?? (getSetupInvitation() ? `${basePath}/get-started?newClub=1` : undefined)} />
      <p className="max-w-sm text-center text-sm leading-relaxed text-muted-foreground">
        Club setup is invitation-only. Signing in or creating an account does not create a club or team. To join a team, <a href={`${basePath}/join-team`} className="font-semibold text-primary underline">use a team code</a>.
      </p>
    </div>
  );
}

function SignUpPage() {
  return (
    <div className="flex min-h-[100dvh] flex-col gap-5 items-center justify-center bg-gray-50 dark:bg-zinc-950 px-4 py-8 pattern-grid-lg text-gray-200 dark:text-zinc-900/20">
      {getTeamInvitationRedirect() && (
        <p className="max-w-md text-center text-sm text-muted-foreground">
          Already used Nahreo with another team or club? Use your existing account.{" "}
          <a className="font-semibold text-primary underline" href={`${basePath}/sign-in`}>Sign in instead</a>
        </p>
      )}
      <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} forceRedirectUrl={getTeamInvitationRedirect() ?? (getSetupInvitation() ? `${basePath}/get-started?newClub=1` : undefined)} />
    </div>
  );
}

// Always send the ACTIVE Clerk user's fresh token on API requests instead of
// relying on the session cookie, which can go stale when switching accounts
// (previously caused the API to answer as the old user after a switch).
let latestGetToken: (() => Promise<string | null>) | null = null;
setAuthTokenGetter(() => (latestGetToken ? latestGetToken() : null));
setClubIdGetter(selectedClubId);

function ApiAuthBinder() {
  const { getToken, userId, isLoaded } = useAuth();
  latestGetToken = getToken;
  bindClubAccount(userId ?? null);
  if (isLoaded) {
    bindPersistedQueryCache(queryClient, userId ?? null, selectedClubId());
  }
  useEffect(() => {
    return () => {
      latestGetToken = null;
    };
  }, []);
  return null;
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const queryClient = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (
        prevUserIdRef.current !== undefined &&
        prevUserIdRef.current !== userId
      ) {
        clearPersistedQueryCache();
        queryClient.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, queryClient]);

  return null;
}

function HomeRedirect() {
  return (
    <>
      <Show when="signed-in">
        <Redirect to="/home" />
      </Show>
      <Show when="signed-out">
        <Landing />
      </Show>
    </>
  );
}

function ProtectedRouteInner({ component: Component }: { component: any }) {
  const [route] = useLocation();
  // Fire onboarding and platform access checks in parallel so returning users
  // don't wait through sequential startup round-trips.
  const { data: status, isLoading, isError, refetch } = useGetOnboardingStatus(undefined, {
    query: { queryKey: getGetOnboardingStatusQueryKey(), staleTime: 60_000 },
  });
  const access = useGetPlatformAccess({
    query: { queryKey: getGetPlatformAccessQueryKey(), staleTime: 30_000, refetchOnWindowFocus: true },
  });
  const pending = useGetPendingTeamInvitations({
    query: {
      queryKey: getGetPendingTeamInvitationsQueryKey(),
      enabled: status?.needsOnboarding === false,
      staleTime: 15_000,
      refetchInterval: 30_000,
      refetchOnWindowFocus: true,
    },
  });
  const clubs = access.data?.clubs;
  const hasEstablishedClub = Boolean(clubs && clubs.length > 0);
  const selected = selectedClubId();
  const replacement = clubs?.length && selected && !clubs.some((club) => String(club.id) === selected)
    ? clubs[0] : undefined;
  useEffect(() => {
    if (replacement) switchClub(replacement.id);
  }, [replacement?.id]);

  if (isLoading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-gray-50 dark:bg-zinc-950">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-gray-50 px-6 text-center dark:bg-zinc-950">
        <p className="font-semibold">We couldn&apos;t check your account.</p>
        <button
          type="button"
          className="rounded-xl bg-primary px-5 py-3 font-semibold text-white"
          onClick={() => refetch()}
        >
          Try again
        </button>
      </div>
    );
  }

  if (status?.needsOnboarding) {
    return <Redirect to="/get-started" />;
  }

  if (access.isLoading || replacement) {
    return <div className="flex min-h-[100dvh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }
  if (access.isError) {
    return <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 p-6">
      <p>We couldn&apos;t check your club access.</p>
      <button className="min-h-12 rounded-xl border px-5" onClick={() => void access.refetch()}>Try again</button>
    </div>;
  }

  // Only block on pending invitations when the user does not already belong to
  // a club. Established members go straight to the app while invitations load
  // quietly in the background and appear as an in-app banner if present.
  if (!hasEstablishedClub) {
    if (pending.isLoading) {
      return <div className="flex min-h-[100dvh] items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
    }
    if (pending.isError) {
      return <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 p-6">
        <p role="alert">{(pending.error as any)?.data?.error ?? "We couldn't check your team invitations."}</p>
        <button className="min-h-12 rounded-xl border px-5" onClick={() => void pending.refetch()}>Try again</button>
        <SignOutButton><button className="min-h-11 text-primary">Sign out to use another account</button></SignOutButton>
      </div>;
    }
    if (pending.data?.invitations.length && !pending.data.hasEstablishedAccess) {
      return <PendingInvitations data={pending.data} standalone />;
    }
    return <div className="flex min-h-[100dvh] items-center justify-center bg-background p-6">
      <div className="w-full max-w-md space-y-5 rounded-3xl border bg-card p-6 text-center shadow-sm">
        <h1 className="text-2xl font-bold">You&apos;re not in a team right now</h1>
        <p className="leading-relaxed text-muted-foreground">Your Nahreo account and past records are safe. To join or rejoin a team, ask its coach or admin for a new invitation and use your existing account.</p>
        {access.data?.isPlatformOwner && <a className="block rounded-xl border p-3 font-semibold" href={`${basePath}/get-started?newClub=1`}>Create a club</a>}
        <SignOutButton><button className="min-h-12 rounded-xl border px-5 font-semibold">Sign out</button></SignOutButton>
      </div>
    </div>;
  }

  return (
    <Shell>
      {pending.data && <PendingInvitations data={pending.data} />}
      <PageLoader key={route}><Component /></PageLoader>
    </Shell>
  );
}

function ProtectedRoute({ component: Component, ...rest }: any) {
  return (
    <Route {...rest}>
      {() => (
        <>
          <Show when="signed-in">
            <ProtectedRouteInner component={Component} />
          </Show>
          <Show when="signed-out">
            <Redirect to="/sign-in" />
          </Show>
        </>
      )}
    </Route>
  );
}

function GetStartedRoute() {
  const invitation = getSetupInvitation();
  const { data: status, isLoading, isError, refetch } =
    useGetOnboardingStatus(invitation ? { invitation } : undefined);

  if (isLoading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-gray-50 dark:bg-zinc-950">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-gray-50 px-6 text-center dark:bg-zinc-950">
        <p className="font-semibold">We couldn&apos;t start setup.</p>
        <button
          type="button"
          className="rounded-xl bg-primary px-5 py-3 font-semibold text-white"
          onClick={() => refetch()}
        >
          Try again
        </button>
      </div>
    );
  }

  const explicitlyCreating = new URLSearchParams(window.location.search).get("newClub") === "1" || !!getSetupInvitation();
  if (status && !status.needsOnboarding && !explicitlyCreating) {
    return <Redirect to="/home" />;
  }

  if (!status?.canCreateClub) {
    return <div className="flex min-h-[100dvh] items-center justify-center bg-background p-6">
      <div className="w-full max-w-md space-y-5 rounded-2xl border bg-card p-6 shadow-sm">
        <h1 className="text-2xl font-bold">Club setup is invitation-only</h1>
        <p className="leading-relaxed text-muted-foreground">{status?.accessMessage || "Ask the Nahreo owner for a club setup invitation."}</p>
        <p className="text-sm text-muted-foreground">Already invited to a team? Open your individual invitation link or join with a reusable team code. Your existing team access has not changed.</p>
        <button className="min-h-12 rounded-xl border px-5 font-semibold" onClick={() => void refetch()}>Check again</button>
        {!status?.needsOnboarding && <a className="ml-4 inline-flex min-h-12 items-center font-semibold text-primary" href={`${import.meta.env.BASE_URL}home`}>Back to my club</a>}
        <SignOutButton><button className="block min-h-12 font-semibold text-primary">Sign out to use another account</button></SignOutButton>
      </div>
    </div>;
  }
  return <GetStarted />;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  captureTeamInvitation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        signIn: {
          start: {
            title: "Welcome back",
            subtitle: "Sign in to access your club account",
          },
        },
        signUp: {
          start: {
            title: "Join Nahreo",
            subtitle: "Create your account, then use your team code or invitation to join",
          },
        },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ApiAuthBinder />
        <ClerkQueryClientCacheInvalidator />
        <ActiveTeamProvider>
        <PageLoader><Switch>
          <Route path="/" component={HomeRedirect} />
          <Route path="/sign-in/*?" component={SignInPage} />
          <Route path="/sign-up/*?" component={SignUpPage} />
          <Route path="/join" component={JoinTeam} />
          <Route path="/join-team" component={JoinTeamByCode} />

          <Route path="/get-started">
            {() => {
              captureSetupInvitation();
              return (
              <>
                <Show when="signed-in">
                  <GetStartedRoute />
                </Show>
                <Show when="signed-out">
                  <Redirect to="/sign-in" />
                </Show>
              </>
            ); }}
          </Route>

          <ProtectedRoute path="/home" component={Home} />
          <ProtectedRoute path="/teams" component={TeamsList} />
          <ProtectedRoute path="/teams/:teamId" component={TeamDetail} />
          <ProtectedRoute path="/teams/:teamId/monitoring" component={() => <FeaturePage feature="monitoring"><TeamMonitoring /></FeaturePage>} />
          <ProtectedRoute path="/teams/:teamId/development" component={TeamDevelopment} />
          <ProtectedRoute path="/teams/:teamId/minutes" component={() => <FeaturePage feature="timekeeping"><TeamMinutes /></FeaturePage>} />
          <ProtectedRoute path="/development/cycles/:cycleId" component={DevelopmentCycle} />
          <ProtectedRoute path="/development/reports/:reportId" component={DevelopmentReport} />
          <ProtectedRoute path="/checkin" component={Checkin} />
          <ProtectedRoute path="/events/:eventId" component={EventDetail} />
          <ProtectedRoute path="/events/:eventId/timekeeping" component={() => <FeaturePage feature="timekeeping"><EventTimekeeping /></FeaturePage>} />
          <ProtectedRoute path="/schedule" component={Schedule} />
          <ProtectedRoute path="/reports" component={Reports} />
          <ProtectedRoute path="/reports/attendance" component={AttendanceReport} />
          <ProtectedRoute path="/lineup/shared/:snapshotId" component={SharedLineup} />
          <ProtectedRoute path="/lineup" component={Lineup} />
          <ProtectedRoute path="/messages" component={Messages} />
          <ProtectedRoute path="/messages/:chatId" component={ChatPage} />
          <ProtectedRoute path="/people" component={PeopleList} />
          <ProtectedRoute path="/people/:personId" component={PersonDetail} />
          <ProtectedRoute path="/settings" component={Settings} />
          <ProtectedRoute path="/admin/photo-storage" component={PhotoStoragePage} />
          <ProtectedRoute path="/notifications" component={Notifications} />
          
          <Route component={NotFound} />
        </Switch></PageLoader>
        </ActiveTeamProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <ThemeProvider>
    <TooltipProvider>
      <WouterRouter base={basePath}>
        <Switch>
          {/* Legal information must remain accessible without loading or signing in to Clerk. */}
          <Route path="/privacy" component={Privacy} />
          <Route path="/terms" component={Terms} />
          <Route><ClerkProviderWithRoutes /></Route>
        </Switch>
      </WouterRouter>
      <Toaster />
    </TooltipProvider>
    </ThemeProvider>
  );
}

export default App;
