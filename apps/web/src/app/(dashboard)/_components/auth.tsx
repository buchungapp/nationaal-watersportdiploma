"use client";

import { useRouter } from "next/navigation";
import type { PropsWithChildren } from "react";
import { toast } from "sonner";
import { authClient } from "~/lib/auth/client";
import { DropdownItem } from "./dropdown";

export function LogOutDropdownItem({ children }: PropsWithChildren) {
  const router = useRouter();

  async function logOut() {
    const { error } = await authClient.signOut();

    if (error) {
      toast.error("Er is iets misgegaan bij het afmelden.");
      return;
    }

    router.push("/");
    router.refresh();
  }

  return <DropdownItem onClick={() => void logOut()}>{children}</DropdownItem>;
}
