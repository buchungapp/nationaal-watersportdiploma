"use client";

import { ArrowRightIcon } from "@heroicons/react/16/solid";
import { Link } from "~/app/(dashboard)/_components/link";
import { authClient } from "~/lib/auth/client";

// Reads the session in the browser on purpose. Reading it on the server would
// make every public page render per request, because this link sits in the
// layout. The prerendered HTML holds the logged-out state.
export function AccountLink() {
  const { data: session } = authClient.useSession();

  return (
    <Link
      // `/profiel` redirects to the primary person's profile, or to `/account`.
      href={session ? "/profiel?_cacheBust=1" : "/login"}
      prefetch={session ? false : undefined}
      className="flex items-center text-sm font-semibold uppercase gap-x-1.5"
    >
      {session ? "Account" : "Login"} <ArrowRightIcon className="size-4" />
    </Link>
  );
}
