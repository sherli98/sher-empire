import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
/** Static build for GitHub Pages. The server version still builds with Next.js. */
export default defineConfig({
  root: "site", base: "./",
  define: { "process.env.NEXT_PUBLIC_STATIC_SITE": '"1"' },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: { outDir: "../out", emptyOutDir: true, assetsInlineLimit: 0 },
});
