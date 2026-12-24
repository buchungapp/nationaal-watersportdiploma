import Link from "next/link";
import { createPageMetadata } from "~/lib/page-metadata";

export const generateMetadata = createPageMetadata({
  title: "Secretariaat",
  description:
    "Het secretariaat is het eerste aanspreekpunt van het Nationaal Watersportdiploma voor instructeurs, leden, consumenten, pers en relaties.",
  path: "/vereniging/secretariaat",
});

export default function Page() {
  return (
    <article className="prose max-w-prose">
      <div className="prose-lg">
        <p>
          Het secretariaat van het Nationaal Watersportdiploma vervult de
          centrale rol in de communicatie en operationele uitvoering. Het is het
          primaire aanspreekpunt voor instructeurs, leden, aspirant-leden,
          leveranciers, consumenten, pers en overige relaties.
        </p>
        <p>
          Het secretariaat werkt onder toezicht van het bestuur en wordt
          momenteel gerund door Maurits Misana. Voor contact met het
          secretariaat kijk je op de <Link href="/contact">contactpagina</Link>.
        </p>
      </div>
    </article>
  );
}
