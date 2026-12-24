import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import Logo from "~/app/_components/brand/logo";
import { safeNextPath } from "~/lib/auth/next-path";
import { OtpForm, ResendCode } from "../_components/login-form";

// A step in the login that only works with an address in the query string.
export const metadata: Metadata = {
  title: "Inlogcode invoeren",
  robots: { index: false },
};

export default async function Page(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const searchParams = await props.searchParams;
  const _email = z.string().email().safeParse(searchParams.email);
  const next = safeNextPath(searchParams.next) ?? undefined;

  if (!_email.success) {
    redirect(next ? `/login?${new URLSearchParams({ next })}` : "/login");
  }

  const email = _email.data;

  return (
    <div className="mx-auto w-full max-w-sm lg:w-96">
      <div>
        <Logo className="h-20 w-auto text-white" />
        <h1 className="mt-8 text-2xl font-bold leading-8 tracking-tight text-slate-900">
          Laten we je e-mailadres verifiëren
        </h1>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          Controleer je inbox voor de pincode die we je hebben gestuurd.
        </p>
      </div>

      <div className="mt-8">
        <div>
          <OtpForm email={email} next={next} className="space-y-6" />
        </div>
        <p className="mt-6 text-sm leading-6 text-slate-500">
          Geen pincode ontvangen? Kijk ook in je spammap. Je kunt de pincode één
          keer per minuut opnieuw laten versturen.
        </p>
        <div className="mt-4">
          <ResendCode email={email} />
        </div>
        <p className="mt-4 text-sm leading-6 text-slate-500">
          <Link
            href={next ? `/login?${new URLSearchParams({ next })}` : "/login"}
            className="font-medium text-blue-600 hover:text-blue-500"
          >
            Ander e-mailadres gebruiken
          </Link>
        </p>
      </div>
    </div>
  );
}
