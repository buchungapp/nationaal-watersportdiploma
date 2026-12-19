import type { PostHogConfig } from "posthog-js";
import { BASE_URL } from "~/constants";
import { scrubAnalyticsEvent } from "./analytics-url";

/**
 * The browser's PostHog settings. Both places that initialize PostHog use
 * them, so whichever runs first gets the same settings.
 */
export function posthogClientConfig() {
  const apiHost = new URL(BASE_URL);
  apiHost.pathname = "/ingest";

  return {
    ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    api_host: apiHost.toString().replace(/\/$/, ""),
    // Pageviews are captured by the Analytics component.
    capture_pageview: false,
    // Removes the query string of some pages from every event, session
    // replay included (see analytics-url.ts).
    before_send: (event) => (event ? scrubAnalyticsEvent(event) : event),
    session_recording: {
      // Replay gzips large DOM snapshots and changes inside the event, before
      // `before_send` runs, which then cannot read the link addresses in
      // them. Without it the SDK still gzips each request it sends.
      compress_events: false,
    },
  } satisfies Partial<PostHogConfig>;
}
