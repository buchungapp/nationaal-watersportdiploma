import { redirect } from "next/navigation";
import { Suspense } from "react";
import { safeNextPath } from "~/lib/auth/next-path";
import { getSession } from "~/lib/auth/server";

async function SessionCheckLogic({ next }: { next?: string }) {
  const session = await getSession();

  if (session) {
    redirect(safeNextPath(next) ?? "/profiel?_cacheBust=1");
  }

  return null;
}

export default function SessionCheck({ next }: { next?: string }) {
  return (
    <Suspense fallback={null}>
      <SessionCheckLogic next={next} />
    </Suspense>
  );
}
