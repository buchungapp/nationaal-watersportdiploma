import { Heading } from "~/app/(dashboard)/_components/heading";
import { Text } from "~/app/(dashboard)/_components/text";
import { NoAccess } from "~/app/(dashboard)/(management)/_components/no-access";
import { getSystemAdminOrNull } from "~/lib/staff-access";

export default async function SecretariaatPage() {
  if (!(await getSystemAdminOrNull())) {
    return <NoAccess />;
  }

  return (
    <div className="mx-auto max-w-7xl">
      <Heading level={1}>Secretariaat</Heading>
      <Text className="mt-2">
        Welkom bij het secretariaat. Gebruik het menu om te navigeren.
      </Text>
    </div>
  );
}
