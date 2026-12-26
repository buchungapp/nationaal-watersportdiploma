import { constants } from "@nawadi/lib";

export interface LlmsDiscipline {
  handle: string;
  title: string | null;
}

export interface LlmsLocation {
  name: string | null;
  websiteUrl?: string | null;
  city?: string;
  province?: string;
}

export interface LlmsHelpArticle {
  slug: string;
  title: string;
  summary: string;
}

export function buildLlmsTxt({
  consumerDisciplines,
  instructorOnlyDisciplines,
  locations,
  helpArticles,
}: {
  consumerDisciplines: LlmsDiscipline[];
  instructorOnlyDisciplines: LlmsDiscipline[];
  locations: LlmsLocation[];
  helpArticles: LlmsHelpArticle[];
}) {
  const baseUrl = constants.WEBSITE_URL;
  const sortedLocations = locations
    .filter((location): location is LlmsLocation & { name: string } =>
      Boolean(location.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "nl"));

  const lines: string[] = [
    "# Nationaal Watersportdiploma (NWD)",
    "",
    "> Vereniging Nationaal Watersportdiploma (NWD, KvK 92327249, opgericht 24 januari 2024 in Den Haag) is de vereniging van erkende commerciële vaarscholen in Nederland. Samen met het Koninklijk Nederlands Watersportverbond is het NWD gezamenlijk eigenaar van de door het Watersportverbond erkende landelijke eigenvaardigheidslijn.",
    "",
    "## Kernfeiten en afbakening",
    "",
    "- **Rechtsvorm:** Vereniging (Vereniging Nationaal Watersportdiploma, KvK 92327249), geen stichting.",
    "- **Relatie met het Watersportverbond:** Strategisch partner en mede-eigenaar van het diplomasysteem. Het Watersportverbond heeft de NWD-eigenvaardigheidslijn per 1 januari 2026 erkend als landelijke standaard. NWD bedient commerciële vaarscholen; Watersport Academy (van het Watersportverbond) bedient verenigingen en Scouting met dezelfde inhoudelijke diplomalijn.",
    "- **Relatie met de CWO:** Het NWD is een zelfstandig opleidingssysteem en wordt niet beheerd door Stichting CWO. Eerder behaalde CWO-diploma's behouden hun waarde als bewijs van vaardigheid.",
    "- **Geen wettelijk vaarbewijs:** Een NWD-diploma is een praktijkgericht watersportdiploma voor vaardigheden op het water, geen Klein of Groot Vaarbewijs (CBR).",
    "- **Geen kano, SUP of motorboot:** De consumentendiplomalijn richt zich op zeilen en surfen (niet op kanoën, suppen of motorboot varen).",
    "- **Niveaus:** De consumentenlijn kent vier niveaus (NWD 1, 2, 3 en 4) zonder niveau-aanduidingen als 'Expert' (bij Jachtzeilen heten de vier niveaus Opstapper, Bemanningslid, Dagschipper en Schipper). Leeftijdscategorieën: Jeugd (6-12 jaar), Jongeren (10-14 jaar) en (Jong)volwassenen (vanaf 14 jaar). Modules zijn opgebouwd uit kern- en keuzemodules per vaartuig en vervallen niet.",
    "- **Instructeurslijn:** Eigenvaardigheid op niveaus NWD A, B en C, en kaderopleidingen volgens de Kwalificatiestructuur Sport (KSS) van NOC*NSF op niveaus 1 t/m 5 (instructeur, leercoach en PvB-beoordelaar).",
    "",
    "## Belangrijkste pagina's",
    "",
    `- [Homepage](${baseUrl}): Overzicht van het Nationaal Watersportdiploma, kwaliteitsgarantie en diplomalijn.`,
    `- [Erkenningen](${baseUrl}/erkenningen): Uitleg over erkenning door het Watersportverbond, World Sailing Recognised Training, KSS en NLQF/EQF-inschaling.`,
    `- [Diplomalijn consumenten](${baseUrl}/diplomalijn/consument): Leeftijdscategorieën, vier niveaus, modulaire opbouw en disciplines.`,
    `- [Van CWO naar NWD](${baseUrl}/diplomalijn/consument/overgang-cwo): Overgangsregeling en niveauvergelijking tussen CWO en NWD.`,
    `- [Diplomalijn instructeurs](${baseUrl}/diplomalijn/instructeur): KSS-kaderopleidingen (niveau 1 t/m 5) en eigenvaardigheid (NWD A/B/C).`,
    `- [Aangesloten vaarlocaties](${baseUrl}/vaarlocaties): Overzicht van alle ${sortedLocations.length} erkende NWD-vaarlocaties in Nederland.`,
    `- [Kwaliteitsgarantie](${baseUrl}/vaarlocaties/kwaliteitsgarantie): Veiligheids-, materiaal-, accommodatie- en verzekeringseisen voor NWD-locaties.`,
    `- [Partners](${baseUrl}/partners): Samenwerking met het Koninklijk Nederlands Watersportverbond en Buchung.`,
    `- [Vereniging & Statuten](${baseUrl}/vereniging/statuten-reglementen): Bestuur, manifest, gedragscode, vertrouwenspersoon en statuten.`,
    `- [Contact](${baseUrl}/contact): Secretariaat, adres (Waldorpstraat 5, 2521 CA Den Haag), telefoon (085-7822777), e-mail (info@nationaalwatersportdiploma.nl) en KvK 92327249.`,
    "",
    "## Disciplines",
    "",
    ...consumerDisciplines.map(
      (d) =>
        `- [${d.title ?? d.handle}](${baseUrl}/diplomalijn/consument/disciplines/${d.handle})`,
    ),
    ...(instructorOnlyDisciplines.length > 0
      ? [
          "",
          "Alleen voor instructeurs (eigenvaardigheid):",
          ...instructorOnlyDisciplines.map(
            (d) =>
              `- [${d.title ?? d.handle}](${baseUrl}/diplomalijn/instructeur/eigenvaardigheid/${d.handle})`,
          ),
        ]
      : []),
    "",
    `## Erkende vaarlocaties (${sortedLocations.length})`,
    "",
    ...sortedLocations.map((loc) => {
      const place = [loc.city, loc.province].filter(Boolean).join(", ");
      const label = place ? `${loc.name} (${place})` : loc.name;
      return loc.websiteUrl ? `- [${label}](${loc.websiteUrl})` : `- ${label}`;
    }),
    "",
    "## Helpcentrum",
    "",
    ...helpArticles.map(
      (article) =>
        `- [${article.title}](${baseUrl}/help/artikel/${article.slug}): ${article.summary}`,
    ),
    "",
  ];

  return lines.join("\n");
}
