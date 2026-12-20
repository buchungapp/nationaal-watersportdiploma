"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";
import { disconnectApiConnectionAction } from "~/app/_actions/location/disconnect-api-connection-action";
import Spinner from "~/app/_components/spinner";
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from "~/app/(dashboard)/_components/alert";
import { Badge } from "~/app/(dashboard)/_components/badge";
import { Button } from "~/app/(dashboard)/_components/button";
import {
  DescriptionDetails,
  DescriptionList,
  DescriptionTerm,
} from "~/app/(dashboard)/_components/description-list";
import { Divider } from "~/app/(dashboard)/_components/divider";
import { Subheading } from "~/app/(dashboard)/_components/heading";
import { Text } from "~/app/(dashboard)/_components/text";
import { describeGrant } from "~/lib/api-scope-labels";
import dayjs from "~/lib/dayjs";

export type LocationConnection = {
  id: string;
  scopes: string[];
  connectedByName: string;
  connectedAt: string;
  lastUsedAt: string | null;
  app: { id: string; name: string; suspendedAt: string | null };
};

function formatDate(value: string) {
  return dayjs(value).tz().format("D MMMM YYYY");
}

function formatDateTime(value: string) {
  return dayjs(value).tz().format("D MMMM YYYY, HH:mm");
}

function DisconnectButton({
  locationId,
  connection,
}: {
  locationId: string;
  connection: LocationConnection;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const { execute, isPending } = useAction(
    disconnectApiConnectionAction.bind(null, locationId),
    {
      onSuccess: () => {
        setIsOpen(false);
        toast.success(`De koppeling met ${connection.app.name} is verbroken.`);
      },
      onError: ({ error }) => {
        toast.error(
          error.serverError ??
            "Het verbreken van de koppeling is niet gelukt. Probeer het opnieuw.",
        );
      },
    },
  );

  return (
    <>
      <Button outline onClick={() => setIsOpen(true)}>
        Verbreken
      </Button>
      <Alert open={isOpen} onClose={() => !isPending && setIsOpen(false)}>
        <AlertTitle>Koppeling met {connection.app.name} verbreken?</AlertTitle>
        <AlertDescription>
          {connection.app.name} kan direct geen gegevens van deze locatie meer
          ophalen. Wat de app al heeft opgehaald, blijft bij de app. Wil je
          later weer koppelen, dan start je dat opnieuw vanuit{" "}
          {connection.app.name}.
        </AlertDescription>
        <AlertActions>
          <Button plain disabled={isPending} onClick={() => setIsOpen(false)}>
            Annuleren
          </Button>
          <Button
            color="red"
            disabled={isPending}
            onClick={() => execute({ connectionId: connection.id })}
          >
            {isPending ? <Spinner className="text-white" /> : null}
            Verbreken
          </Button>
        </AlertActions>
      </Alert>
    </>
  );
}

export default function ConnectionsSection({
  locationId,
  connections,
}: {
  locationId: string;
  connections: LocationConnection[];
}) {
  return (
    <section aria-labelledby="koppelingen-heading">
      <Subheading id="koppelingen-heading" className="select-none">
        Koppelingen
      </Subheading>
      <Text>
        Met een actieve koppeling kan een app de volledige NWD-diplomalijn
        bekijken, inclusief de eisomschrijvingen. Hieronder zie je per app
        waarvoor deze locatie toestemming heeft gegeven. NWD kan de toegang
        beperken of tijdelijk uitschakelen. Een app mag geen gegevens wijzigen.
      </Text>

      {connections.length === 0 ? (
        <>
          <Divider soft className="my-10" />
          <Text>Er zijn nog geen apps gekoppeld aan deze locatie.</Text>
        </>
      ) : (
        connections.map((connection) => (
          <div key={connection.id}>
            <Divider soft className="my-10" />
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <h3 className="font-semibold text-base/7 text-zinc-950 sm:text-sm/6">
                  {connection.app.name}
                </h3>
                {connection.app.suspendedAt ? (
                  <Badge color="zinc">Tijdelijk uitgeschakeld door NWD</Badge>
                ) : null}
              </div>
              <DisconnectButton
                locationId={locationId}
                connection={connection}
              />
            </div>
            <DescriptionList className="mt-4">
              <DescriptionTerm>Toestemming van deze locatie</DescriptionTerm>
              <DescriptionDetails>
                {describeGrant(connection.scopes)}.
              </DescriptionDetails>
              <DescriptionTerm>Gekoppeld door</DescriptionTerm>
              <DescriptionDetails>
                {connection.connectedByName}
              </DescriptionDetails>
              <DescriptionTerm>Gekoppeld op</DescriptionTerm>
              <DescriptionDetails>
                {formatDate(connection.connectedAt)}
              </DescriptionDetails>
              <DescriptionTerm>Laatst gebruikt</DescriptionTerm>
              <DescriptionDetails>
                {connection.lastUsedAt
                  ? formatDateTime(connection.lastUsedAt)
                  : "Nog niet gebruikt"}
              </DescriptionDetails>
            </DescriptionList>
          </div>
        ))
      )}
    </section>
  );
}
