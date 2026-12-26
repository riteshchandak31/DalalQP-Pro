import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = `http://127.0.0.1:${process.env.DALAL_API_PORT ?? 8792}`;
// the browser's own Host and Origin are forwarded, so the backend can check them
const proxy = { "/api": { target: api }, "/ws": { target: api, ws: true } };

export default defineConfig({
  // e2e/ belongs to Playwright, not Vitest
  ...{ test: { include: ["src/**/*.test.ts"] } },
  plugins: [react(), tailwindcss()],
  server: { host: "127.0.0.1", proxy },
  preview: { host: "127.0.0.1", proxy },
  build: {
    chunkSizeWarningLimit: 1100,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "three", test: /node_modules[\\/](three|postprocessing|@react-three)[\\/]/ },
            { name: "charts", test: /node_modules[\\/]lightweight-charts[\\/]/ },
          ],
        },
      },
    },
  },
});
