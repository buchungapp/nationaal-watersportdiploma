import { Auth } from "@nawadi/core";
import { Heading } from "~/app/(dashboard)/_components/heading";
import { Text } from "~/app/(dashboard)/_components/text";
import { NoAccess } from "~/app/(dashboard)/(management)/_components/no-access";
import { listApiApps } from "~/lib/nwd";
import { getSystemAdminOrNull } from "~/lib/staff-access";
import AppsTable from "./_components/apps-table";
import CreateAppDialog from "./_components/create-app-dialog";

// Apps of the public API (docs/designs/public-api-and-oauth-provider.md,
// C2): NWD registers each partner's app by hand.
export default async function ApiAppsPage() {
  if (!(await getSystemAdminOrNull())) {
    return <NoAccess />;
  }

  if (!Auth.isOAuthProviderEnabled()) {
    return (
      <div className="mx-auto max-w-7xl">
        <Heading level={1}>API-apps</Heading>
        <Text className="mt-2">
          De koppelingen met apps staan nog niet aan. Deze pagina werkt zodra de
          OAuth-provider is ingeschakeld.
        </Text>
      </div>
    );
  }

  const apps = await listApiApps();

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <Heading level={1}>API-apps</Heading>
          <Text className="mt-2">
            Apps van partners die via de API diploma's van vaarlocaties mogen
            ophalen. Een locatiebeheerder koppelt een app zelf aan de eigen
            locatie.
          </Text>
        </div>
        <CreateAppDialog />
      </div>

      <AppsTable
        apps={apps.map((app) => ({
          id: app.id,
          name: app.name,
          vendorName: app.vendorName,
          contactEmail: app.contactEmail,
          oauthClientId: app.oauthClientId,
          maxScopes: app.maxScopes,
          redirectUris: app.redirectUris ?? [],
          liveConnections: app.liveConnections,
          suspendedAt: app.suspendedAt,
        }))}
      />
    </div>
  );
}
