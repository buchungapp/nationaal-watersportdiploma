import type { PostHogConfig } from "posthog-js";
import { BASE_URL } from "~/constants";
import { scrubAnalyticsEvent } from "./analytics-url";

/**
 * Where posthog-js keeps a person's first page address, referrer and
 * campaign parameters: `$initial_person_info`, in its cookie, and the older
 * two it still reads, in local storage. It sends them unchanged as the person
 * properties of its flags request, which is not an event and never passes
 * `before_send`, and the cookie goes along with every request to our /ingest
 * proxy.
 */
const STORED_INITIAL_PERSON_KEYS = [
  "$initial_person_info",
  "$initial_referrer_info",
  "$initial_campaign_params",
];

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
    // Applies the address rule of analytics-url.ts to every event, session
    // replay included.
    before_send: (event) => (event ? scrubAnalyticsEvent(event) : event),
    // Without these two the SDK stores the first page's full address and
    // referrer (STORED_INITIAL_PERSON_KEYS) and the session's referrer and
    // campaign parameters. Off, events carry no `$referrer`,
    // `$referring_domain` or `utm_*` of their own; the page address (with its
    // allowed utm_* parameters) and the `$session_entry_*` properties remain.
    save_referrer: false,
    save_campaign_params: false,
    // Runs before the SDK sends anything: removes what the SDK stored in this
    // browser under its default settings.
    loaded: (instance) => {
      for (const key of STORED_INITIAL_PERSON_KEYS) instance.unregister(key);
    },
    session_recording: {
      // Replay gzips large DOM snapshots and changes inside the event, before
      // `before_send` runs, which then cannot read the link addresses in
      // them. Without it the SDK still gzips each request it sends.
      compress_events: false,
    },
  } satisfies Partial<PostHogConfig>;
}
