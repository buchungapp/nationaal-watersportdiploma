import { Suspense } from "react";
import { getImpersonationBarState } from "~/lib/impersonation-bar-state";
import { ImpersonationBar } from "./impersonation-bar";

async function ImpersonationBarContent() {
  // The page itself matters more than the bar: a failure only hides the bar.
  const state = await getImpersonationBarState().catch(() => null);

  return state ? <ImpersonationBar {...state} /> : null;
}

export function ImpersonationBarWrapper() {
  return (
    <Suspense fallback={null}>
      <ImpersonationBarContent />
    </Suspense>
  );
}
