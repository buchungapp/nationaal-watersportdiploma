"use client";

import { useSelectedLayoutSegments } from "next/navigation";

/** The hero text of the help centre: the main heading on its front page only. */
export function HelpHeading() {
  const isFrontPage = useSelectedLayoutSegments().length === 0;
  const Heading = isFrontPage ? "h1" : "p";

  return (
    <Heading className="text-3xl font-bold lg:text-4xl xl:text-5xl text-white">
      Hoe kunnen we helpen?
    </Heading>
  );
}
