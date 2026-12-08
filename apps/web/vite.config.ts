import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development, Vite serves the UI and passes the API and the WebSocket
// through to a Host started with `npm run host` (port 7317).
const host = process.env.CAPINAUT_HOST ?? "http://127.0.0.1:7317";

export default defineConfig({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
  server: {
    proxy: {
      "/api": { target: host, changeOrigin: true },
      "/ws": { target: host, changeOrigin: true, ws: true },
    },
  },
});
