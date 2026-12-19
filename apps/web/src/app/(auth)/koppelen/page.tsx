import { CONNECT_REQUEST_LIFETIME_SECONDS } from "@nawadi/api-contract";
import { Api, Auth } from "@nawadi/core";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Logo from "~/app/_components/brand/logo";
import { getConnectViewer, liveScopesByLocation } from "~/lib/api-connect";
import { ConnectForm } from "./_components/connect-form";
import { NoAdminActions } from "./_components/no-admin-actions";

// The connect page (docs/designs/public-api-and-oauth-provider.md, C2). The
// OAuth provider sends every interactive step of a partner's authorize
// request here, with its signed query. A location admin picks a location and
// approves; the server actions in ~/app/_actions/connect do the work.
//
// The global Content-Security-Policy (next.config.mjs) sends
// `frame-ancestors 'none'`, so no other site can frame this page.

export const metadata: Metadata = {
  title: "App koppelen",
  robots: { index: false, follow: false },
};

type SearchParams = Record<string, string | string[] | undefined>;

/** The query string as it arrived, for the signature check. */
function toQueryString(searchParams: SearchParams) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) query.append(key, item);
    }
  }
  return query.toString();
}

function Shell({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full lg:w-96 max-w-sm">
      <Logo className="w-auto h-20 text-white" />
      <h1 className="mt-8 font-bold text-slate-900 text-2xl leading-8 tracking-tight">
        {title}
      </h1>
      {children}
    </div>
  );
}

function Paragraph({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 text-slate-500 text-sm leading-6">{children}</p>;
}

function InvalidRequest() {
  return (
    <Shell title="Deze koppeling is niet meer geldig">
      <Paragraph>
        De link waarmee je hier kwam is verlopen of niet compleet. Een aanvraag
        om te koppelen is {CONNECT_REQUEST_LIFETIME_SECONDS / 60} minuten
        geldig.
      </Paragraph>
      <Paragraph>
        Ga terug naar de app waar je vandaan kwam en start het koppelen daar
        opnieuw.
      </Paragraph>
    </Shell>
  );
}

export default async function Page(props: {
  searchParams: Promise<SearchParams>;
}) {
  if (!Auth.isOAuthProviderEnabled()) notFound();

  const oauthQuery = toQueryString(await props.searchParams);
  const request = oauthQuery ? await Api.readConnectRequest(oauthQuery) : null;
  if (!request) return <InvalidRequest />;

  const viewer = await getConnectViewer();

  if (viewer.status === "signed_out") {
    // The login returns here with the signed query intact.
    redirect(
      `/login?${new URLSearchParams({ next: `/koppelen?${oauthQuery}` })}`,
    );
  }

  const appName = request.app.name;

  if (viewer.status === "impersonating") {
    return (
      <Shell title="Koppelen kan alleen met je eigen account">
        <Paragraph>
          Je kijkt op dit moment mee als iemand anders. Stop met meekijken via
          de balk bovenaan en open daarna de link uit {appName} opnieuw.
        </Paragraph>
      </Shell>
    );
  }

  if (viewer.locations.length === 0) {
    return (
      <Shell title={`${appName} koppelen`}>
        <Paragraph>
          {appName} wil toegang tot de diploma's van een vaarlocatie. Alleen een
          locatiebeheerder kan een app aan een locatie koppelen.
        </Paragraph>
        <Paragraph>
          Je bent ingelogd als{" "}
          <span className="font-medium text-slate-900">{viewer.email}</span>,
          maar met dit account beheer je geen locatie. Vraag een beheerder van
          je locatie om de koppeling te maken, of log in met een ander account.
        </Paragraph>
        <NoAdminActions
          appName={appName}
          oauthQuery={oauthQuery}
          className="mt-8"
        />
      </Shell>
    );
  }

  const liveScopes = await liveScopesByLocation(
    request.app.id,
    viewer.locations.map((location) => location.id),
  );

  return (
    <Shell title={`${appName} koppelen`}>
      <ConnectForm
        className="mt-2"
        oauthQuery={oauthQuery}
        email={viewer.email}
        app={{ name: appName, vendorName: request.app.vendorName }}
        scopes={request.scopes}
        locations={viewer.locations.map((location) => ({
          ...location,
          liveScopes: liveScopes[location.id] ?? null,
        }))}
      />
    </Shell>
  );
}
