"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import {
  approveConnectAction,
  denyConnectAction,
} from "~/app/_actions/connect/connect-actions";
import Spinner from "~/app/_components/spinner";
import { Button } from "~/app/(dashboard)/_components/button";
import {
  Fieldset,
  Label,
  Legend,
} from "~/app/(dashboard)/_components/fieldset";
import {
  Radio,
  RadioField,
  RadioGroup,
} from "~/app/(dashboard)/_components/radio";
import { Text } from "~/app/(dashboard)/_components/text";
import {
  describeAccess,
  scopeChanges,
  scopeLabel,
} from "~/lib/api-scope-labels";

type ConnectLocation = {
  id: string;
  name: string;
  /** The scopes of the live connection with this app, or null. */
  liveScopes: string[] | null;
};

const FALLBACK_ERROR = "Het koppelen is niet gelukt. Probeer het opnieuw.";

/** A server error is one of the fixed texts in ~/lib/api-connect. */
function errorText(result: {
  serverError?: string;
  validationErrors?: unknown;
}) {
  if (result.serverError) return result.serverError;
  if (result.validationErrors) return FALLBACK_ERROR;
  return null;
}

function AlreadyConnected({
  appName,
  locationName,
  liveScopes,
  scopes,
}: {
  appName: string;
  locationName: string;
  liveScopes: string[];
  scopes: string[];
}) {
  const { added, removed } = scopeChanges(liveScopes, scopes);
  return (
    <div className="mt-6 rounded-lg bg-slate-50 p-4 text-slate-700 text-sm leading-6 ring-1 ring-slate-200">
      <p className="font-medium text-slate-900">
        {appName} is al gekoppeld aan {locationName}.
      </p>
      {added.length === 0 && removed.length === 0 ? (
        <p className="mt-1">
          Er verandert niets: je bevestigt de koppeling die er al is.
        </p>
      ) : (
        <>
          <p className="mt-1">Als je toestaat, verandert dit:</p>
          <ul className="mt-1 list-disc pl-5">
            {added.map((scope) => (
              <li key={scope}>Erbij: {scopeLabel(scope).toLowerCase()}</li>
            ))}
            {removed.map((scope) => (
              <li key={scope}>Vervalt: {scopeLabel(scope).toLowerCase()}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function ConnectForm({
  className,
  oauthQuery,
  email,
  app,
  scopes,
  locations,
}: {
  className?: string;
  oauthQuery: string;
  email: string;
  app: { name: string; vendorName: string | null };
  scopes: string[];
  locations: ConnectLocation[];
}) {
  // Several locations: nothing preselected, the admin must choose.
  const [locationId, setLocationId] = useState<string | null>(
    locations.length === 1 ? (locations[0]?.id ?? null) : null,
  );
  const [error, setError] = useState<string | null>(null);

  const approve = useAction(approveConnectAction, {
    onError: ({ error }) => setError(errorText(error) ?? FALLBACK_ERROR),
  });
  const deny = useAction(denyConnectAction, {
    onError: ({ error }) => setError(errorText(error) ?? FALLBACK_ERROR),
  });
  // Both actions end in a redirect back to the app; keep the buttons
  // disabled until the browser has left.
  const busy =
    approve.isPending ||
    deny.isPending ||
    approve.hasNavigated ||
    deny.hasNavigated;

  const chosen = locations.find((location) => location.id === locationId);
  const appName = app.name;

  return (
    <div className={className}>
      <p className="text-slate-500 text-sm leading-6">
        {app.vendorName ? (
          <>
            <span className="font-medium text-slate-900">{appName}</span> van{" "}
            {app.vendorName} vraagt
          </>
        ) : (
          <>
            <span className="font-medium text-slate-900">{appName}</span> vraagt
          </>
        )}{" "}
        om een koppeling met je vaarlocatie. Je bent ingelogd als{" "}
        <span className="font-medium text-slate-900">{email}</span>.
      </p>

      {locations.length > 1 ? (
        <Fieldset className="mt-8">
          <Legend>Welke locatie wil je koppelen?</Legend>
          <Text>Je beheert meer dan één locatie. Kies er één.</Text>
          <RadioGroup
            className="mt-4"
            value={locationId ?? ""}
            onChange={(value: string) => {
              setLocationId(value);
              setError(null);
            }}
            aria-label="Welke locatie wil je koppelen?"
            disabled={busy}
          >
            {locations.map((location) => (
              <RadioField key={location.id}>
                <Radio value={location.id} color="dark/zinc" />
                <Label>{location.name}</Label>
              </RadioField>
            ))}
          </RadioGroup>
        </Fieldset>
      ) : null}

      <section
        aria-label="Wat de app krijgt"
        className="mt-8 space-y-2 text-slate-700 text-sm leading-6"
      >
        <p>
          <span className="font-medium text-slate-900">{appName}</span> wil
          toegang tot{" "}
          <span className="font-medium text-slate-900">
            {chosen ? chosen.name : "de locatie die je kiest"}
          </span>
          .
        </p>
        <p>
          {appName} kan: {describeAccess(scopes)}.
        </p>
        <p>{appName} kan niets wijzigen en ziet geen vorderingen.</p>
        <p>Je kunt dit altijd intrekken bij de locatie-instellingen.</p>
      </section>

      {chosen?.liveScopes ? (
        <AlreadyConnected
          appName={appName}
          locationName={chosen.name}
          liveScopes={chosen.liveScopes}
          scopes={scopes}
        />
      ) : null}

      <div className="mt-8 flex flex-col gap-3">
        <Button
          type="button"
          color="blue"
          className="w-full"
          disabled={busy}
          onClick={() => {
            setError(null);
            if (!locationId) {
              setError("Kies eerst de locatie die je wilt koppelen.");
              return;
            }
            approve.execute({ oauthQuery, locationId });
          }}
        >
          {approve.isPending || approve.hasNavigated ? (
            <Spinner className="text-white" />
          ) : null}
          Toestaan
        </Button>
        <Button
          type="button"
          outline
          className="w-full"
          disabled={busy}
          onClick={() => {
            setError(null);
            deny.execute({ oauthQuery });
          }}
        >
          {deny.isPending || deny.hasNavigated ? <Spinner /> : null}
          Weigeren
        </Button>
        <p className="text-center text-slate-400 text-sm">
          Daarna ga je terug naar {appName}.
        </p>
      </div>

      {error ? (
        <p role="alert" className="mt-4 text-red-600 text-sm leading-6">
          {error}
        </p>
      ) : null}
    </div>
  );
}
