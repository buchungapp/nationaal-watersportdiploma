export interface ProvinceGroupLocation {
  id: string;
  name: string | null;
  city?: string;
  province?: string;
  websiteUrl?: string | null;
}

export interface ProvinceLocationGroup {
  province: string;
  locations: Array<{
    id: string;
    name: string;
    city?: string;
    websiteUrl?: string | null;
  }>;
}

const FALLBACK_PROVINCE = "Overige locaties";

export function groupLocationsByProvince(
  locations: ProvinceGroupLocation[],
): ProvinceLocationGroup[] {
  const grouped = new Map<string, ProvinceLocationGroup["locations"]>();

  for (const location of locations) {
    if (!location.name) continue;
    const province = location.province?.trim() || FALLBACK_PROVINCE;
    const list = grouped.get(province) ?? [];
    list.push({
      id: location.id,
      name: location.name,
      city: location.city,
      websiteUrl: location.websiteUrl,
    });
    grouped.set(province, list);
  }

  return Array.from(grouped.entries())
    .sort(([provinceA], [provinceB]) => {
      if (provinceA === FALLBACK_PROVINCE) return 1;
      if (provinceB === FALLBACK_PROVINCE) return -1;
      return provinceA.localeCompare(provinceB, "nl");
    })
    .map(([province, provinceLocations]) => ({
      province,
      locations: provinceLocations.sort((a, b) =>
        a.name.localeCompare(b.name, "nl"),
      ),
    }));
}

export interface VaarlocatieFaqItem {
  id: string;
  question: string;
  answer: string;
  links: Array<{ href: string; label: string }>;
}

export const VAARLOCATIES_FAQ_ITEMS: VaarlocatieFaqItem[] = [
  {
    id: "nwd-erkende-vaarlocatie",
    question: "Wat maakt een zeilschool een NWD-erkende vaarlocatie?",
    answer:
      "Een NWD-erkende vaarlocatie is een commerciële zeil- of vaarschool die lid is van Vereniging Nationaal Watersportdiploma (KvK 92327249). De locatie werkt met de door het Koninklijk Nederlands Watersportverbond erkende NWD-diplomalijn en voldoet aan het NWD-kwaliteitskader voor veiligheid op het water, sociale veiligheid (VOG, gedragscode en vertrouwenspersoon), onderhouden materiaal, verzekeringen, accommodatie en gekwalificeerde KSS-instructeurs.",
    links: [
      {
        href: "/vaarlocaties/kwaliteitsgarantie",
        label: "Bekijk de kwaliteitsgarantie",
      },
      { href: "/erkenningen", label: "Meer over erkenningen" },
    ],
  },
  {
    id: "verschil-nwd-cwo-zeilschool",
    question: "Waarin verschilt een NWD-zeilschool van een CWO-zeilschool?",
    answer:
      "Sinds 1 januari 2026 erkent het Watersportverbond de NWD-eigenvaardigheidslijn als landelijke standaard: via het NWD bij commerciële vaarscholen en via de Watersport Academy bij verenigingen en Scouting. Stichting CWO is een zelfstandig opleidingssysteem waarvan de samenwerking met het Watersportverbond is beëindigd. NWD werkt modulair met vier niveaus per vaartuig en drie leeftijdscategorieën, en stelt daarnaast brede kwaliteitseisen aan de hele vaarlocatie.",
    links: [
      { href: "/erkenningen", label: "Overzicht van erkenningen" },
      {
        href: "/help/artikel/nwd-of-cwo-wat-is-het-beste-voor-jou",
        label: "NWD vs CWO",
      },
    ],
  },
  {
    id: "welke-diplomas",
    question: "Welke diploma's kun je halen bij een NWD-zeilschool?",
    answer:
      "Bij een NWD-zeilschool kun je consumentendiploma's halen op niveaus NWD 1 t/m 4 in zes disciplines: zwaardboot 1-mans, zwaardboot 2-mans, kielboot, catamaran, windsurfen en jachtzeilen, verdeeld over Jeugd (6–12 jaar), Jongeren (10–14 jaar) en (Jong)volwassenen (vanaf 14 jaar). Daarnaast bieden aangesloten locaties KSS-instructeursopleidingen (niveau 1 t/m 5) en eigenvaardigheid op NWD A, B en C aan. Het aanbod verschilt per vaarlocatie.",
    links: [
      { href: "/diplomalijn/consument", label: "Consumentenlijn" },
      {
        href: "/help/artikel/zeildiploma-voor-kinderen",
        label: "Zeildiploma voor kinderen",
      },
      { href: "/diplomalijn/instructeur", label: "Instructeurslijn" },
    ],
  },
  {
    id: "kind-cwo-diploma",
    question: "Wat als mijn kind al een CWO-diploma heeft?",
    answer:
      "Eerder behaalde CWO-diploma's behouden hun waarde als bewijs van wat je kind al kan. Bij een NWD-zeilschool kijkt de instructeur samen met jullie naar het huidige niveau en de overgangsregeling, zodat je kind op het passende NWD-niveau en met de juiste modules verder kan leren zonder opnieuw te hoeven beginnen.",
    links: [
      {
        href: "/diplomalijn/consument/overgang-cwo",
        label: "Overgangsregeling CWO naar NWD",
      },
      {
        href: "/help/artikel/zeildiploma-voor-kinderen",
        label: "Gids voor ouders",
      },
    ],
  },
];

export function buildVaarlocatiesFaqJsonLd(
  items: Pick<
    VaarlocatieFaqItem,
    "question" | "answer"
  >[] = VAARLOCATIES_FAQ_ITEMS,
) {
  return {
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };
}
