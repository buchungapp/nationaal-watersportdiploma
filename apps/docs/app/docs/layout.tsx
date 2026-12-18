import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { ReactNode } from "react";
import { source } from "@/lib/source";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <DocsLayout
      tree={source.getPageTree()}
      nav={{
        url: "/docs",
        title: (
          <>
            <img
              src="/logo/light.svg"
              alt="Nationaal Watersportdiploma"
              width={149}
              height={24}
              className="h-5 w-auto dark:hidden"
            />
            <img
              src="/logo/dark.svg"
              alt="Nationaal Watersportdiploma"
              width={149}
              height={24}
              className="hidden h-5 w-auto dark:block"
            />
          </>
        ),
      }}
      githubUrl="https://github.com/buchungapp/nationaal-watersportdiploma"
      links={[
        {
          text: "Community",
          url: "https://discord.gg/RBTCNNt9bm",
          external: true,
        },
        {
          text: "Dashboard",
          url: "https://www.nationaalwatersportdiploma.nl/login",
          external: true,
        },
        { text: "Support", url: "/docs/support" },
      ]}
    >
      {children}
    </DocsLayout>
  );
}
