"use client";

import clsx from "clsx";
import { OTPInput } from "input-otp";
import { useRouter } from "next/navigation";
import { type PropsWithChildren, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { z } from "zod";
import { completeLoginAction } from "~/app/_actions/auth/complete-login-action";
import Spinner from "~/app/_components/spinner";
import { Button } from "~/app/(dashboard)/_components/button";
import { Field, Label } from "~/app/(dashboard)/_components/fieldset";
import { Input } from "~/app/(dashboard)/_components/input";
import { authClient } from "~/lib/auth/client";

// Both forms call Better Auth's HTTP endpoints from the browser, so every code
// request and sign-in passes its rate limiter.

export function SubmitButton({ children }: PropsWithChildren) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" color="blue" className="w-full" disabled={pending}>
      {pending ? <Spinner className="text-white" /> : children}
    </Button>
  );
}

type AuthClientError = { status: number; code?: string };

const TOO_MANY_REQUESTS =
  "Te veel pogingen. Probeer het over een minuut opnieuw.";
const SOMETHING_WENT_WRONG = "Er is iets misgegaan. Probeer het opnieuw.";

function loginErrorMessage(error: AuthClientError) {
  if (error.status === 429) {
    return TOO_MANY_REQUESTS;
  }

  if (error.status === 400) {
    return "Ongeldig e-mailadres";
  }

  return SOMETHING_WENT_WRONG;
}

export function EmailForm({
  next,
  ...formProps
}: { next?: string } & Exclude<React.ComponentProps<"form">, "action">) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function requestCode() {
    setErrorMessage(null);

    const parsed = z.string().trim().email().safeParse(email);
    if (!parsed.success) {
      setErrorMessage("Ongeldig e-mailadres");
      return;
    }

    const { error } = await authClient.emailOtp.sendVerificationOtp({
      email: parsed.data,
      type: "sign-in",
    });

    if (error) {
      setErrorMessage(loginErrorMessage(error));
      return;
    }

    const params = new URLSearchParams({ email: parsed.data });
    if (next) {
      params.set("next", next);
    }
    router.push(`/login/code?${params.toString()}`);
  }

  return (
    <form action={requestCode} {...formProps}>
      <Field>
        <Label>E-mailadres</Label>
        <Input
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>

      <div>
        <SubmitButton>Doorgaan</SubmitButton>

        <p className="mt-2.5 text-slate-400 text-sm text-center">
          We sturen een pincode naar je e-mailadres
        </p>
      </div>

      {errorMessage ? (
        <div className="font-mono text-red-500 text-xs">{errorMessage}</div>
      ) : null}
    </form>
  );
}

function FakeCaret() {
  return (
    <div className="absolute inset-0 flex justify-center items-center animate-caret-blink pointer-events-none">
      <div className="bg-black w-px h-6" />
    </div>
  );
}

function OTPInputWithPending({ children }: PropsWithChildren) {
  const { pending } = useFormStatus();
  return pending ? <Spinner className="text-black" /> : children;
}

function verifyErrorMessage(error: AuthClientError) {
  switch (error.code) {
    case "INVALID_OTP":
      return "Onjuiste pincode. Probeer het opnieuw.";
    case "OTP_EXPIRED":
      return "Deze pincode is verlopen. Vraag een nieuwe pincode aan.";
    case "TOO_MANY_ATTEMPTS":
      return "Te veel onjuiste pogingen. Vraag een nieuwe pincode aan.";
  }

  if (error.status === 429) {
    return TOO_MANY_REQUESTS;
  }

  return SOMETHING_WENT_WRONG;
}

export function OtpForm({
  email,
  next,
  ...formProps
}: { email: string; next?: string } & Exclude<
  React.ComponentProps<"form">,
  "action"
>) {
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function verifyCode(formData: FormData) {
    setErrorMessage(null);

    const otp = formData.get("otp");
    if (typeof otp !== "string" || !/^\d{6}$/.test(otp)) {
      setErrorMessage("Ongeldige OTP");
      return;
    }

    const { error } = await authClient.signIn.emailOtp({ email, otp });

    if (error) {
      setErrorMessage(verifyErrorMessage(error));
      return;
    }

    // Redirects on success; only a failure returns.
    const result = await completeLoginAction({ next });
    if (result?.serverError || result?.validationErrors) {
      setErrorMessage(SOMETHING_WENT_WRONG);
    }
  }

  return (
    <form ref={formRef} action={verifyCode} {...formProps}>
      <button type="submit" className="hidden" ref={submitButtonRef} />
      <OTPInputWithPending>
        <OTPInput
          maxLength={6}
          autoFocus
          name="otp"
          containerClassName={clsx([
            "group flex justify-between items-center has-disabled:opacity-30",
          ])}
          pushPasswordManagerStrategy="none"
          data-lpignore="true"
          data-1p-ignore="true"
          onComplete={() => {
            const formElement = formRef.current;

            if (!formElement) return; // Safeguard against null reference

            try {
              // Attempt to use requestSubmit if available
              if (typeof formElement.requestSubmit === "function") {
                formElement.requestSubmit();
              } else {
                // Fallback for older browsers
                submitButtonRef.current?.click();
              }
            } catch (error) {
              console.error("Form submission error:", error);
            }
          }}
          render={({ slots }) => (
            <>
              {slots.map(({ char, hasFakeCaret, isActive }, idx) => {
                return (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: intentional
                    key={idx}
                    className={clsx([
                      // Basic layout
                      "h-12 w-12 relative flex items-center justify-center appearance-none rounded-lg px-[calc(--spacing(3.5)-1px)] py-[calc(--spacing(2.5)-1px)] sm:px-[calc(--spacing(3)-1px)] sm:py-[calc(--spacing(1.5)-1px)]",

                      // Typography
                      "text-base/6 text-zinc-950 placeholder:text-zinc-500 dark:text-white",

                      // Border
                      "border border-zinc-950/10 data-hover:border-zinc-950/20 dark:border-white/10 dark:data-hover:border-white/20",

                      // Background color
                      "bg-transparent dark:bg-white/5",

                      // Hide default focus styles
                      "focus:outline-hidden",

                      //   Focus ring
                      isActive && "ring-inset ring-2 ring-blue-500",

                      // Invalid state
                      "data-invalid:border-red-500 data-invalid:data-hover:border-red-500 dark:data-invalid:border-red-500 dark:data-invalid:data-hover:border-red-500",

                      // Disabled state
                      "data-disabled:border-zinc-950/20 dark:data-hover:data-disabled:border-white/15 dark:data-disabled:border-white/15 dark:data-disabled:bg-white/[2.5%]",
                    ])}
                  >
                    {char}
                    {hasFakeCaret && <FakeCaret />}
                  </div>
                );
              })}
            </>
          )}
        />
      </OTPInputWithPending>

      {errorMessage ? (
        <div className="font-mono text-red-500 text-xs">{errorMessage}</div>
      ) : null}
    </form>
  );
}
