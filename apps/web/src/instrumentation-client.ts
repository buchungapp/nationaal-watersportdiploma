import posthog from "posthog-js";
import { posthogClientConfig } from "./lib/posthog-client";
import { invariant } from "./utils/invariant";

invariant(process.env.NEXT_PUBLIC_POSTHOG_KEY, "Missing PostHog key");

posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY, posthogClientConfig());
