# @nawadi/docs

The developer documentation for Nationaal Watersportdiploma, built with
[Next.js](https://nextjs.org) and [fumadocs](https://fumadocs.dev).

## Running it

From the root of the repository:

```sh
pnpm install
pnpm --filter @nawadi/docs dev        # http://localhost:3334
pnpm --filter @nawadi/docs build      # production build
pnpm --filter @nawadi/docs typecheck
```

The app uses the webpack bundler (`--webpack`): the fumadocs MDX loader rules for
Turbopack need a newer Next.js than the version in the workspace catalog.

## Content

Pages are MDX files in `content/docs`. The file path is the address:
`content/docs/development/quickstart.mdx` is served at `/docs/development/quickstart`,
and `content/docs/index.mdx` at `/docs`. Each page needs a `title` and a
`description` in its frontmatter.

Besides Markdown, pages can use the fumadocs components `Callout`, `Cards` and
`Card`, and `Accordions` and `Accordion`, without importing them.

## Navigation

Each folder in `content/docs` has a `meta.json` whose `pages` list sets the order
of the sidebar. An entry like `"---Get Started---"` starts a group with that
heading, and `"...development"` places the pages of the `development` folder
inline. A page left out of `pages` is still served, but is not in the sidebar.

The links at the top of the sidebar (repository, community, dashboard, support)
are set in `app/docs/layout.tsx`.
