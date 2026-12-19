// Who is a system admin. One list, used by the web app's role checks and by
// core, which decides who may manage API apps.

const SYSTEM_ADMIN_EMAILS: readonly string[] = [
  "maurits@buchung.nl",
  "jeroen@buchung.nl",
  "info@nationaalwatersportdiploma.nl",
];

export function isSystemAdmin(email: string | null | undefined): boolean {
  return !!email && SYSTEM_ADMIN_EMAILS.includes(email);
}
