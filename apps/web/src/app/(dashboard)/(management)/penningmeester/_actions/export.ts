"use server";
import { z } from "zod";
import { financialReportActionClient } from "~/app/_actions/safe-action";
import dayjs from "~/lib/dayjs";
import {
  createExportData,
  exportDataToBlob,
  exportFileName,
} from "~/lib/export";
import {
  listCertificateCountsByLocation,
  listCertificateDetailByLocation,
} from "../_components/queries";

// Inclusive Amsterdam calendar dates. Strict format here is defense in depth;
// amsterdamPeriodToUtcBounds also strict-validates (rejecting rolled-over dates
// like 2026-02-31) before any query runs.
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Verwacht datumformaat YYYY-MM-DD");

const exportSchema = z.object({
  from: dateSchema,
  to: dateSchema,
  kind: z.enum(["samenvatting", "detail"]),
  format: z.enum(["csv", "xlsx"]),
});

// The client checks the role before anything else; the queries below check it
// again, because a "use server" module's exports are independently callable.
export const exportPenningmeesterReportAction = financialReportActionClient
  .metadata({ name: "export-penningmeester-report" })
  .inputSchema(exportSchema)
  .action(async ({ parsedInput: { from, to, kind, format } }) => {
    let headers: string[];
    let rows: string[][];
    let sheetName: string;

    if (kind === "samenvatting") {
      const counts = await listCertificateCountsByLocation(from, to);
      headers = ["Locatie", "Handle", "Consument", "Instructeur", "Totaal"];
      rows = counts.map((c) => [
        c.locationName,
        c.locationHandle,
        String(c.consument),
        String(c.instructeur),
        String(c.totaal),
      ]);
      sheetName = "Samenvatting";
    } else {
      const detail = await listCertificateDetailByLocation(from, to);
      headers = ["Certificaat", "Locatie", "Handle", "Type", "Uitgegeven op"];
      rows = detail.map((d) => [
        d.handle,
        d.locationName,
        d.locationHandle,
        d.type,
        // Format as the Amsterdam-local issue date. issuedAt is a UTC instant;
        // showing it raw would dispute-bait around Amsterdam midnight.
        d.issuedAt
          ? dayjs(d.issuedAt).tz("Europe/Amsterdam").format("YYYY-MM-DD")
          : "",
      ]);
      sheetName = "Detail";
    }

    const data = await createExportData(
      headers,
      rows,
      format === "xlsx" ? { type: "xlsx", sheetName } : { type: "csv" },
    );

    return {
      data: exportDataToBlob(data, format),
      format,
      // exportFileName prepends an export timestamp (YYYY-MM-DDTHH:mm); the
      // period is encoded too, so the downloaded file is a self-identifying
      // billing snapshot.
      filename: exportFileName(
        format,
        `penningmeester-${kind}-${from}_tot_${to}`,
      ),
    };
  });
