"use client";

import dynamic from "next/dynamic";
import useSWR from "swr";
import { authClient } from "~/lib/auth/client";
import type { ImpersonationBarState } from "~/lib/impersonation-bar-state";

// Only system admins ever see the bar, so its code is loaded on demand.
const ImpersonationBar = dynamic(() =>
  import("~/app/(dashboard)/_components/impersonation-bar").then(
    (module) => module.ImpersonationBar,
  ),
);

async function fetchState(url: string): Promise<ImpersonationBarState | null> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Impersonation state: ${response.status}`);
  return response.json();
}

/**
 * The impersonation bar on the public pages. Asks the server for its state
 * from the browser, and only when there is a session, so that the pages
 * themselves can be prerendered.
 */
export function PublicImpersonationBar() {
  const { data: session } = authClient.useSession();
  const { data: state, mutate } = useSWR(
    session ? ["/api/impersonation", session.user.id] : null,
    ([url]) => fetchState(url),
    { revalidateOnFocus: false },
  );

  if (!session || !state) return null;

  return <ImpersonationBar {...state} onChange={() => mutate()} />;
}
