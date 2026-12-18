// Templates are plain `.ts` with `createElement` instead of JSX. The package
// exports its source, so every package that imports it type-checks these
// files with its own compiler options; JSX would force a `jsx` setting (and
// one runtime) on all of them.
import { createElement as h } from "react";
import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "react-email";

export interface OtpCodeEmailProps {
  otp: string;
  expiresInMinutes: number;
}

export function otpCodeSubject({ otp }: Pick<OtpCodeEmailProps, "otp">) {
  return `Je NWD-inlogcode: ${otp}`;
}

// cspell:ignore Segoe Menlo Consolas
const colors = {
  text: "#0f172a",
  muted: "#475569",
  subtle: "#64748b",
  border: "#e2e8f0",
  codeBackground: "#f8fafc",
};

const fontFamily =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

export function OtpCodeEmail({ otp, expiresInMinutes }: OtpCodeEmailProps) {
  return h(
    Html,
    { lang: "nl" },
    h(Head, null),
    h(Preview, null, otpCodeSubject({ otp })),
    h(
      Body,
      { style: { backgroundColor: "#ffffff", fontFamily, margin: 0 } },
      h(
        Container,
        {
          style: { maxWidth: "480px", margin: "0 auto", padding: "32px 24px" },
        },
        h(
          Heading,
          {
            as: "h1",
            style: { fontSize: "22px", fontWeight: 600, color: colors.text },
          },
          "Inloggen bij het Nationaal Watersportdiploma",
        ),
        h(
          Text,
          {
            style: {
              fontSize: "15px",
              lineHeight: "24px",
              color: colors.muted,
            },
          },
          `Gebruik deze code om in te loggen. De code is ${expiresInMinutes} minuten geldig.`,
        ),
        h(
          Section,
          {
            style: {
              margin: "24px 0",
              padding: "24px",
              textAlign: "center",
              backgroundColor: colors.codeBackground,
              border: `1px solid ${colors.border}`,
              borderRadius: "8px",
            },
          },
          h(
            Text,
            {
              style: {
                margin: 0,
                fontFamily: "ui-monospace, Menlo, Consolas, monospace",
                fontSize: "28px",
                fontWeight: 700,
                letterSpacing: "0.4em",
                color: colors.text,
              },
            },
            otp,
          ),
        ),
        h(
          Text,
          {
            style: {
              fontSize: "13px",
              lineHeight: "20px",
              color: colors.subtle,
            },
          },
          "Heb je deze code niet aangevraagd? Dan kun je deze e-mail negeren. Deel de code met niemand.",
        ),
        h(Hr, { style: { margin: "24px 0", borderColor: colors.border } }),
        h(
          Text,
          {
            style: {
              fontSize: "12px",
              lineHeight: "20px",
              color: colors.subtle,
            },
          },
          "Nationaal Watersportdiploma · nationaalwatersportdiploma.nl",
        ),
      ),
    ),
  );
}

// Sample values for the React Email preview server.
OtpCodeEmail.PreviewProps = {
  otp: "123456",
  expiresInMinutes: 5,
} satisfies OtpCodeEmailProps;

export default OtpCodeEmail;
