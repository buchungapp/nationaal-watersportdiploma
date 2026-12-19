// cspell:ignore rrweb
import type { CaptureResult } from "posthog-js";
import { describe, expect, it } from "vitest";
import { scrubAnalyticsEvent, withoutSensitiveQuery } from "./analytics-url";
import { posthogClientConfig } from "./posthog-client";

const SIGNED_QUERY = new URLSearchParams({
  response_type: "code",
  client_id: "abc",
  state: "s1",
  redirect_uri: "https://partner.example/cb",
  scope: "certificates:read",
  code_challenge: "ch",
  code_challenge_method: "S256",
  exp: "1",
  sig: "xyz",
}).toString();
const CONNECT = `https://www.example.nl/koppelen?${SIGNED_QUERY}`;
const LOGIN = `https://www.example.nl/login?${new URLSearchParams({ next: `/koppelen?${SIGNED_QUERY}` })}`;
const CERTIFICATE =
  "https://www.example.nl/diploma/0b0e6b5e-7f6a-4c43-9d3e-1f9f4c1d2a3b/?nummer=1234567890&datum=20240601";

describe("withoutSensitiveQuery", () => {
  it("removes the query of /koppelen, /login and /diploma pages", () => {
    expect(withoutSensitiveQuery(CONNECT)).toBe(
      "https://www.example.nl/koppelen",
    );
    expect(withoutSensitiveQuery(LOGIN)).toBe("https://www.example.nl/login");
    expect(withoutSensitiveQuery(CERTIFICATE)).toBe(
      "https://www.example.nl/diploma/0b0e6b5e-7f6a-4c43-9d3e-1f9f4c1d2a3b/",
    );
    expect(
      withoutSensitiveQuery(
        "https://www.example.nl/diploma?nummer=1234567890&datum=20240601",
      ),
    ).toBe("https://www.example.nl/diploma");
  });

  it("handles paths, trailing slashes and fragments", () => {
    expect(withoutSensitiveQuery(`/koppelen?${SIGNED_QUERY}`)).toBe(
      "/koppelen",
    );
    expect(withoutSensitiveQuery(`/koppelen/?${SIGNED_QUERY}`)).toBe(
      "/koppelen/",
    );
    expect(withoutSensitiveQuery("/login#next=/koppelen")).toBe("/login");
    expect(withoutSensitiveQuery("http://localhost:3000/login?next=%2F")).toBe(
      "http://localhost:3000/login",
    );
  });

  it("keeps other addresses and strings as they are", () => {
    for (const value of [
      "https://www.example.nl/locatie/zeilschool?tab=cursisten",
      "https://www.example.nl/koppelen",
      "https://www.example.nl/koppelen-uitleg?x=1",
      "https://www.example.nl/diplomalijn?x=1",
      "https://www.example.nl/inloggen?next=/",
      "$direct",
      "koppelen?state=1",
      "",
    ]) {
      expect(withoutSensitiveQuery(value)).toBe(value);
    }
  });
});

describe("scrubAnalyticsEvent", () => {
  it("scrubs PostHog's automatic properties, $set and $set_once", () => {
    const timestamp = new Date();
    const event = {
      uuid: "u",
      event: "$autocapture",
      timestamp,
      properties: {
        $current_url: CONNECT,
        $referrer: LOGIN,
        $pathname: "/koppelen",
        $host: "www.example.nl",
        $session_entry_url: LOGIN,
        $elements: [
          {
            tag_name: "a",
            attr__href: `/login?${new URLSearchParams({ next: "/koppelen" })}`,
          },
        ],
        $screen_height: 800,
        token: "phc_project",
      },
      $set: { $current_url: CERTIFICATE },
      $set_once: {
        $initial_current_url: CONNECT,
        $initial_referrer: LOGIN,
      },
    };

    const scrubbed = scrubAnalyticsEvent(event);

    expect(scrubbed).toEqual({
      uuid: "u",
      event: "$autocapture",
      timestamp,
      properties: {
        $current_url: "https://www.example.nl/koppelen",
        $referrer: "https://www.example.nl/login",
        $pathname: "/koppelen",
        $host: "www.example.nl",
        $session_entry_url: "https://www.example.nl/login",
        $elements: [{ tag_name: "a", attr__href: "/login" }],
        $screen_height: 800,
        token: "phc_project",
      },
      $set: {
        $current_url:
          "https://www.example.nl/diploma/0b0e6b5e-7f6a-4c43-9d3e-1f9f4c1d2a3b/",
      },
      $set_once: {
        $initial_current_url: "https://www.example.nl/koppelen",
        $initial_referrer: "https://www.example.nl/login",
      },
    });
    expect(scrubbed.timestamp).toBe(timestamp);
    // The input is not changed.
    expect(event.properties.$current_url).toBe(CONNECT);
  });

  it("scrubs page and network addresses in session replay snapshots", () => {
    const meta = { type: 4, data: { href: CONNECT, width: 1, height: 1 } };
    const network = {
      type: 6,
      data: {
        plugin: "rrweb/network@1",
        payload: {
          requests: [
            { name: `${CONNECT}&_rsc=1`, initiatorType: "fetch" },
            { name: "https://www.example.nl/api/x?y=1" },
          ],
        },
      },
    };
    const event = {
      uuid: "u",
      event: "$snapshot",
      properties: {
        $snapshot_data: [meta, network, { type: 5, data: { href: LOGIN } }],
      },
    };

    expect(scrubAnalyticsEvent(event).properties.$snapshot_data).toEqual([
      {
        type: 4,
        data: { href: "https://www.example.nl/koppelen", width: 1, height: 1 },
      },
      {
        type: 6,
        data: {
          plugin: "rrweb/network@1",
          payload: {
            requests: [
              {
                name: "https://www.example.nl/koppelen",
                initiatorType: "fetch",
              },
              { name: "https://www.example.nl/api/x?y=1" },
            ],
          },
        },
      },
      { type: 5, data: { href: "https://www.example.nl/login" } },
    ]);
  });

  it("returns an event without such addresses unchanged", () => {
    const event = {
      event: "$pageview",
      properties: { $current_url: "https://www.example.nl/" },
    };
    expect(scrubAnalyticsEvent(event)).toBe(event);
  });
});

describe("posthogClientConfig", () => {
  it("scrubs every event in before_send", () => {
    const { before_send } = posthogClientConfig();
    const event = {
      uuid: "u",
      event: "$pageview",
      properties: { $current_url: CONNECT },
    } as unknown as CaptureResult;
    expect(before_send(event)?.properties.$current_url).toBe(
      "https://www.example.nl/koppelen",
    );
    expect(before_send(null)).toBe(null);
  });

  it("keeps session replay events readable for before_send", () => {
    expect(posthogClientConfig().session_recording).toEqual({
      compress_events: false,
    });
  });
});
