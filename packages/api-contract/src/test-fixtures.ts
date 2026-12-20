// Sample payloads shared by the tests. Not exported from the package.
import { SCOPE_CERTIFICATES_READ } from "./constants.ts";

export const certificateId = "0b7f8a46-2f0c-4b8e-9d1a-3c5e7f9a1b2c";
export const holderId = "6a1d3e5f-7b9c-4d2e-8f1a-2b3c4d5e6f70";
export const locationId = "9e8d7c6b-5a49-4382-a716-1504f3e2d1c0";
export const connectionId = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

const base = {
  id: certificateId,
  curriculumId: "00000000-0000-4000-8000-000000000010",
  moduleIds: [],
  issuedAt: "2026-05-01T09:30:00.123456Z",
  title: "Zwaardboot 1-mans Basis",
  location: { id: locationId, handle: "jachthaven", name: "Jachthaven" },
  course: { handle: "zwaardboot-1-mans", title: "Zwaardboot 1-mans" },
  discipline: { handle: "zwaardboot", title: "Zwaardboot" },
  gearType: { handle: "optimist", title: "Optimist" },
  degree: { handle: "basis", title: "Basis", rank: 1 },
  categories: [
    {
      type: { handle: "leeftijdscategorie", title: "Leeftijdscategorie" },
      handle: "jeugd",
      title: "Jeugd",
    },
    {
      type: { handle: "vaarwater", title: "Vaarwater" },
      handle: "zee",
      title: "Zee",
    },
  ],
};

export const certificateWithHolder = {
  ...base,
  holder: {
    id: holderId,
    firstName: "Sanne",
    lastNamePrefix: "van der",
    lastName: "Berg",
    dateOfBirth: "2014-03-09",
  },
  number: "AB12CD34EF",
};

export const certificateWithoutHolder = {
  ...base,
  holder: { id: holderId },
};

export const connection = {
  id: connectionId,
  location: { id: locationId, handle: "jachthaven", name: "Jachthaven" },
  scopes: [SCOPE_CERTIFICATES_READ],
  connectedAt: "2026-04-01T08:00:00.000000Z",
};
