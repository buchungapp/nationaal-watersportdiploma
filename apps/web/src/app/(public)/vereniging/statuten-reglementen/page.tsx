import { ArrowDownTrayIcon } from "@heroicons/react/24/solid";
import Link from "next/link";
import { createPageMetadata } from "~/lib/page-metadata";

export const generateMetadata = createPageMetadata({
  title: "Statuten en Reglementen",
  description:
    "Download de statuten van de vereniging Nationaal Watersportdiploma, met de doelstellingen, het bestuur en de besluitvorming.",
  path: "/vereniging/statuten-reglementen",
});
export default function Page() {
  return (
    <article className="prose max-w-prose">
      <div className="prose-lg">
        <p>
          Als vereniging hebben wij statuten opgesteld die de grondslag vormen
          voor onze organisatie. Hierin zijn onder andere de doelstellingen van
          de vereniging vastgelegd, de wijze van benoeming van bestuursleden en
          de wijze van besluitvorming.
        </p>
        <p>
          De statuten zijn vastgesteld op 24 januari 2024 en laatstelijk
          gewijzigd bij notariële akte van 3 december 2026. Je kunt ze hieronder
          downloaden.
        </p>
      </div>

      <div className="not-prose flex w-full justify-center sm:justify-start">
        <Link
          href="/20261203-statuten-nationaal-watersportdiploma.pdf"
          target="_blank"
          className="flex w-fit text-sm items-center gap-2 transition-colors rounded-full bg-branding-light hover:bg-branding-dark px-3.5 py-1.5 text-white"
        >
          <ArrowDownTrayIcon className="size-4" strokeWidth={2} />
          Download Verenigingsstatuten
        </Link>
      </div>
    </article>
  );
}
