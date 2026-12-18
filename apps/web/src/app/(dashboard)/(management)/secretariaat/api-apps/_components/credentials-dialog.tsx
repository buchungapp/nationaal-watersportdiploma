"use client";

import { useState } from "react";
import { Button } from "~/app/(dashboard)/_components/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogDescription,
  DialogTitle,
} from "~/app/(dashboard)/_components/dialog";
import { Field, Label } from "~/app/(dashboard)/_components/fieldset";
import { Input } from "~/app/(dashboard)/_components/input";

export type Credentials = {
  appName: string;
  clientId: string;
  clientSecret: string;
};

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Field>
      <Label>{label}</Label>
      <div className="mt-3 flex gap-2">
        <Input
          readOnly
          value={value}
          className="font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          outline
          onClick={async () => {
            await navigator.clipboard?.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          aria-label={`${label} kopiëren`}
        >
          {copied ? "Gekopieerd" : "Kopiëren"}
        </Button>
      </div>
    </Field>
  );
}

/**
 * Shows a client id and secret once, after creating an app or replacing its
 * secret. The secret is stored hashed: once this closes, nobody can see it
 * again.
 */
export function CredentialsDialog({
  credentials,
  onClose,
}: {
  credentials: Credentials | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={credentials !== null} onClose={() => {}} size="xl">
      {credentials ? (
        <>
          <DialogTitle>Gegevens voor {credentials.appName}</DialogTitle>
          <DialogDescription>
            Geef deze gegevens op een veilige manier aan de partner,
            bijvoorbeeld via een wachtwoordmanager. De secret is alleen nu te
            zien: we bewaren alleen een hash en kunnen hem later niet meer
            tonen. Kwijt? Maak dan een nieuwe secret aan.
          </DialogDescription>
          <DialogBody className="space-y-6">
            <CopyField label="Client ID" value={credentials.clientId} />
            <CopyField label="Client secret" value={credentials.clientSecret} />
          </DialogBody>
          <DialogActions>
            <Button color="branding-dark" onClick={onClose}>
              Ik heb de secret bewaard
            </Button>
          </DialogActions>
        </>
      ) : null}
    </Dialog>
  );
}
