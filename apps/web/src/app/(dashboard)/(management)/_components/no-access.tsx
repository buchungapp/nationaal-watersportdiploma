import { Heading } from "~/app/(dashboard)/_components/heading";
import { Text } from "~/app/(dashboard)/_components/text";

// What a staff page renders when the role check in ~/lib/staff-access fails.
export function NoAccess() {
  return (
    <div className="mx-auto max-w-7xl">
      <Heading level={1}>Geen toegang</Heading>
      <Text className="mt-2">Je hebt geen toegang tot deze pagina.</Text>
    </div>
  );
}
