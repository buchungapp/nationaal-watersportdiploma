// cspell:ignore Aread Fexample Cexample
import { CONNECT_PAGE_PATH_MAX_LENGTH } from "@nawadi/api-contract/constants";
import { describe, expect, it } from "vitest";
import { safeNextPath } from "./next-path";

describe("safeNextPath", () => {
  it.each([
    ["/profiel", "/profiel"],
    ["/", "/"],
    ["/secretariaat/personen?page=2", "/secretariaat/personen?page=2"],
    [
      "/koppelen?client_id=abc&scope=certificates%3Aread&sig=x%2By%2F",
      "/koppelen?client_id=abc&scope=certificates%3Aread&sig=x%2By%2F",
    ],
    ["/profiel#diplomas", "/profiel#diplomas"],
    ["/pad/met%20spatie", "/pad/met%20spatie"],
    // A partner's state in the query may hold any encoded byte.
    ["/koppelen?state=a%5Cb%0A%2F%2Fc", "/koppelen?state=a%5Cb%0A%2F%2Fc"],
    ["/account?tab=x", "/account?tab=x"],
    ["/koppelen?client_id=a&state=b%2Fc", "/koppelen?client_id=a&state=b%2Fc"],
  ])("accepts the local path %j", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    // Not a string, or empty
    [undefined],
    [null],
    [["/profiel"]],
    [""],
    // Absolute and protocol-relative URLs
    ["https://example.com"],
    ["http://example.com/profiel"],
    ["//example.com"],
    ["//example.com/profiel"],
    ["///example.com"],
    ["/\\example.com"],
    ["\\\\example.com"],
    ["/profiel\\..\\..\\example.com"],
    // Other schemes and relative paths
    ["javascript:alert(1)"],
    ["data:text/html,hi"],
    ["profiel"],
    ["./profiel"],
    ["example.com"],
    // Control characters (a tab or newline is dropped by the URL parser,
    // which would turn "/\t/example.com" into "//example.com")
    ["/\t/example.com"],
    ["/\n/example.com"],
    ["/profiel\r\nSet-Cookie: x=1"],
    ["/profiel\u0000"],
    ["/profiel\u007f"],
    // Encoded variants
    ["/%2Fexample.com"],
    ["/%2F%2Fexample.com"],
    ["/%5Cexample.com"],
    ["/%09/example.com"],
    ["%2F%2Fexample.com"],
    ["/%E0%A4%A"],
    // Dot segments the URL parser normalises to "//host"
    ["/.//example.com"],
    ["/..//example.com"],
    ["/./\\example.com"],
    ["/a/..//example.com"],
    ["/%2e//example.com"],
    ["/%2E%2E//example.com"],
    ["/.//example.com?next=/profiel"],
    ["/..//example.com?a=b"],
    ["/./\\example.com?a=b"],
    ["/a/..//example.com?a=b"],
    ["/%2e//example.com?a=b"],
    ["/%2E%2E//example.com?a=b#x"],
    // Any other path the parser rewrites
    ["/profiel/../secretariaat"],
    ["/./profiel"],
    // Too long
    [`/${"a".repeat(CONNECT_PAGE_PATH_MAX_LENGTH)}`],
  ])("rejects %j", (input) => {
    expect(safeNextPath(input)).toBeNull();
  });

  it("keeps a connect page address of the longest length the OAuth provider sends", () => {
    const prefix = "/koppelen?state=";
    const path = `${prefix}${"s".repeat(CONNECT_PAGE_PATH_MAX_LENGTH - prefix.length)}`;
    expect(path).toHaveLength(CONNECT_PAGE_PATH_MAX_LENGTH);
    expect(safeNextPath(path)).toBe(path);
  });
});
