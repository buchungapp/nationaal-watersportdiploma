"use client";

import { load, trackPageview } from "fathom-client";
import { usePathname, useSearchParams } from "next/navigation";
import { usePostHog } from "posthog-js/react";
import { Suspense, useEffect } from "react";
import { withoutSensitiveQuery } from "~/lib/analytics-url";

function TrackPageView() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const posthog = usePostHog();

  useEffect(() => {
    if (
      process.env.NEXT_PUBLIC_VERCEL_ENV === "production" &&
      !!process.env.NEXT_PUBLIC_FATHOM_ID
    ) {
      load(process.env.NEXT_PUBLIC_FATHOM_ID, {
        auto: false,
      });
    }
  }, []);

  // Record a pageview when route changes. Query strings stay out of
  // analytics except where analytics-url.ts allows them.
  useEffect(() => {
    if (pathname) {
      const query = searchParams.toString();
      const path = withoutSensitiveQuery(
        query ? `${pathname}?${query}` : pathname,
      );

      if (posthog) {
        posthog.capture("$pageview", {
          $current_url: window.origin + path,
        });
      }

      trackPageview({
        url: path,
        referrer: withoutSensitiveQuery(document.referrer),
      });
    }
  }, [pathname, searchParams, posthog]);

  return null;
}

export default function Analytics() {
  return (
    <Suspense>
      <TrackPageView />
    </Suspense>
  );
}
