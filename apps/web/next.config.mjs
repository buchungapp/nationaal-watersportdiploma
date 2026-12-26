import nextMDX from "@next/mdx";
import { withPostHogConfig } from "@posthog/nextjs-config";

const cspHeader = `
    default-src 'self';
    script-src 'self' 'unsafe-eval' 'unsafe-inline' blob: https://cdn.usefathom.com https://maps.googleapis.com https://vercel.live https://www.gstatic.com https://www.instagram.com;
    style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://vercel.live;
    img-src 'self' blob: data: https://*.mux.com https://*.googleapis.com https://*.gstatic.com https://vercel.live https://vercel.com https://cdn.usefathom.com https://service.nwd.nl https://*.cdninstagram.com https://*.fbcdn.net 127.0.0.1:* localhost:*;
    font-src 'self' data: https://fonts.googleapis.com https://fonts.gstatic.com https://vercel.live https://assets.vercel.com;
    connect-src 'self' 
        https://cdn.usefathom.com
        https://*.fastly.mux.com
        https://*.mux.com
        https://*.googleapis.com
        https://*.gstatic.com
        wss://ws-us3.pusher.com
        https://vercel.live
        https://service.nwd.nl
        https://www.instagram.com
        https://*.instagram.com;
    media-src 'self' blob: https://*.mux.com https://service.nwd.nl https://*.cdninstagram.com https://*.fbcdn.net;
    object-src 'none';
    base-uri 'self';
    form-action 'self';
    frame-src https://vercel.live https://www.youtube-nocookie.com https://www.instagram.com;
    frame-ancestors 'none';
    upgrade-insecure-requests;
    report-to csp-endpoint;
`;

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Configure `pageExtensions` to include MDX files
  pageExtensions: ["js", "jsx", "mdx", "ts", "tsx"],
  experimental: {
    mdxRs: true,
    serverActions: {
      bodySizeLimit: "6mb",
    },

    useCache: true,
  },
  serverExternalPackages: [
    "require-in-the-middle",
    "import-in-the-middle",
    "@opentelemetry/auto-instrumentations-node",
    "@opentelemetry/instrumentation",
    "@opentelemetry/sdk-node",
    "@vercel/otel",
    "flexsearch",
    "pdfkit",
    "svg-to-pdfkit",
    "@signpdf/placeholder-pdfkit",
    "@signpdf/signer-p12",
    "@signpdf/signpdf",
  ],
  outputFileTracingIncludes: {
    "/api/export/certificate/pdf/**/*": [
      "./src/assets/fonts/**/*",
      "./src/assets/certificates/**/*",
    ],
    "/api/og": ["./src/assets/fonts/**/*"],
    "/": ["./src/app/(public)/**/*.mdx"],
    "/llms.txt": ["./src/app/(public)/help/artikel/_content/**/*.mdx"],
  },
  images: {
    remotePatterns: [
      {
        protocol: "http",
        hostname: "127.0.0.1",
      },
      {
        protocol: "https",
        hostname: "kfwvxetvsoujgiighiqx.supabase.co",
      },
      {
        protocol: "https",
        hostname: "service.nwd.nl",
      },
    ],
  },
  transpilePackages: [
    "next-mdx-remote",
    "@nawadi/core",
    "@nawadi/db",
    "@nawadi/lib",
  ],
  async redirects() {
    return [
      {
        source: "/images/landschap/licenties-helpartikel.png",
        destination: "/erkenningen",
        permanent: true,
      },
      {
        source: "/faq-consument",
        destination: "/actueel/RLjvQDiv-lancering-nationaal-watersportdiploma",
        permanent: true,
      },
      {
        source: "/20240124-statuten-nationaal-watersportdiploma.pdf",
        destination: "/vereniging/statuten-reglementen",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/overgang-cwo",
        destination: "/erkenningen",
        permanent: true,
      },
      {
        source: "/vereniging/tarieven",
        destination: "/vereniging/tarieven-en-declaraties",
        permanent: true,
      },
      {
        source: "/faq-instructeur",
        destination:
          "/actueel/3yHwZSTf-een-nieuw-tijdperk-voor-jou-als-instructeur-met-het-nwd",
        permanent: true,
      },
      // {
      //   source: "/help/artikel/nwd-of-cwo-wat-is-het-beste-voor-jou",
      //   destination: "/help/artikel/nwd-vervangt-cwo-als-nationale-standaard",
      //   permanent: true,
      // },
      {
        source: "/de-nieuwe-standaard",
        destination:
          "/help/artikel/watersportverbond-kiest-voor-het-nwd-wat-betekent-dit-voor-jou",
        permanent: true,
      },
      {
        source: "/cwo",
        destination:
          "/help/artikel/watersportverbond-kiest-voor-het-nwd-wat-betekent-dit-voor-jou",
        permanent: true,
      },
      {
        source: "/CWO",
        destination:
          "/help/artikel/watersportverbond-kiest-voor-het-nwd-wat-betekent-dit-voor-jou",
        permanent: true,
      },
      {
        source: "/helpcentrum/:path*",
        destination: "/help/:path*",
        permanent: true,
      },
      {
        source: "/video-waddenzee",
        destination:
          "/actueel/Yo6fTAV9-even-helemaal-weg-een-dag-meezeilen-op-de-waddenzee",
        permanent: true,
      },
      {
        source: "/videowaddenzee",
        destination:
          "/actueel/Yo6fTAV9-even-helemaal-weg-een-dag-meezeilen-op-de-waddenzee",
        permanent: true,
      },
      {
        source: "/video-wad",
        destination:
          "/actueel/Yo6fTAV9-even-helemaal-weg-een-dag-meezeilen-op-de-waddenzee",
        permanent: true,
      },
      {
        source: "/video-zeilkamp",
        destination:
          "/actueel/vN3kR8pW-meevaren-op-zeilkamp-de-leukste-week-van-het-jaar",
        permanent: true,
      },
      {
        source: "/videozeilkamp",
        destination:
          "/actueel/vN3kR8pW-meevaren-op-zeilkamp-de-leukste-week-van-het-jaar",
        permanent: true,
      },
      {
        source: "/meevaren-op-zeilkamp",
        destination:
          "/actueel/vN3kR8pW-meevaren-op-zeilkamp-de-leukste-week-van-het-jaar",
        permanent: true,
      },
      {
        source: "/zeilkamp",
        destination: "https://www.youtube.com/watch?v=Z4rPlsm5vGg",
        permanent: false,
      },
      {
        source: "/aansluiten",
        destination: "/voor-vaarlocaties",
        permanent: true,
      },
      {
        source: "/aansluiting",
        destination: "/voor-vaarlocaties",
        permanent: true,
      },
      {
        source: "/vaarlocaties/kwaliteitseisen",
        destination: "/vaarlocaties/kwaliteitsgarantie",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/vrijstellingen",
        destination: "/diplomalijn/instructeur/instructiegroepen",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/begrippenlijst",
        destination: "/diplomalijn/instructeur/veelgestelde-vragen#begrippen",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/vergelijken",
        destination: "/diplomalijn/instructeur",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        has: [{ type: "query", key: "profiel", value: "I1" }],
        destination: "/diplomalijn/instructeur/niveau-1",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        has: [{ type: "query", key: "profiel", value: "I2" }],
        destination: "/diplomalijn/instructeur/niveau-2",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        has: [{ type: "query", key: "profiel", value: "I3" }],
        destination: "/diplomalijn/instructeur/niveau-3",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        has: [{ type: "query", key: "profiel", value: "I4" }],
        destination: "/diplomalijn/instructeur/niveau-4",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        has: [{ type: "query", key: "profiel", value: "I5" }],
        destination: "/diplomalijn/instructeur/niveau-5",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        has: [{ type: "query", key: "profiel", value: "L4" }],
        destination: "/diplomalijn/instructeur/leercoach/niveau-4",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        has: [{ type: "query", key: "profiel", value: "L5" }],
        destination: "/diplomalijn/instructeur/leercoach/niveau-5",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        has: [{ type: "query", key: "profiel", value: "B4" }],
        destination: "/diplomalijn/instructeur/pvb-beoordelaar/niveau-4",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        has: [{ type: "query", key: "profiel", value: "B5" }],
        destination: "/diplomalijn/instructeur/pvb-beoordelaar/niveau-5",
        permanent: true,
      },
      {
        source: "/diplomalijn/instructeur/kwalificatieprofielen",
        destination: "/diplomalijn/instructeur/didactiek",
        permanent: true,
      },
      {
        source: "/veiligheid-kwaliteit-plezier",
        destination: "/vaarlocaties/kwaliteitsgarantie",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    // The API host (`API_ORIGIN` in @nawadi/api-contract) is served by this
    // deployment. `beforeFiles` rewrites run before every page, route and
    // static file, `/api/auth` included, so on that host nothing of the main
    // site can answer. Next evaluates every beforeFiles rewrite in turn
    // against the path the previous one produced, so the two sources are
    // disjoint and neither destination matches the other source:
    // 1. every path except `/v1` and `/v1/...` goes to a route that answers
    //    the API's enveloped 404 (also `/api/v1/...` typed on that host);
    // 2. `/v1/...` goes to the API's mount at `/api/v1/...`.
    // The host value is a regular expression matched against the whole host
    // name without its port. On any other host neither rule applies, and the
    // API's transport refuses requests that did not arrive on its host.
    const apiHost = [
      { type: "host", value: "api\\.nationaalwatersportdiploma\\.nl" },
    ];
    return {
      beforeFiles: [
        {
          source: "/:path((?!v1(?:/|$)).*)",
          has: apiHost,
          destination: "/api/api-host-fallback",
        },
        {
          source: "/v1/:path*",
          has: apiHost,
          destination: "/api/v1/:path*",
        },
      ],
      afterFiles: [
        {
          source: "/ingest/static/:path*",
          destination: "https://eu-assets.i.posthog.com/static/:path*",
        },
        {
          source: "/ingest/:path*",
          destination: "https://eu.i.posthog.com/:path*",
        },
      ],
    };
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: cspHeader.replace(/\n/g, ""),
          },
          {
            key: "Reporting-Endpoints",
            value:
              'csp-endpoint="https://www.nationaalwatersportdiploma.nl/api/csp-report"',
          },
        ],
      },
    ];
  },
  webpack: (config, _context) => {
    /** Uncomment to enable WhyDidYouRender */
    // injectWhyDidYouRender(config, context);

    config.resolve.alias.canvas = false;
    return config;
  },
};

