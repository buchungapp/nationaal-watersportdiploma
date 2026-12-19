"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { denyConnectAction } from "~/app/_actions/connect/connect-actions";
import Spinner from "~/app/_components/spinner";
import { Button } from "~/app/(dashboard)/_components/button";
import { authClient } from "~/lib/auth/client";

const FALLBACK_ERROR = "Dat is niet gelukt. Probeer het opnieuw.";

/**
 * For someone who is admin of no location: back to the app with
 * `access_denied`, or log in with another account and return here.
 */
export function NoAdminActions({
  className,
  appName,
  oauthQuery,
}: {
  className?: string;
  appName: string;
  oauthQuery: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const deny = useAction(denyConnectAction, {
    onError: ({ error }) => setError(error.serverError ?? FALLBACK_ERROR),
  });
  const busy = deny.isPending || deny.hasNavigated || switching;

  async function switchAccount() {
    setError(null);
    setSwitching(true);
    // A network failure rejects instead of returning an error.
    const { error } = await authClient
      .signOut()
      .catch((cause: unknown) => ({ error: cause }));
    if (error) {
      setSwitching(false);
      setError(FALLBACK_ERROR);
      return;
    }
    const next = `/koppelen?${oauthQuery}`;
    window.location.assign(`/login?${new URLSearchParams({ next })}`);
  }

  return (
    <div className={className}>
      <div className="flex flex-col gap-3">
        <Button
          type="button"
          color="blue"
          className="w-full"
          disabled={busy}
          onClick={() => {
            setError(null);
            deny.execute({ oauthQuery });
          }}
        >
          {deny.isPending || deny.hasNavigated ? (
            <Spinner className="text-white" />
          ) : null}
          Terug naar {appName}
        </Button>
        <Button
          type="button"
          outline
          className="w-full"
          disabled={busy}
          onClick={switchAccount}
        >
          {switching ? <Spinner /> : null}
          Inloggen met een ander account
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-4 text-red-600 text-sm leading-6">
          {error}
        </p>
      ) : null}
    </div>
  );
}
