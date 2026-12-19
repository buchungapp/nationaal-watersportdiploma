// @vitest-environment node
//
// `getConnectViewer` against a real database: the locations of a location
// admin load while the media table holds a ready image (images get their URL
// from the storage client). Core runs for real inside a transaction that is
// rolled back; only the session and the request headers are mocked.
//
// Needs a disposable, migrated database in PGURI (the tests write and roll
// back). Without PGURI the suite is skipped.
//
// Run by vitest (`pnpm --filter @nawadi/web test:components`).
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  // nwd.ts checks these when it loads. Building an image URL needs no
  // running storage service.
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:9";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";
  process.env.REDIS_URL ??= "redis://127.0.0.1:9";
  return { getSession: vi.fn() };
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, delete: vi.fn() }),
}));
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));
vi.mock("~/lib/auth/server", () => ({ getSession: mocks.getSession }));
vi.mock("~/lib/posthog", () => ({
  default: { capture: vi.fn(), shutdown: vi.fn() },
}));

const hasDatabase = Boolean(process.env.PGURI);

describe.runIf(hasDatabase)("getConnectViewer on a database", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists the admin's locations by name when images exist", async () => {
    const { Location, User, useQuery, withTestTransaction } = await import(
      "@nawadi/core"
    );
    const { schema, uncontrolledSchema } = await import("@nawadi/db");
    const { getConnectViewer } = await import("./api-connect");

    await withTestTransaction(async () => {
      const query = useQuery();
      const suffix = crypto.randomUUID().slice(0, 8);

      const managed = await Location.create({
        handle: `koppelen-beheer-${suffix}`,
        name: "Koppelen Beheer",
      });
      const other = await Location.create({
        handle: `koppelen-ander-${suffix}`,
        name: "Koppelen Ander",
      });

      // A ready image, as an upload leaves it: a storage object and its
      // media row. It is the managed location's logo. A full Supabase stack
      // checks the object's bucket; a bare database has no bucket table.
      await query.execute(`
        do $$ begin
          if to_regclass('storage.buckets') is not null then
            insert into storage.buckets (id, name, public)
            values ('public-assets', 'public-assets', true)
            on conflict (id) do nothing;
          end if;
        end $$`);
      const [object] = await query
        .insert(uncontrolledSchema._objectTable)
        .values({
          id: crypto.randomUUID(),
          bucket_id: "public-assets",
          name: `${suffix}.png`,
        })
        .returning({ id: uncontrolledSchema._objectTable.id });
      if (!object) throw new Error("no storage object");
      const [media] = await query
        .insert(schema.media)
        .values({
          object_id: object.id,
          alt: "",
          size: 1,
          mimeType: "image/png",
          status: "ready",
          type: "image",
          locationId: managed.id,
          _metadata: { width: 1, height: 1 },
        })
        .returning({ id: schema.media.id });
      if (!media) throw new Error("no media row");
      await Location.updateDetails({ id: managed.id, logoMediaId: media.id });

      const email = `beheer-${suffix}@example.com`;
      const user = await User.getOrCreateFromEmail({ email });
      const person = await User.Person.getOrCreate({
        userId: user.id,
        firstName: "Bea",
        lastName: "Beheer",
      });
      for (const location of [managed, other]) {
        await User.Person.createLocationLink({
          personId: person.id,
          locationId: location.id,
        });
      }
      await User.Actor.upsert({
        personId: person.id,
        locationId: managed.id,
        type: "location_admin",
      });
      await User.Actor.upsert({
        personId: person.id,
        locationId: other.id,
        type: "instructor",
      });

      mocks.getSession.mockResolvedValue({
        user: { id: user.id, email, name: "Bea Beheer" },
        session: { id: "session" },
      });

      await expect(getConnectViewer()).resolves.toEqual({
        status: "signed_in",
        email,
        locations: [{ id: managed.id, name: "Koppelen Beheer" }],
      });
    });
    // The first import of core and nwd.ts in a cold worker takes longer than
    // vitest's default five seconds on a CI runner.
  }, 60_000);
});
