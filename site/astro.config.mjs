import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://fieldllm.dev",
  output: "static",
  server: { port: 4321 },
  vite: {
    define: {
      __FIELDLLM_INCLUDE_EXAMPLES__: JSON.stringify(process.env.FIELDLLM_INCLUDE_EXAMPLES === "1"),
    },
  },
});
