"use client";

import posthog from "posthog-js";
import { PostHogProvider, usePostHog } from "posthog-js/react";
import type { PropsWithChildren } from "react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Provider as BalancerProvider } from "react-wrap-balancer";
import { BASE_URL } from "~/constants";
import { authClient } from "~/lib/auth/client";
import { invariant } from "~/utils/invariant";

if (typeof window !== "undefined") {
  const currentUrl = new URL(BASE_URL);
  currentUrl.pathname = "/ingest";

  invariant(process.env.NEXT_PUBLIC_POSTHOG_KEY, "Missing PostHog key");

  posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY, {
    ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    api_host: `${currentUrl.toString().replace(/\/$/, "")}`,
    capture_pageview: false, // Disable automatic pageview capture, as we capture manually
  });
}

function PHProvider({ children }: { children: React.ReactNode }) {
  return <PostHogProvider client={posthog}>{children}</PostHogProvider>;
}

const AppContext = createContext<{
  isMobileMenuOpen: boolean;
  setMobileMenuOpen: (open?: boolean) => void;
  isSticky: boolean;
}>({
  isMobileMenuOpen: false,

  setMobileMenuOpen: () => {},
  isSticky: false,
});

export function useMobileMenuState() {
  const { isMobileMenuOpen, setMobileMenuOpen } = useContext(AppContext);
  return [isMobileMenuOpen, setMobileMenuOpen] as const;
}

// @TODO see if we can move these to CSS-variables
export const TRUSTBAR_HEIGHT = 36;
const STICKY_NAV_OFFSET = 16;

export function useIsSticky() {
  const { isSticky } = useContext(AppContext);
  return isSticky;
}

export function CommonProviders({ children }: { children?: React.ReactNode }) {
  return (
    <PHProvider>
      <SessionProvider>{children}</SessionProvider>
    </PHProvider>
  );
}

// Ties PostHog to the logged-in user. The distinct id is the user's uuid, the
// same id as under the previous login.
//
// Keep `authClient.useSession()` here, mounted on every page through
// CommonProviders: with `session.deferSessionRefresh` it is what renews a
// session that is due (the browser POSTs to /api/auth/get-session and receives
// the renewed cookie). Server-side reads never renew it, so without this an
// active user is logged out 30 days after logging in.
function SessionProvider({ children }: PropsWithChildren) {
  const { data: session, isPending } = authClient.useSession();
  const posthog = usePostHog();
  const identifiedUserId = useRef<string | null>(null);

  const userId = session?.user.id ?? null;
  const email = session?.user.email;

  useEffect(() => {
    if (isPending) return;

    if (userId) {
      if (identifiedUserId.current !== userId) {
        posthog.identify(userId, { email });
        identifiedUserId.current = userId;
      }
    } else if (identifiedUserId.current) {
      posthog.reset();
      identifiedUserId.current = null;
    }
  }, [isPending, userId, email, posthog]);

  return children;
}

export function MarketingProviders({
  children,
}: {
  children: React.ReactNode;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [isSticky, setIsSticky] = useState(false);

  useEffect(() => {
    const threshold = TRUSTBAR_HEIGHT - STICKY_NAV_OFFSET;
    const handleScroll = () => {
      const nextIsSticky = window.scrollY > threshold;
      setIsSticky((prev) => (prev === nextIsSticky ? prev : nextIsSticky));
    };

    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      window.removeEventListener("scroll", handleScroll);
    };
  }, []);

  return (
    <AppContext.Provider
      value={{
        isMobileMenuOpen: mobileMenuOpen,
        setMobileMenuOpen: (newState) => {
          if (newState === undefined) {
            setMobileMenuOpen((curr) => !curr);
            return;
          }

          setMobileMenuOpen(newState);
          return;
        },
        isSticky,
      }}
    >
      <BalancerProvider>{children}</BalancerProvider>
    </AppContext.Provider>
  );
}