const withMDX = nextMDX({
  extension: /\.mdx?$/,
  options: {
    remarkPlugins: [["remark-gfm", {}]],
    rehypePlugins: [],
  },
});

export default withPostHogConfig(withMDX(nextConfig), {
  personalApiKey: process.env.POSTHOG_API_KEY,
  host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
  // v1.9+ renamed `envId` → `projectId`; accept either env var for a
  // graceful Vercel rollout (old env var still wins on fresh deploys
  // until POSTHOG_PROJECT_ID is set).
  projectId: process.env.POSTHOG_PROJECT_ID ?? process.env.POSTHOG_ENV_ID,
  sourcemaps: {
    // Upload sourcemaps at build time so PostHog's Error Tracking
    // symbolicates stack frames back to real file paths + line
    // numbers instead of the minified `chunks/_4ca4fe68._.js:158`
    // references that make prod errors hostile to diagnose.
    //
    // `deleteAfterUpload` defaults to true — maps are uploaded to
    // PostHog then deleted from the deployed bundle, so end users
    // never fetch them from our domain. If we ever want external
    // contributors to debug prod via devtools, flip that to false
    // in a follow-up (low risk given the repo is open source, but
    // no reason to ship the extra bytes by default).
    //
    // Plugin ≥ 1.9.0 handles both webpack and Turbopack builds (Next
    // ≥ 15.4.1 required; we're on 16.x). Server-side stack frames in
    // `/_next/server/chunks/**` now get symbolicated too — the bug that
    // originally showed up as `chunks/ssr/_30fa50cb._.js:158:99644` was
    // a server render error with no source map coverage.
    enabled: true,
  },
});
