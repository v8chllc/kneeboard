import type { RecentLoadsResult } from "@/server/recent-load-contract";

import { formatUtcAviation } from "./tracker-view-model";
import { RecentLoadsRetry } from "./recent-loads-retry";

/** The list contains metadata only; tracker state is read on its own route. */
export function RecentLoads({ result }: { result: RecentLoadsResult }) {
  return <section className="recent-loads" aria-label="Recent OFP loads">
    <h2 className="text-xl font-semibold">Recent OFP loads</h2>
    {result.status === "unavailable" ? (
      <div className="mt-4 space-y-3">
        <p role="alert" className="text-sm text-danger">Recent loads could not be shown. Try again.</p>
        <RecentLoadsRetry />
      </div>
    ) : result.loads.length === 0 ? (
      <p className="mt-4 text-sm text-copy">No OFPs loaded yet</p>
    ) : (
      <ol className="mt-4 space-y-3">
        {result.loads.map((load) => <li key={load.trackerId}>
          <a href={`/trackers/${encodeURIComponent(load.trackerId)}`}
            className="recent-load-entry border border-line-strong hover:border-accent">
            <span className="recent-load-summary font-semibold"><span className="recent-load-flight">{load.flightNumber}</span><span className="recent-load-route"> · {load.originIcaoCode} → {load.destinationIcaoCode}</span></span>
            <span className="recent-load-times text-copy">
              <span>Loaded {formatUtcAviation(load.loadedAtUtc)}</span>{" · "}
              <span>OFP generated {formatUtcAviation(load.generatedAtUtc)}</span>
            </span>
          </a>
        </li>)}
      </ol>
    )}
  </section>;
}
