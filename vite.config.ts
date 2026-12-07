import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createApi } from "./src/server/api.ts";
import { writeServerInfo } from "./src/server/ui.ts";

/** Serve the file API from the dev server, opening $REDLINE_FILE (default: the example). */
function redlineApi(): Plugin {
  return {
    name: "redline-api",
    configureServer(server) {
      const initial = path.resolve(process.env.REDLINE_FILE ?? "example/demo.md");
      server.middlewares.use(createApi({ initial }));
      server.httpServer?.once("listening", () => {
        const a = server.httpServer?.address();
        if (a && typeof a === "object") void writeServerInfo(a.port).catch(() => undefined);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), redlineApi()],
  server: { port: 5174 },
  test: { include: ["test/**/*.test.ts"] },
} as any);
