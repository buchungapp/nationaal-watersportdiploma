import { render } from "@react-email/render";
import {
  OtpCodeEmail,
  type OtpCodeEmailProps,
  otpCodeSubject,
} from "./templates/otp-code.ts";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export async function renderOtpCodeEmail(
  props: OtpCodeEmailProps,
): Promise<RenderedEmail> {
  const element = OtpCodeEmail(props);
  const [html, text] = await Promise.all([
    render(element),
    render(element, { plainText: true }),
  ]);

  return { subject: otpCodeSubject(props), html, text };
}
