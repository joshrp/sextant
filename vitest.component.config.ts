import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { getHighsVersion } from "./scripts/highsVersion";

import mdx from "@mdx-js/rollup";
import remarkGfm from "remark-gfm";
import remarkFrontmatter from "remark-frontmatter";
import rehypeSlug from "rehype-slug";
import rehypeAutolinkHeadings from "rehype-autolink-headings";

const __dirname = dirname(fileURLToPath(import.meta.url));
const setupDir = resolve(__dirname, "app/test/setup");

export default defineConfig({
  plugins: [tailwindcss(), tsconfigPaths(), !process.env.VITEST && mdx({
    remarkPlugins: [remarkGfm, remarkFrontmatter],
    rehypePlugins: [rehypeSlug, rehypeAutolinkHeadings],
  })],
  // As in vite.config.ts: the solver worker needs it, and Cosmos uses this config
  define: {
    __HIGHS_WASM_VERSION__: JSON.stringify(getHighsVersion()),
  },
  test: {
    // Component test configuration with jsdom
    include: ['**/*.component.test.{ts,tsx}'],
    setupFiles: [resolve(setupDir, "indexeddb.ts"), resolve(setupDir, "componentTests.ts")],
    environment: 'jsdom',
  },
});
