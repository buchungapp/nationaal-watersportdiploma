/**
 * Fixed values of API v1. Each one is defined here and nowhere else; the
 * reason for each value sits next to it. See section 4 of
 * docs/designs/public-api-and-oauth-provider.md.
 */

/**
 * The OAuth issuer. Better Auth serves its endpoints under `/api/auth` by
 * default, and the login cookies live on `www`, so the authorize endpoint (and
 * with it the issuer) must be on `www` too. Permanent once the first partner
 * has credentials.
 */
export const ISSUER = "https://www.nationaalwatersportdiploma.nl/api/auth";

/**
 * Where an app obtains a token with the client credentials grant. The path is
 * the OAuth provider's token endpoint below the issuer.
 */
export const TOKEN_URL = `${ISSUER}/oauth2/token`;

/**
 * The API's own host. A host rewrite sends it to the same deployment as `www`,
 * so the API has an address of its own that can move without changing paths.
 */
export const API_ORIGIN = "https://api.nationaalwatersportdiploma.nl";

/** Base address of every v1 operation. */
export const API_BASE_URL = `${API_ORIGIN}/v1`;

/**
 * The token audience: the value apps send as `resource` when they request a
 * token. It is the API origin, so a token for another resource is refused.
 */
export const AUDIENCE = API_ORIGIN;

/**
 * The documentation site. It is for developers only, hence the name: the help
 * centre for sailors and locations lives on the main site.
 */
export const DOCS_BASE_URL = "https://developers.nationaalwatersportdiploma.nl";

/**
 * The page with one heading per error code. Each heading's anchor is the code
 * itself, so `docUrl` in an error links straight to its explanation.
 */
export const ERRORS_DOC_URL = `${DOCS_BASE_URL}/docs/api/errors`;

/**
 * The request header that names the connection, as Stripe does with
 * `Stripe-Account`: one app token serves all of the app's connections.
 */
export const CONNECTION_HEADER = "NWD-Connection";

/** The request id header; echoed on every response. */
export const REQUEST_ID_HEADER = "X-Request-Id";

/**
 * A caller's request id is kept when it is 1 to 128 characters of `[\w.-]`:
 * long enough for any uuid or trace id, short and plain enough to log safely.
 * Otherwise the server makes a new uuid.
 */
export const REQUEST_ID_PATTERN = /^[\w.-]{1,128}$/;

/** Read the issued certificates of the connected location. From #505. */
export const SCOPE_CERTIFICATES_READ = "certificates:read";

/**
 * Also read the holder's name, date of birth and the certificate number. From
 * #505. A separate scope because these are personal data, often of a minor.
 */
export const SCOPE_CERTIFICATE_HOLDERS_READ = "certificate_holders:read";

/**
 * An access token is valid for one hour (3600 seconds): Better Auth's
 * default, and the default at Stripe Apps and Mollie. An app requests a new
 * one with the client credentials grant when it expires.
 */
export const ACCESS_TOKEN_LIFETIME_SECONDS = 3600;

/**
 * An authorization code is valid for 10 minutes (600 seconds) and works once:
 * the maximum RFC 6749 section 4.1.2 recommends, and the OAuth provider's
 * default. The app's server exchanges it at once, so this only has to cover
 * a slow network.
 */
export const AUTHORIZATION_CODE_LIFETIME_SECONDS = 600;

/**
 * The signed connect request (the query the authorize endpoint sends to the
 * connect page) is valid for 10 minutes from the moment the app sends the
 * administrator to NWD. It must outlive a login by email code on the way: a
 * login code is valid for five minutes, and finding the email takes some of
 * that. The OAuth provider has one setting for both lifetimes (its
 * `codeExpiresIn`), so this is the code's lifetime.
 */
export const CONNECT_REQUEST_LIFETIME_SECONDS =
  AUTHORIZATION_CODE_LIFETIME_SECONDS;

/**
 * The connect page's address, `/koppelen?` and the signed connect request, is
 * at most 4,096 characters. On the way through the login it travels
 * percent-encoded in the login page's own address, up to three times as long,
 * and Vercel refuses a URL over 14 KB
 * (https://vercel.com/docs/errors/URL_TOO_LONG): 12,288 characters leaves
 * room for the rest of that address. An authorization request too long for
 * this limit is refused with `invalid_request` before the administrator is
 * sent anywhere.
 */
export const CONNECT_PAGE_PATH_MAX_LENGTH = 4096;

/**
 * Both rate limits count requests in fixed windows of one minute, so a limit
 * reads as "requests a minute" and `X-RateLimit-Reset` is at most 60 seconds.
 */
export const RATE_LIMIT_WINDOW_SECONDS = 60;

/**
 * Rate limit per connection: 60 requests a minute. 6,000 certificates a
 * minute at the largest page; a large school issues about 1,000 a season.
 */
export const RATE_LIMIT_PER_CONNECTION = 60;

/**
 * Rate limit per app: 600 requests a minute, across all its connections. Ten
 * connections at full rate at once; a nightly sync of 50 schools is about 500
 * requests. It exists so requests with a wrong connection id cannot reach the
 * database without a limit.
 */
export const RATE_LIMIT_PER_APP = 600;

/** A page without `limit` holds 20 items, so a request without parameters stays small. */
export const PAGE_LIMIT_DEFAULT = 20;

/** The largest page: 100 items, which is Stripe's maximum too. */
export const PAGE_LIMIT_MAX = 100;

/** The smallest page. A page of zero items could never advance the cursor. */
export const PAGE_LIMIT_MIN = 1;

/** A cursor is at most 4,096 characters. Guards the URL; a real cursor is about 150. */
export const CURSOR_MAX_LENGTH = 4096;

/** The cursor format version, so the format can change without misreading old cursors. */
export const CURSOR_VERSION = 1;

/** An error carries at most 20 details. Bounds the response to a malformed request. */
export const ERROR_DETAILS_MAX = 20;

/** Each detail message is at most 200 characters. Bounds the response to a malformed request. */
export const ERROR_DETAIL_MESSAGE_MAX = 200;

/**
 * The OpenAPI document may be cached for five minutes: it changes only with a
 * deployment, and five minutes keeps a new release visible quickly.
 */
export const OPENAPI_CACHE_CONTROL = "public, max-age=300";

/** Every other response is private to the caller and must not be stored. */
export const PRIVATE_CACHE_CONTROL = "private, no-store";
