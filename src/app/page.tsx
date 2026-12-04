import { headers } from "next/headers";

import { getAccountSettings, resolveAccountId } from "@/server/account-settings";
import { getRecentLoadsForAccount } from "@/server/recent-loads";

import { LoadOfpControl, PilotIdForm, SignInForm, SignOutButton } from "./home-forms";
import { RecentLoads } from "./recent-loads";

export default async function Home() {
  const requestHeaders = await headers();
  // Better Auth's session is cookie based. With no cookie, this is the visitor
  // state and no auth or settings connection is needed.
  const accountId = requestHeaders.has("cookie") ? await resolveAccountId(requestHeaders) : null;
  const pilotId = accountId === null ? null : await getAccountSettings().readPilotId(requestHeaders);
  const recentLoads = accountId === null ? null : await getRecentLoadsForAccount(accountId);
  return (
    <main className="app-shell home-shell">
      <div className="home-content">
        <p className="home-eyebrow">
          Kneeboard
        </p>
        <h1 className="home-heading">
          INS waypoint-entry tracking for the home cockpit.
        </h1>
        {accountId === null ? (
          <>
            <p className="home-intro">
              Sign in to configure your SimBrief Pilot ID for this account.
            </p>
            <SignInForm />
          </>
        ) : (
          <>
            <p className="home-intro">
              {pilotId === null ? "Set up your Pilot ID to prepare for OFP loading." : "Your Pilot ID is saved for this account."}
            </p>
            <div className="home-actions">
              <PilotIdForm pilotId={pilotId} />
              <LoadOfpControl ready={pilotId !== null} />
            </div>
            {recentLoads !== null && <RecentLoads result={recentLoads} />}
            <SignOutButton />
          </>
        )}
        <aside
          aria-label="Simulation-only warning"
          className="home-warning border-l-4 border-accent bg-accent/10"
        >
          <p className="font-semibold text-warning-copy">
            For home flight simulation only.
          </p>
          <p className="mt-1 text-soft">
            Kneeboard is not approved for real-world navigation or flight
            operations.
          </p>
        </aside>
      </div>
    </main>
  );
}
