import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  SCOPE_CERTIFICATE_HOLDERS_READ,
  SCOPE_CERTIFICATES_READ,
} from "~/lib/api-scope-labels";
import { ConnectForm } from "./connect-form";

vi.mock("~/app/_actions/connect/connect-actions", () => ({
  approveConnectAction: vi.fn(),
  denyConnectAction: vi.fn(),
}));

it("explains the holder permission when reconnecting without certificate access", () => {
  render(
    <ConnectForm
      app={{ name: "Planner", vendorName: null }}
      email="admin@example.com"
      oauthQuery=""
      locations={[
        { id: "school", name: "School", liveScopes: [SCOPE_CERTIFICATES_READ] },
      ]}
      scopes={[SCOPE_CERTIFICATE_HOLDERS_READ]}
    />,
  );
  expect(screen.getByText(/^Erbij:/)).toHaveTextContent(
    "diplomanummer, naam en geboortedatum van de diplomahouder inzien (alleen met toegang tot diploma's)",
  );
  expect(screen.getByText(/^Vervalt:/)).toHaveTextContent(
    "uitgegeven diploma's en behaalde modules inzien",
  );
  expect(screen.getByText(/de volledige NWD-diplomalijn/)).toHaveTextContent(
    "De app kan geen diploma's of gegevens van diplomahouders inzien.",
  );
});
