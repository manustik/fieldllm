import { defineConfig } from "astro/config";

// Local dev/preview uses the root base and placeholder site. The GitHub Pages
// deploy workflow overrides both: FIELDLLM_BASE=/fieldllm,
// FIELDLLM_SITE=https://manustik.github.io.
const base = process.env.FIELDLLM_BASE || "/";
const site = process.env.FIELDLLM_SITE || "https://manustik.github.io";

export default defineConfig({
  site,
  base,
  output: "static",
  server: { port: 4321 },
  vite: {
    define: {
      __FIELDLLM_INCLUDE_EXAMPLES__: JSON.stringify(process.env.FIELDLLM_INCLUDE_EXAMPLES === "1"),
    },
  },
});
