"use client";

// A client component on purpose. Headless UI's DataInteractive passes its props
// on to its child, which must be an element made in the browser: when a server
// component rendered the `next/link` child, the Next.js 16.5 dev server failed
// every full page load with "Passing props on Fragment".
import * as Headless from "@headlessui/react";
import NextLink, { type LinkProps } from "next/link";
import React from "react";

export const Link = React.forwardRef(function Link(
  props: LinkProps & React.ComponentPropsWithoutRef<"a">,
  ref: React.ForwardedRef<HTMLAnchorElement>,
) {
  return (
    <Headless.DataInteractive>
      <NextLink {...props} ref={ref} />
    </Headless.DataInteractive>
  );
});
