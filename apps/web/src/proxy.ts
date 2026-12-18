import { Auth } from "@nawadi/core";
import { type NextRequest, NextResponse, type ProxyConfig } from "next/server";
import { canViewFinancialReport, isSystemAdmin } from "~/lib/authorization";

// An extra gate in front of the staff sections. Every page and server action
// there checks the role itself (lib/staff-access.ts); this refuses early and
// keeps non-staff away from the pages' loading states.
//
// The proxy runs on the Node.js runtime (always, since Next.js 16), so it
// reads the session from the database like the pages do: one session lookup
// per request, and only on these two prefixes.
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isAllowed = pathname.startsWith("/penningmeester")
    ? canViewFinancialReport
    : isSystemAdmin;

  const session = await Auth.getBetterAuth().api.getSession({
    headers: request.headers,
  });

  if (!session) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?${new URLSearchParams({ next: `${pathname}${request.nextUrl.search}` })}`;
    return NextResponse.redirect(url);
  }

  if (!isAllowed(session.user.email)) {
    const url = request.nextUrl.clone();
    // Set pathname and query separately: assigning "/profiel?_cacheBust=1" to
    // .pathname URL-encodes the "?" into the path.
    url.pathname = "/profiel";
    url.search = "?_cacheBust=1";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/secretariaat/:path*", "/penningmeester/:path*"],
} satisfies ProxyConfig;
