import { Auth, User, withDatabase } from "@nawadi/core";
import "dotenv/config";
import assert from "node:assert";
import { pathToFileURL } from "node:url";
import inquirer from "inquirer";
import { z } from "zod";

async function main() {
  const answers = await inquirer.prompt([
    {
      type: "input",
      name: "authUserId",
      message: "Auth User Id",
    },
    {
      type: "input",
      name: "email",
      message: "Email address",
    },
    {
      type: "input",
      name: "newEmail",
      message: "New email address",
    },
  ]);

  const rowSchema = z.object({
    authUserId: z.string().trim().uuid(),
    email: z.string().trim().toLowerCase().email(),
    newEmail: z.string().trim().toLowerCase().email(),
  });

  const row = rowSchema.parse(answers);

  const user = await User.fromId(row.authUserId);
  if (!user) {
    throw new StopError("User not found");
  }

  if (user.email !== row.email) {
    throw new StopError("Current email does not match");
  }

  await Auth.updateUserEmail({ userId: user.authUserId, email: row.newEmail });
}

/** A stop this script decided on; its message holds no address. */
class StopError extends Error {}

/**
 * What to print for a failure. Not the error itself: a validation or
 * database error's message quotes the values it was given, here email
 * addresses. A database error's SQLSTATE (23505 for an address already in
 * use) says what went wrong.
 */
export function describeFailure(error: unknown) {
  if (error instanceof StopError) return error.message;
  if (!(error instanceof Error)) return typeof error;
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      return `${error.name} (${code})`;
    }
    current = current.cause;
  }
  return error.name;
}

function isDirectExecution() {
  const entry = process.argv[1];
  return Boolean(entry && import.meta.url === pathToFileURL(entry).href);
}

if (isDirectExecution()) {
  const pgUri = process.env.PGURI;

  assert(pgUri, "PGURI environment variable is required");

  withDatabase(
    {
      connectionString: pgUri,
    },
    async () => await main(),
  )
    .then(() => {
      console.log("Done!");
      process.exit(0);
    })
    .catch((error) => {
      console.error("Error:", describeFailure(error));
      process.exit(1);
    });
}
