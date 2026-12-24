import { constants } from "@nawadi/lib";

import { createSectionMetadata } from "~/lib/page-metadata";
import MdxPageHeader from "../_components/mdx-page-header";
import SideNavVereniging from "./_components/side-nav";
import { verenigingSegments } from "./_utils/segments";

export const generateMetadata = createSectionMetadata({
  template: `%s | Verenigingszaken | ${constants.APP_NAME}`,
  default: "Verenigingszaken",
});

export default function Layout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <main>
      <MdxPageHeader pages={verenigingSegments} />
      <div className="mt-12 grid grid-cols-1 items-start gap-12 px-4 sm:grid-cols-[1fr_3fr] lg:px-16">
        <div className="flex justify-end h-full">
          <SideNavVereniging />
        </div>
        <div className="flex flex-col justify-center">{children}</div>
      </div>
    </main>
  );
}
