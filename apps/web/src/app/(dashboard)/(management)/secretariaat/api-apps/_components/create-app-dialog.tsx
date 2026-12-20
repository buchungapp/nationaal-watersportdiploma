"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";
import { createApiAppAction } from "~/app/_actions/secretariat/api-app-actions";
import Spinner from "~/app/_components/spinner";
import { Button } from "~/app/(dashboard)/_components/button";
import {
  Checkbox,
  CheckboxField,
  CheckboxGroup,
} from "~/app/(dashboard)/_components/checkbox";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogDescription,
  DialogTitle,
} from "~/app/(dashboard)/_components/dialog";
import {
  Description,
  ErrorMessage,
  Field,
  FieldGroup,
  Fieldset,
  Label,
  Legend,
} from "~/app/(dashboard)/_components/fieldset";
import { Input } from "~/app/(dashboard)/_components/input";
import { Textarea } from "~/app/(dashboard)/_components/textarea";
import {
  SCOPE_CERTIFICATE_HOLDERS_READ,
  SCOPE_CERTIFICATES_READ,
  scopeLabel,
} from "~/lib/api-scope-labels";
import { type Credentials, CredentialsDialog } from "./credentials-dialog";

const SCOPES = [SCOPE_CERTIFICATES_READ, SCOPE_CERTIFICATE_HOLDERS_READ];

/**
 * The first message in a field's validation errors. A list field keeps its
 * items' messages under their index (`redirectUris[1]`), below its own.
 */
function firstError(errors: unknown): string | undefined {
  if (typeof errors !== "object" || errors === null) return undefined;
  const { _errors, ...items } = errors as Record<string, unknown>;
  if (Array.isArray(_errors) && typeof _errors[0] === "string") {
    return _errors[0];
  }
  for (const item of Object.values(items)) {
    const message = firstError(item);
    if (message) return message;
  }
  return undefined;
}

type FieldName =
  | "name"
  | "vendorName"
  | "contactEmail"
  | "redirectUris"
  | "maxScopes";

export default function CreateAppDialog() {
  const [isOpen, setIsOpen] = useState(false);
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [scopes, setScopes] = useState<string[]>([SCOPE_CERTIFICATES_READ]);

  const { execute, result, isPending, reset } = useAction(createApiAppAction, {
    onSuccess: ({ data, input }) => {
      setIsOpen(false);
      if (!data) {
        // The app exists, but this browser never got its secret: submitting
        // again would add a second app.
        reset();
        setScopes([SCOPE_CERTIFICATES_READ]);
        toast.error(
          `${input.name} is toegevoegd, maar de secret kon niet worden getoond. Kies bij de app "Nieuwe secret".`,
        );
        return;
      }
      setCredentials({ appName: input.name, ...data });
    },
  });

  const fieldError = (name: FieldName) =>
    firstError(result.validationErrors?.[name]);

  const close = () => {
    if (isPending) return;
    setIsOpen(false);
    reset();
    setScopes([SCOPE_CERTIFICATES_READ]);
  };

  return (
    <>
      <Button color="branding-dark" onClick={() => setIsOpen(true)}>
        App toevoegen
      </Button>

      <Dialog open={isOpen} onClose={close} size="2xl">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            execute({
              name: String(form.get("name") ?? ""),
              vendorName: String(form.get("vendorName") ?? ""),
              contactEmail: String(form.get("contactEmail") ?? ""),
              redirectUris: String(form.get("redirectUris") ?? ""),
              maxScopes: scopes as Array<
                "certificates:read" | "certificate_holders:read"
              >,
            });
          }}
        >
          <DialogTitle>App toevoegen</DialogTitle>
          <DialogDescription>
            Registreer de app van een partner. Daarna krijg je eenmalig de
            client ID en secret te zien om aan de partner te geven.
          </DialogDescription>
          <DialogBody>
            <FieldGroup>
              <Field>
                <Label>Naam van de app</Label>
                <Description>
                  Locatiebeheerders zien deze naam als ze de app koppelen.
                </Description>
                <Input
                  name="name"
                  required
                  autoFocus
                  invalid={!!fieldError("name")}
                />
                {fieldError("name") ? (
                  <ErrorMessage>{fieldError("name")}</ErrorMessage>
                ) : null}
              </Field>
              <Field>
                <Label>Leverancier</Label>
                <Input
                  name="vendorName"
                  required
                  invalid={!!fieldError("vendorName")}
                />
                {fieldError("vendorName") ? (
                  <ErrorMessage>{fieldError("vendorName")}</ErrorMessage>
                ) : null}
              </Field>
              <Field>
                <Label>Contactadres</Label>
                <Description>
                  Het e-mailadres van de partner voor technische zaken.
                </Description>
                <Input
                  name="contactEmail"
                  type="email"
                  required
                  invalid={!!fieldError("contactEmail")}
                />
                {fieldError("contactEmail") ? (
                  <ErrorMessage>{fieldError("contactEmail")}</ErrorMessage>
                ) : null}
              </Field>
              <Field>
                <Label>Redirect-adressen</Label>
                <Description>
                  Eén adres per regel, precies zoals de app het meestuurt.
                  Alleen https; voor ontwikkeling mag ook http://localhost, met
                  de poort.
                </Description>
                <Textarea
                  name="redirectUris"
                  rows={3}
                  required
                  className="font-mono"
                  placeholder="https://app.partner.nl/nwd/callback"
                  invalid={!!fieldError("redirectUris")}
                />
                {fieldError("redirectUris") ? (
                  <ErrorMessage>{fieldError("redirectUris")}</ErrorMessage>
                ) : null}
              </Field>
              <Fieldset>
                <Legend>Rechten</Legend>
                <CheckboxGroup>
                  {SCOPES.map((scope) => (
                    <CheckboxField key={scope}>
                      <Checkbox
                        checked={scopes.includes(scope)}
                        onChange={(checked) =>
                          setScopes((current) =>
                            checked
                              ? SCOPES.filter(
                                  (s) => s === scope || current.includes(s),
                                )
                              : current.filter((s) => s !== scope),
                          )
                        }
                      />
                      <Label>{scopeLabel(scope)}</Label>
                      <Description className="font-mono">{scope}</Description>
                    </CheckboxField>
                  ))}
                </CheckboxGroup>
                {fieldError("maxScopes") ? (
                  <p className="mt-2 text-red-600 text-sm/6">
                    {fieldError("maxScopes")}
                  </p>
                ) : null}
              </Fieldset>
            </FieldGroup>
            {result.serverError ? (
              <p role="alert" className="mt-6 text-red-600 text-sm/6">
                {result.serverError}
              </p>
            ) : null}
          </DialogBody>
          <DialogActions>
            <Button plain onClick={close} disabled={isPending}>
              Annuleren
            </Button>
            <Button type="submit" color="branding-dark" disabled={isPending}>
              {isPending ? <Spinner className="text-white" /> : null}
              App toevoegen
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      <CredentialsDialog
        credentials={credentials}
        onClose={() => {
          setCredentials(null);
          reset();
          setScopes([SCOPE_CERTIFICATES_READ]);
        }}
      />
    </>
  );
}
