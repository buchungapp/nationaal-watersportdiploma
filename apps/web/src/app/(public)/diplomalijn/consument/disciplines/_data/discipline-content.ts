export interface ConsumerDisciplineContent {
  handle: string;
  metaDescription: string;
  overviewHeading: string;
  overview: string;
  typicalVesselsLabel: string;
  typicalVessels: string;
  audience: string;
  showKidsGuideLink: boolean;
}

export const CONSUMER_DISCIPLINE_CONTENT: Record<
  string,
  ConsumerDisciplineContent
> = {
  "zwaardboot-1-mans": {
    handle: "zwaardboot-1-mans",
    metaDescription:
      "Leren zeilen in een 1-mans zwaardboot (NWD 1 t/m 4): van Optimist en RS Tera tot Laser/ILCA en RS Aero. Bekijk cursussen, niveaus en vaarlocaties.",
    overviewHeading: "Wat is zwaardboot 1-mans?",
    overview:
      "Een 1-mans zwaardboot is een lichte, open zeilboot zonder vaste ballastkiel maar met een beweegbaar zwaard. Je vaart solo en bedient zelf het roer, de schoot en het zwaard, terwijl je met je eigen lichaamsgewicht de boot in balans houdt.",
    typicalVesselsLabel: "Typische vaartuigen",
    typicalVessels:
      "Optimist (vooral voor jeugd), RS Tera, Laser/ILCA, RS Aero en Europe.",
    audience:
      "Geschikt voor Jeugd (6–12 jaar), Jongeren (10–14 jaar) en (Jong)volwassenen (vanaf 14 jaar) die zelfstandig willen leren zeilen met directe feedback van de boot. De instructeur begeleidt vanaf een begeleidingsboot of de wal.",
    showKidsGuideLink: true,
  },
  "zwaardboot-2-mans": {
    handle: "zwaardboot-2-mans",
    metaDescription:
      "Leren zeilen in een 2-mans zwaardboot (NWD 1 t/m 4): samen zeilen in o.a. RS Feva, 420, RS Quest of Laser Bahia. Bekijk de NWD-cursussen en niveaus.",
    overviewHeading: "Wat is zwaardboot 2-mans?",
    overview:
      "Een 2-mans zwaardboot is een lichte, open zeilboot die je samen als stuurman en bemanning vaart. Met grootzeil, fok en op hogere niveaus ook gennaker of trapeze draait deze discipline om goede samenwerking, balans en communicatie.",
    typicalVesselsLabel: "Typische vaartuigen",
    typicalVessels:
      "RS Feva (jeugd/instap), 420, RS Quest, Laser Bahia en 29er.",
    audience:
      "Geschikt voor Jeugd (6–12 jaar), Jongeren (10–14 jaar) en (Jong)volwassenen (vanaf 14 jaar) die graag samen zeilen en taken willen verdelen. De instructeur begeleidt vanaf een begeleidingsboot of de wal.",
    showKidsGuideLink: true,
  },
  kielboot: {
    handle: "kielboot",
    metaDescription:
      "Leren zeilen in een kielboot (NWD 1 t/m 4): stabiel zeilen met instructeur aan boord in o.a. Polyvalk, Randmeer, Tirion 21 of Centaur. Bekijk cursussen en niveaus.",
    overviewHeading: "Wat is een kielboot?",
    overview:
      "Een kielboot is een open zeilboot met een vaste ballastkiel onder de romp, waardoor de boot onder normale omstandigheden niet kan omslaan. De boot is stabiel en vergevingsgezind en de instructeur vaart met je mee aan boord.",
    typicalVesselsLabel: "Typische vaartuigen",
    typicalVessels: "Polyvalk (Valk), Randmeer, Tirion 21, Centaur en Yngling.",
    audience:
      "Geschikt voor Jeugd (6–12 jaar), Jongeren (10–14 jaar), gezinnen en (Jong)volwassenen (vanaf 14 jaar) die rustig en grotendeels droog willen leren zeilen, dagtochten willen maken of een stevige basis zoeken richting jachtzeilen.",
    showKidsGuideLink: true,
  },
  catamaran: {
    handle: "catamaran",
    metaDescription:
      "Leren catamaranzeilen (NWD 1 t/m 4): snel zeilen op twee rompen met o.a. Topaz 14/16, RS CAT 16, Nacra of Hobie Cat. Bekijk de NWD-cursussen en niveaus.",
    overviewHeading: "Wat is catamaranzeilen?",
    overview:
      "Een catamaran heeft twee rompen met daartussen een trampoline en combineert weinig waterweerstand met veel zeiloppervlak. Dat zorgt voor hoge snelheden, eigen manoeuvreertechnieken en — op hogere niveaus — varen in de trapeze.",
    typicalVesselsLabel: "Typische vaartuigen",
    typicalVessels:
      "Topaz 14/16, RS CAT 16, Nacra 15/17, Hobie Cat en Formula 18.",
    audience:
      "Geschikt voor Jongeren (10–14 jaar) en (Jong)volwassenen (vanaf 14 jaar) die houden van snelheid, actie en een fysiek actieve manier van samen zeilen. Bij sommige vaarlocaties zijn er ook instapmogelijkheden voor oudere jeugd.",
    showKidsGuideLink: true,
  },
  windsurfen: {
    handle: "windsurfen",
    metaDescription:
      "Leren windsurfen (NWD 1 t/m 4): sturen met zeil en balans op stabiele beginnersboards tot freeride- en slalomboards. Bekijk cursussen en niveaus.",
    overviewHeading: "Wat is windsurfen?",
    overview:
      "Bij windsurfen sta je op een surfplank (board) met een zeil dat via een gewricht is bevestigd. Omdat er geen roer is, stuur je volledig door het zeil te kantelen en je lichaamsgewicht te verplaatsen.",
    typicalVesselsLabel: "Typisch materiaal",
    typicalVessels:
      "Stabiele, brede beginnersboards tot freeride- en slalomboards, gecombineerd met verschillende zeilmaten die passen bij lengte, niveau en windkracht.",
    audience:
      "Geschikt voor Jeugd (6–12 jaar), Jongeren (10–14 jaar) en (Jong)volwassenen (vanaf 14 jaar) die zoeken naar een individuele, atletische watersport op het water.",
    showKidsGuideLink: true,
  },
  jachtzeilen: {
    handle: "jachtzeilen",
    metaDescription:
      "Leren jachtzeilen (NWD 1 t/m 4: Opstapper, Bemanningslid, Dagschipper en Schipper) op kajuitzeiljachten voor binnenwater, kustwater en zee.",
    overviewHeading: "Wat is jachtzeilen?",
    overview:
      "Bij jachtzeilen vaar je met een bemanning op een kajuitzeiljacht met vaste kiel, motor en navigatie-apparatuur. Naast zeiltechniek leer je onder meer motorvaren, aanleggen, weerkunde en navigatie op binnenwater, kustwater of zee.",
    typicalVesselsLabel: "Typische vaartuigen",
    typicalVessels:
      "Kajuitzeiljachten in uiteenlopende formaten, van kleinere jachten (circa 6–9 meter) tot grotere schepen (10 meter en langer), ingedeeld op lengte en CE-categorie.",
    audience:
      "Geschikt voor (Jong)volwassenen (vanaf 14 jaar) die willen doorgroeien van opstapper en bemanningslid naar zelfstandig (dag)schipper, bijvoorbeeld om meerdaagse tochten te maken of zelf een jacht te varen of charteren.",
    showKidsGuideLink: false,
  },
};

export function getConsumerDisciplineContent(
  handle: string,
): ConsumerDisciplineContent | undefined {
  return CONSUMER_DISCIPLINE_CONTENT[handle];
}
