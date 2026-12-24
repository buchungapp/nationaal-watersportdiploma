import { constants } from "@nawadi/lib";
import type { Metadata } from "next";
import Logo from "~/app/_components/brand/logo";
import { safeNextPath } from "~/lib/auth/next-path";
import { EmailForm } from "./_components/login-form";
import SessionCheck from "./_components/session-check";

const title = "Inloggen";
const description =
  "Log in op je persoonlijke NWD-omgeving om je diploma's en voortgang te bekijken. Je krijgt een inlogcode per e-mail.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/login" },
  openGraph: {
    title,
    description,
    url: "/login",
    siteName: constants.APP_NAME,
    locale: "nl_NL",
    type: "website",
  },
};

export default async function Page(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const searchParams = await props.searchParams;
  // Where to go after logging in; anything but a path on this site is dropped.
  const next = safeNextPath(searchParams.next) ?? undefined;

  return (
    <>
      <SessionCheck next={next} />
      <div className="mx-auto w-full lg:w-96 max-w-sm">
        <div>
          <Logo className="w-auto h-20 text-white" />
          <h1 className="mt-8 font-bold text-slate-900 text-2xl leading-8 tracking-tight">
            Welkom bij het {constants.APP_NAME}
          </h1>
          <p className="mt-2 text-slate-500 text-sm leading-6">
            Voer je e-mailadres in om verder te gaan. Als je nog geen account
            hebt, maken we er een voor je.
          </p>
        </div>

        <div className="mt-8">
          <div>
            <EmailForm next={next} className="space-y-6" />
          </div>
        </div>
      </div>
    </>
  );
}
