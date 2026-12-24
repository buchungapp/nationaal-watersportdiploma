import {
  findKwalificatieprofiel,
  type KwalificatieprofielId,
} from "./kwalificatieprofielen";

export function getKwalificatieprofielPageMeta(
  profielId: KwalificatieprofielId,
) {
  const profiel = findKwalificatieprofiel(profielId);
  if (!profiel) {
    throw new Error(`Unknown kwalificatieprofiel id: ${profielId}`);
  }

  return {
    title: `${profiel.title} (${profiel.level})`,
    description: profiel.subtitle,
    order: profiel.order,
  };
}

export const I1_PAGE = getKwalificatieprofielPageMeta("I1");
export const I2_PAGE = getKwalificatieprofielPageMeta("I2");
export const I3_PAGE = getKwalificatieprofielPageMeta("I3");
export const I4_PAGE = getKwalificatieprofielPageMeta("I4");
export const I5_PAGE = getKwalificatieprofielPageMeta("I5");
export const L4_PAGE = getKwalificatieprofielPageMeta("L4");
export const L5_PAGE = getKwalificatieprofielPageMeta("L5");
export const B4_PAGE = getKwalificatieprofielPageMeta("B4");
export const B5_PAGE = getKwalificatieprofielPageMeta("B5");

/**
 * Descriptions for search results. The subtitle on the page is too short to
 * tell the levels apart there.
 */
export const KWALIFICATIEPROFIEL_DESCRIPTIONS: Record<
  KwalificatieprofielId,
  string
> = {
  I1: "Wal/Waterhulp 1 assisteert bij de begeleiding van sporters en de zorg voor materiaal en omgeving. Bekijk de instapeisen, PvB's en bevoegdheden.",
  I2: "Instructeur 2 is het eerste niveau waarop je zelf lesgeeft, onder supervisie van een Instructeur 3. Bekijk de instapeisen, PvB's en bevoegdheden.",
  I3: "Instructeur 3 geeft zelfstandig les, stuurt Instructeurs 2 aan en neemt vaardigheidstoetsen af. Bekijk de instapeisen, PvB's en bevoegdheden.",
  I4: "Instructeur 4 traint de eigenvaardigheid van Instructeurs 3 in opleiding en toetst die. Bekijk de instapeisen, PvB's en bevoegdheden.",
  I5: "Instructeur 5 is het hoogste instructeursniveau en traint Instructeurs 4 in opleiding. Bekijk de instapeisen, PvB's en bevoegdheden.",
  L4: "Leercoach 4 leidt op de eigen locatie Instructeurs 1 tot en met 3 op. Bekijk de instapeisen, PvB's en bevoegdheden.",
  L5: "Leercoach 5 is eindverantwoordelijk voor de kaderopleidingen op de opleidingslocatie. Bekijk de instapeisen, PvB's en bevoegdheden.",
  B4: "PvB-beoordelaar 4 neemt op de eigen locatie PvB's af voor Instructeurs 1, 2 en 3. Bekijk de instapeisen, PvB's en bevoegdheden.",
  B5: "PvB-beoordelaar 5 neemt namens het NWD als externe beoordelaar PvB's af op niveau 4. Bekijk de instapeisen, PvB's en bevoegdheden.",
};
