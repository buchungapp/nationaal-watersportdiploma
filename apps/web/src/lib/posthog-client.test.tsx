// cspell:ignore unstub
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { posthogClientConfig } from "./posthog-client";

// The real SDK in jsdom: what it stores in this browser and what it sends,
// the flags request included, which never passes `before_send`.

const TOKEN = "phc_test";
const PERSISTENCE_NAME = `ph_${TOKEN}_posthog`;
const SECRET = "geheim";

const SIGNED_QUERY = new URLSearchParams({
  response_type: "code",
  client_id: "abc",
  redirect_uri: "https://partner.example/cb",
  sig: SECRET,
}).toString();
const CONNECT_PATH = `/koppelen?${SIGNED_QUERY}`;
const LOGIN = `http://localhost:3000/login?${new URLSearchParams({ next: CONNECT_PATH })}`;

type SentRequest = { url: string; body: string; cookie: string };

let sent: SentRequest[] = [];
let instanceCount = 0;

// The SDK picks up `fetch` when its module loads, so the recorder is in
// place before the first import and stays for the whole file.
vi.stubGlobal(
  "fetch",
  vi.fn(async (url: string | URL, init?: RequestInit) => {
    sent.push({
      url: String(url),
      body: typeof init?.body === "string" ? init.body : "",
      cookie: document.cookie,
    });
    return new Response("{}", { status: 200 });
  }),
);

afterAll(() => {
  vi.unstubAllGlobals();
});

async function initPostHog() {
  const { PostHog } = await import("posthog-js");
  instanceCount += 1;
  return new PostHog().init(
    TOKEN,
    {
      ...posthogClientConfig(),
      // Plain request bodies, so the test can read them; what is sent is
      // the same.
      disable_compression: true,
      request_batching: false,
    },
    `test${instanceCount}`,
  );
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 50));
}

beforeEach(() => {
  sent = [];
  localStorage.clear();
  sessionStorage.clear();
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0]?.trim();
    if (name) {
      // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; this is how the SDK writes its cookie too.
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    }
  }
  window.history.replaceState(null, "", CONNECT_PATH);
  Object.defineProperty(document, "referrer", {
    value: LOGIN,
    configurable: true,
  });
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("posthogClientConfig in the SDK", () => {
  it("stores no first address, and sends none, the flags request included", async () => {
    const posthog = await initPostHog();
    posthog.capture("$pageview");
    posthog.reloadFeatureFlags();
    await settle();

    expect(sent.some(({ url }) => url.includes("/flags"))).toBe(true);
    expect(sent.some(({ url }) => url.includes("/e/"))).toBe(true);
    for (const request of sent) {
      expect(request.url).not.toContain(SECRET);
      expect(request.body).not.toContain(SECRET);
      expect(request.cookie).not.toContain(SECRET);
    }
    expect(posthog.get_property("$initial_person_info")).toBeUndefined();
  });

  it("removes a first address an earlier version stored, before it is sent", async () => {
    const stored = {
      $initial_person_info: {
        r: LOGIN,
        u: `http://localhost:3000${CONNECT_PATH}`,
      },
      $initial_referrer_info: {
        $referrer: LOGIN,
        $referring_domain: "localhost",
      },
    };
    localStorage.setItem(PERSISTENCE_NAME, JSON.stringify(stored));
    // biome-ignore lint/suspicious/noDocumentCookie: the SDK's own cookie, written as the SDK writes it.
    document.cookie = `${PERSISTENCE_NAME}=${encodeURIComponent(JSON.stringify(stored))}; path=/`;

    const posthog = await initPostHog();
    posthog.reloadFeatureFlags();
    await settle();

    expect(sent.some(({ url }) => url.includes("/flags"))).toBe(true);
    for (const request of sent) {
      expect(request.body).not.toContain(SECRET);
      expect(request.cookie).not.toContain(SECRET);
    }
    expect(posthog.get_property("$initial_person_info")).toBeUndefined();
    expect(posthog.get_property("$initial_referrer_info")).toBeUndefined();
  });
});
