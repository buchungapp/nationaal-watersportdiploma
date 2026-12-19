"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import {
  createApiApp,
  rotateApiAppSecret,
  setApiAppSuspended,
} from "~/lib/nwd";
import { systemAdminActionClient } from "../safe-action";

// The actions of /secretariaat/api-apps (docs/designs/public-api-and-oauth-
// provider.md, C2). `systemAdminActionClient` refuses anyone who is not a
// system admin before the input is read, and every nwd.ts function checks the
// role again. Errors from core or Better Auth are replaced by fixed texts.

const PAGE = "/secretariaat/api-apps";

function fail(error: unknown, message: string): never {
  // Redirects (to the login) and the staff refusal keep their own meaning.
  unstable_rethrow(error);
  if (error instanceof Error && error.name === "StaffAccessDeniedError") {
    throw error;
  }
  console.error(
    "[api-apps] action failed:",
    error instanceof Error ? error.name : typeof error,
  );
  throw new Error(message);
}

/**
 * The rules core applies to a redirect address (`App.create`), repeated here
 * because core does not export them, to give a precise message on the field.
 * First: https, or http://localhost outside production, without fragment or
 * credentials.
 */
function isAllowedRedirectUri(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return (
    url.protocol === "http:" &&
    url.hostname === "localhost" &&
    process.env.NODE_ENV !== "production"
  );
}

/**
 * Second: no `error` parameter. The code is delivered as a query parameter
 * next to the address's own, and a redirect that carries `error` is a refusal
 * (RFC 6749 §4.1.2.1), so the app could never receive its code.
 */
function hasErrorParameter(value: string) {
  return URL.canParse(value) && new URL(value).searchParams.has("error");
}

const scopeSchema = z.enum(["certificates:read", "certificate_holders:read"]);

const createApiAppSchema = z.object({
  name: z.string().trim().min(1, "Vul de naam van de app in."),
  vendorName: z.string().trim().min(1, "Vul de naam van de leverancier in."),
  contactEmail: z.string().trim().email("Vul een geldig e-mailadres in."),
  redirectUris: z
    .string()
    .transform((value) =>
      value
        .split(/\s+/)
        .map((line) => line.trim())
        .filter(Boolean),
    )
    .pipe(
      z
        .array(
          z
            .string()
            .refine(
              isAllowedRedirectUri,
              "Elk adres moet met https:// beginnen (http://localhost mag alleen buiten productie).",
            )
            .refine(
              (value) => !hasErrorParameter(value),
              "Een adres mag geen parameter error bevatten: daarmee meldt de koppelpagina een weigering.",
            ),
        )
        .min(1, "Vul minstens één redirect-adres in."),
    ),
  maxScopes: z.array(scopeSchema).min(1, "Kies minstens één recht."),
});

export const createApiAppAction = systemAdminActionClient
  .metadata({ name: "secretariat.api-app.create" })
  .inputSchema(createApiAppSchema)
  .action(async ({ parsedInput }) => {
    try {
      const created = await createApiApp(parsedInput);
      revalidatePath(PAGE);
      return created;
    } catch (error) {
      fail(
        error,
        "Het aanmaken van de app is niet gelukt. Probeer het opnieuw.",
      );
    }
  });

const appIdSchema = z.object({ id: z.string().uuid() });

export const suspendApiAppAction = systemAdminActionClient
  .metadata({ name: "secretariat.api-app.suspend" })
  .inputSchema(appIdSchema)
  .action(async ({ parsedInput: { id } }) => {
    try {
      await setApiAppSuspended(id, true);
      revalidatePath(PAGE);
    } catch (error) {
      fail(error, "Het opschorten is niet gelukt. Probeer het opnieuw.");
    }
  });

export const resumeApiAppAction = systemAdminActionClient
  .metadata({ name: "secretariat.api-app.resume" })
  .inputSchema(appIdSchema)
  .action(async ({ parsedInput: { id } }) => {
    try {
      await setApiAppSuspended(id, false);
      revalidatePath(PAGE);
    } catch (error) {
      fail(error, "Het hervatten is niet gelukt. Probeer het opnieuw.");
    }
  });

export const rotateApiAppSecretAction = systemAdminActionClient
  .metadata({ name: "secretariat.api-app.rotate-secret" })
  .inputSchema(appIdSchema)
  .action(async ({ parsedInput: { id } }) => {
    try {
      const rotated = await rotateApiAppSecret(id);
      revalidatePath(PAGE);
      return rotated;
    } catch (error) {
      fail(
        error,
        "Het vervangen van de secret is niet gelukt. Probeer het opnieuw.",
      );
    }
  });
