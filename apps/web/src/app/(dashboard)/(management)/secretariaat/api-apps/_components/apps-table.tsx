"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";
import {
  resumeApiAppAction,
  rotateApiAppSecretAction,
  suspendApiAppAction,
} from "~/app/_actions/secretariat/api-app-actions";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/app/(dashboard)/_components/table";
import { Text } from "~/app/(dashboard)/_components/text";
import { scopeLabel } from "~/lib/api-scope-labels";
import { type Credentials, CredentialsDialog } from "./credentials-dialog";

export type ApiAppRow = {
  id: string;
  name: string;
  vendorName: string | null;
  contactEmail: string | null;
  oauthClientId: string;
  maxScopes: string[];
  redirectUris: string[];
  liveConnections: number;
  suspendedAt: string | null;
};

const FALLBACK_ERROR = "Dat is niet gelukt. Probeer het opnieuw.";

type Confirm = { kind: "suspend" | "rotate"; app: ApiAppRow } | null;

function RowActions({
  app,
  onConfirm,
}: {
  app: ApiAppRow;
  onConfirm: (confirm: Confirm) => void;
}) {
  const resume = useAction(resumeApiAppAction, {
    onSuccess: () => toast.success(`${app.name} is weer actief.`),
    onError: ({ error }) => toast.error(error.serverError ?? FALLBACK_ERROR),
  });

  return (
    <div className="flex justify-end gap-2">
      {app.suspendedAt ? (
        <Button
          outline
          disabled={resume.isPending}
          onClick={() => resume.execute({ id: app.id })}
        >
          {resume.isPending ? <Spinner /> : null}
          Hervatten
        </Button>
      ) : (
        <Button outline onClick={() => onConfirm({ kind: "suspend", app })}>
          Opschorten
        </Button>
      )}
      <Button outline onClick={() => onConfirm({ kind: "rotate", app })}>
        Nieuwe secret
      </Button>
    </div>
  );
}

export default function AppsTable({ apps }: { apps: ApiAppRow[] }) {
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [credentials, setCredentials] = useState<Credentials | null>(null);

  const nameOf = (id: string) =>
    apps.find((app) => app.id === id)?.name ?? "De app";

  const suspend = useAction(suspendApiAppAction, {
    onSuccess: ({ input }) => {
      toast.success(`${nameOf(input.id)} is opgeschort.`);
      setConfirm(null);
    },
    onError: ({ error }) => toast.error(error.serverError ?? FALLBACK_ERROR),
  });
  const rotate = useAction(rotateApiAppSecretAction, {
    onSuccess: ({ data, input }) => {
      if (data) {
        setCredentials({ appName: nameOf(input.id), ...data });
      }
      setConfirm(null);
    },
    onError: ({ error }) => toast.error(error.serverError ?? FALLBACK_ERROR),
  });
  const pending = suspend.isPending || rotate.isPending;

  if (apps.length === 0) {
    return (
      <Text>
        Er zijn nog geen apps. Voeg een app toe zodra een partner wil koppelen.
      </Text>
    );
  }

  return (
    <>
      <Table className="[--gutter:--spacing(6)] lg:[--gutter:--spacing(10)]">
        <TableHead>
          <TableRow>
            <TableHeader>App</TableHeader>
            <TableHeader>Leverancier</TableHeader>
            <TableHeader>Rechten</TableHeader>
            <TableHeader>Koppelingen</TableHeader>
            <TableHeader>Status</TableHeader>
            <TableHeader>
              <span className="sr-only">Acties</span>
            </TableHeader>
          </TableRow>
        </TableHead>
        <TableBody>
          {apps.map((app) => (
            <TableRow key={app.id}>
              <TableCell>
                <div className="font-medium text-zinc-950">{app.name}</div>
                <div className="font-mono text-xs text-zinc-500">
                  {app.oauthClientId}
                </div>
              </TableCell>
              <TableCell>
                <div>{app.vendorName ?? "–"}</div>
                <div className="text-zinc-500">{app.contactEmail ?? ""}</div>
              </TableCell>
              <TableCell>
                <ul>
                  {app.maxScopes.map((scope) => (
                    <li key={scope}>{scopeLabel(scope)}</li>
                  ))}
                </ul>
              </TableCell>
              <TableCell>{app.liveConnections}</TableCell>
              <TableCell>
                {app.suspendedAt ? (
                  <Badge color="red">Opgeschort</Badge>
                ) : (
                  <Badge color="green">Actief</Badge>
                )}
              </TableCell>
              <TableCell>
                <RowActions app={app} onConfirm={setConfirm} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Alert
        open={confirm !== null}
        onClose={() => !pending && setConfirm(null)}
      >
        {confirm?.kind === "suspend" ? (
          <>
            <AlertTitle>{confirm.app.name} opschorten?</AlertTitle>
            <AlertDescription>
              De app krijgt geen nieuwe tokens meer en elke API-aanvraag wordt
              geweigerd, voor alle {confirm.app.liveConnections} gekoppelde
              locaties. De koppelingen blijven bestaan: na hervatten werkt alles
              weer.
            </AlertDescription>
          </>
        ) : confirm?.kind === "rotate" ? (
          <>
            <AlertTitle>Nieuwe secret voor {confirm.app.name}?</AlertTitle>
            <AlertDescription>
              De huidige secret werkt direct niet meer. Spreek het moment af met
              de partner, zodat die de nieuwe secret meteen kan invoeren.
            </AlertDescription>
          </>
        ) : null}
        <AlertActions>
          <Button plain disabled={pending} onClick={() => setConfirm(null)}>
            Annuleren
          </Button>
          <Button
            color="red"
            disabled={pending}
            onClick={() => {
              if (!confirm) return;
              if (confirm.kind === "suspend") {
                suspend.execute({ id: confirm.app.id });
              } else {
                rotate.execute({ id: confirm.app.id });
              }
            }}
          >
            {pending ? <Spinner className="text-white" /> : null}
            {confirm?.kind === "rotate" ? "Secret vervangen" : "Opschorten"}
          </Button>
        </AlertActions>
      </Alert>

      <CredentialsDialog
        credentials={credentials}
        onClose={() => setCredentials(null)}
      />
    </>
  );
}
