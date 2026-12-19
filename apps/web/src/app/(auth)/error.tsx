"use client"; // Error components must be Client Components

import { useEffect } from "react";
import { Button } from "~/app/(dashboard)/_components/button";

// The pages under (auth): logging in and connecting an app. The text says
// nothing about either, and shows no error details.
// biome-ignore lint/suspicious/noShadowRestrictedNames: the name Next expects
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto w-full max-w-sm lg:w-96">
      <h2 className="font-bold text-slate-900 text-2xl leading-8 tracking-tight">
        Er is iets misgegaan
      </h2>
      <p className="mt-2 text-slate-500 text-sm leading-6">
        Deze pagina kon niet worden geladen. Controleer je internetverbinding en
        probeer het opnieuw.
      </p>
      <Button color="blue" className="mt-6 w-full" onClick={() => reset()}>
        Opnieuw proberen
      </Button>
    </div>
  );
}
