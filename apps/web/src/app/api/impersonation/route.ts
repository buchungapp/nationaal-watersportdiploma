import { NextResponse } from "next/server";
import { getImpersonationBarState } from "~/lib/impersonation-bar-state";

// Lets the prerendered public pages show the impersonation bar, which they
// cannot render on the server. Answers `null` without a session and to anyone
// who is no system admin. A failure answers 500, so that the browser asks
// again; so does an impersonation cookie of someone who may not impersonate.
export async function GET() {
  return NextResponse.json(await getImpersonationBarState(), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
