"use client";

import useSWR from "swr";
import { authClient } from "~/lib/auth/client";
import type { CourseRequirements } from "~/lib/course-requirements";

async function fetchRequirements(
  url: string,
): Promise<CourseRequirements | null> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Requirements: ${response.status}`);
  return response.json();
}

/**
 * The requirement text of a competency, for active instructors only. Asks the
 * server from the browser, and only when there is a session, so that the page
 * can be prerendered without the texts. All competencies of a course share one
 * request.
 */
export function Requirement({
  courseId,
  competencyId,
}: {
  courseId: string;
  competencyId: string;
}) {
  const { data: session } = authClient.useSession();
  const { data: requirements } = useSWR(
    session ? [`/api/courses/${courseId}/requirements`, session.user.id] : null,
    ([url]) => fetchRequirements(url),
    { revalidateOnFocus: false },
  );

  const requirement = session && requirements?.[competencyId];
  if (!requirement) return null;

  return (
    <p className="text-base/6 text-zinc-500 sm:text-sm/6">{requirement}</p>
  );
}
