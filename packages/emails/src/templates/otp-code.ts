// Templates are plain `.ts` with `createElement` instead of JSX. The package
// exports its source, so every package that imports it type-checks these
// files with its own compiler options; JSX would force a `jsx` setting (and
// one runtime) on all of them.
import { createElement as h } from "react";
import {
  Body,
  Column,
  Container,
  Head,
  Heading,
  Html,
  Img,
  Preview,
  Row,
  Section,
  Text,
} from "react-email";

export interface OtpCodeEmailProps {
  otp: string;
  expiresInMinutes: number;
}

export function otpCodeSubject({ otp }: Pick<OtpCodeEmailProps, "otp">) {
  return `Je NWD-pincode: ${otp}`;
}

// cspell:ignore Segoe Menlo Consolas
// Served by the public site from apps/web/public/email at twice display size.
const logoUrl = "https://www.nationaalwatersportdiploma.nl/email/logo.png";
const logoSize = 56;
const maxWidth = "520px";
const gutter = "24px";
const colors = {
  blue: "#0047ab",
  line: "#c5daf4",
  white: "#ffffff",
  ink: "#0f172a",
  muted: "#475569",
  ice: "#f7faff",
};

const fontFamily =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

export function OtpCodeEmail({ otp, expiresInMinutes }: OtpCodeEmailProps) {
  const duration =
    expiresInMinutes === 1 ? "1 minuut" : `${expiresInMinutes} minuten`;

  return h(
    Html,
    { lang: "nl" },
    h(Head, null),
    h(Preview, null, otpCodeSubject({ otp })),
    h(
      Body,
      { style: { backgroundColor: colors.ice, fontFamily, margin: 0 } },
      h(
        Container,
        { style: { maxWidth, margin: "0 auto" } },
        h(
          Row,
          null,
          h(
            Column,
            { style: { padding: `32px ${gutter}` } },
            h(
              Heading,
              {
                as: "h1",
                style: {
                  margin: "0 0 20px",
                  fontSize: "24px",
                  lineHeight: "32px",
                  color: colors.blue,
                },
              },
              // The login screens call the code a "pincode"; the email uses the same word.
              "Je eenmalige pincode",
            ),
            // Keep the code next to its label for readers and mail apps.
            h(
              Section,
              {
                style: {
                  backgroundColor: colors.white,
                  border: `1px solid ${colors.line}`,
                  borderRadius: "8px",
                },
              },
              h(
                Text,
                {
                  style: {
                    margin: "20px 0",
                    textAlign: "center",
                    fontFamily: 'Menlo, Consolas, "Courier New", monospace',
                    // Keep all six digits on one line even at a 360px viewport.
                    fontSize: "40px",
                    lineHeight: "52px",
                    letterSpacing: "0.16em",
                    fontWeight: 700,
                    color: colors.ink,
                  },
                },
                otp,
              ),
            ),
            h(
              Text,
              {
                style: {
                  margin: "16px 0 0",
                  fontSize: "16px",
                  lineHeight: "24px",
                  color: colors.muted,
                },
              },
              "Vul deze code in om in te loggen.",
              h("br"),
              `De code is ${duration} geldig.`,
            ),
            h(
              Text,
              {
                style: {
                  margin: "12px 0 0",
                  fontSize: "14px",
                  lineHeight: "22px",
                  color: colors.muted,
                },
              },
              h("strong", null, "Deel je code met niemand."),
              h("br"),
              "Heb je deze code niet aangevraagd?",
              h("br"),
              "Dan kun je deze e-mail negeren.",
            ),
          ),
        ),
        h(
          Row,
          null,
          h(
            Column,
            {
              width: logoSize,
              style: { padding: `0 0 24px ${gutter}`, color: colors.blue },
            },
            h(Img, {
              src: logoUrl,
              alt: "NWD",
              width: logoSize,
              height: logoSize,
            }),
          ),
          h(
            Column,
            {
              width: 150,
              style: {
                padding: "0 12px 24px",
                fontSize: "15px",
                lineHeight: "18px",
                fontWeight: 700,
                color: colors.blue,
              },
            },
            "Nationaal",
            h("br"),
            "Watersportdiploma",
          ),
          h(
            Column,
            { style: { paddingBottom: "24px" } },
            // Echo the paired lines in the NWD slide footer without another image.
            h(Section, { style: { borderTop: `6px double ${colors.line}` } }),
          ),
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
