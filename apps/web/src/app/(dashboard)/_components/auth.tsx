"use client";

import { useRouter } from "next/navigation";
import type { PropsWithChildren } from "react";
import { toast } from "sonner";
import { authClient } from "~/lib/auth/client";
import { DropdownItem } from "./dropdown";

export function LogOutDropdownItem({ children }: PropsWithChildren) {
  const router = useRouter();

  async function logOut() {
    let failed: boolean;
    try {
      failed = Boolean((await authClient.signOut()).error);
    } catch {
      // No answer at all, for instance no connection.
      failed = true;
    }

    if (failed) {
      toast.error("Er is iets misgegaan bij het afmelden.");
      return;
    }

    router.push("/");
    router.refresh();
  }

  return <DropdownItem onClick={() => void logOut()}>{children}</DropdownItem>;
}
