import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // src-tauri/tauri.conf.json expects the dev server on exactly this port.
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/target/**"] } },
  build: { target: "es2022" },
  test: { environment: "jsdom", include: ["src/**/*.test.ts"] },
});
