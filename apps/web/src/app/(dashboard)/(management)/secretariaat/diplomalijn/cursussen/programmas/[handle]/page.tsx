import { Divider } from "~/app/(dashboard)/_components/divider";
import { Heading } from "~/app/(dashboard)/_components/heading";
import BackButton from "~/app/(dashboard)/(management)/_components/back-button";
import { NoAccess } from "~/app/(dashboard)/(management)/_components/no-access";
import { getSystemAdminOrNull } from "~/lib/staff-access";
import { ProgramCurricula } from "./_components/program-curricula";
import { ProgramHeading } from "./_components/program-heading";
import { ProgramInfo } from "./_components/program-info";

type PageProps = {
  params: Promise<{
    handle: string;
  }>;
};

export default async function Page({ params }: PageProps) {
  if (!(await getSystemAdminOrNull())) {
    return <NoAccess />;
  }

  return (
    <>
      <BackButton href={"/secretariaat/diplomalijn/cursussen"}>
        Cursus
      </BackButton>
      <ProgramHeading params={params} />
      <ProgramInfo params={params} />
      <Divider className="my-10" />

      <div className="flex flex-wrap justify-between items-end gap-4">
        <Heading level={2}>Curricula</Heading>
      </div>

      <ProgramCurricula params={params} />
    </>
  );
}
