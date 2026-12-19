import { defineConfig, defineDocs } from "fumadocs-mdx/config";

// Pages and their meta.json navigation files live in content/docs.
export const docs = defineDocs({
  dir: "content/docs",
});

export default defineConfig();
