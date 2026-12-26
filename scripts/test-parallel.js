#!/usr/bin/env node

// Runs the package tests side by side, each lane on a database of its own.
//
// `pnpm test` runs them one after the other because they share one database:
// some tests commit rows or take table locks. Here every lane gets a copy of
// the migrated database (https://www.postgresql.org/docs/15/manage-ag-templatedbs.html),
// so the lanes cannot see each other.
//
// Needs a disposable local database that is already migrated. Every lane runs
// to the end; the exit code is 1 when any of them failed.
//
// `--shard=1/2` runs every second lane, starting at the first. CI uses it to
// spread the lanes over two machines.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { Client } = createRequire(resolve(root, "packages/db/package.json"))(
  "pg",
);

const PGURI =
  process.env.PGURI ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PREFIX = "nawadi_test_";
const TEMPLATE = `${PREFIX}template`;

const { hostname, pathname } = new URL(PGURI);
if (!["127.0.0.1", "localhost", "[::1]"].includes(hostname)) {
  console.error(`Refusing to create test databases on ${hostname}.`);
  process.exit(1);
}
const source = decodeURIComponent(pathname.slice(1));

const nodeTest = (...args) => [
  "exec",
  "tsx",
  "--tsconfig",
  "../../tsconfig.source-runtime.json",
  "--test",
  "--test-concurrency=1",
  ...args,
  "./src/**/*.test.ts",
];
const shards = (filter, total) =>
  Array.from({ length: total }, (_, index) => ({
    name: `${filter.replace("@nawadi/", "")}_${index + 1}`,
    filter,
    args: nodeTest(`--test-shard=${index + 1}/${total}`),
  }));

// core and api hold nearly all of the time, so they are split further. The
// order matters for --shard: it alternates, so that both halves take as long.
const allLanes = [
  ...shards("@nawadi/core", 4),
  ...shards("@nawadi/api", 3),
  { name: "db", filter: "@nawadi/db", args: ["test"] },
  { name: "emails", filter: "@nawadi/emails", args: ["test"] },
  { name: "scripts", filter: "@nawadi/scripts", args: ["test"] },
  { name: "lib", filter: "@nawadi/lib", args: ["test"] },
  // The web app's one database test. The others run without a database.
  {
    name: "web",
    filter: "@nawadi/web",
    args: ["test:components", "src/lib/api-connect.db.test.tsx"],
  },
  { name: "api_contract", filter: "@nawadi/api-contract", args: ["test"] },
];

const { values: options } = parseArgs({
  options: { shard: { type: "string", default: "1/1" } },
});
const [, shard, shardCount] = (
  /^([1-9]\d*)\/([1-9]\d*)$/.exec(options.shard) ?? []
).map(Number);
if (!(shard <= shardCount && shardCount <= allLanes.length)) {
  console.error(`--shard=${options.shard} should look like --shard=1/2.`);
  process.exit(1);
}
const lanes = allLanes.filter((_, index) => index % shardCount === shard - 1);

const uriFor = (database, user) => {
  const uri = new URL(PGURI);
  uri.pathname = `/${database}`;
  if (user) uri.username = user;
  return uri.href;
};

async function createDatabases() {
  // supabase_admin: ending the background workers' sessions takes a superuser.
  const admin = new Client({
    connectionString: uriFor("template1", "supabase_admin"),
  });
  await admin.connect();
  try {
    // A database can only be copied while nobody is connected to it. The
    // image's background workers (pg_net, pg_cron, TimescaleDB) reconnect to
    // the source within a second, so copy it once, with retries, to a template
    // that accepts no connections, and copy that one for the lanes.
    for (let attempt = 1; ; attempt++) {
      await admin.query(`DROP DATABASE IF EXISTS ${TEMPLATE} WITH (FORCE)`);
      await admin.query(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1",
        [source],
      );
      try {
        await admin.query(
          `CREATE DATABASE ${TEMPLATE} TEMPLATE "${source}" ALLOW_CONNECTIONS false`,
        );
        break;
      } catch (error) {
        // 55006 object_in_use: a worker was back before the copy began.
        if (error.code !== "55006" || attempt === 10) throw error;
        await sleep(200);
      }
    }
    for (const { name } of lanes) {
      await admin.query(
        `DROP DATABASE IF EXISTS ${PREFIX}${name} WITH (FORCE)`,
      );
      await admin.query(
        `CREATE DATABASE ${PREFIX}${name} TEMPLATE ${TEMPLATE} OWNER postgres`,
      );
    }
  } finally {
    await admin.end();
  }
}

function run({ name, filter, args }) {
  const started = Date.now();
  const uri = uriFor(`${PREFIX}${name}`);
  const child = spawn("pnpm", ["--filter", filter, ...args], {
    cwd: root,
    env: { ...process.env, PGURI: uri, CERTIFICATE_EXPORT_TEST_PGURI: uri },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = [];
  child.stdout.on("data", (chunk) => output.push(chunk));
  child.stderr.on("data", (chunk) => output.push(chunk));
  return new Promise((done) => {
    child.on("error", (error) => {
      output.push(Buffer.from(`${error.stack}\n`));
      done({ name, code: 1, seconds: 0, output });
    });
    child.on("close", (code) => {
      const seconds = (Date.now() - started) / 1000;
      done({ name, code: code ?? 1, seconds, output });
    });
  });
}

await createDatabases();

const results = await Promise.all(
  lanes.map(async (lane) => {
    const result = await run(lane);
    const status = result.code === 0 ? "passed" : "FAILED";
    // ::group:: folds the lane's log on GitHub.
    process.stdout.write(
      `::group::${result.name} ${status} in ${result.seconds.toFixed(1)}s\n${Buffer.concat(result.output)}\n::endgroup::\n`,
    );
    return result;
  }),
);

const failed = results.filter((result) => result.code !== 0);
for (const { name } of failed) console.log(`::error::Test lane ${name} failed`);
process.exitCode = failed.length > 0 ? 1 : 0;
