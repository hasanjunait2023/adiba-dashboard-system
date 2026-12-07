import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Phase 4 scaffold: built assets are served behind the ?ui=v2 feature flag.
// Old dashboard.js stays untouched until every route parity row is verified.
export default defineConfig({
  plugins: [react()],
  base: "/web-v2/",
  build: { outDir: "dist", sourcemap: false },
});
