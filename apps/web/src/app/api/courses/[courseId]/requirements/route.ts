import { NextResponse } from "next/server";
import { getCourseRequirements } from "~/lib/course-requirements";

// Lets the prerendered course pages show the requirement texts, which only
// active instructors may read. Answers `null` to everyone else.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ courseId: string }> },
) {
  const { courseId } = await params;

  return NextResponse.json(await getCourseRequirements(courseId), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
