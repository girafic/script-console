import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Two bundles, loaded by Penpot from the same origin:
//   index.html -> UI iframe (React + Monaco), no access to `penpot`
//   plugin.js  -> sandbox (has `penpot`, no DOM); scripts run here

// Vite >= 6.0.9 only allows localhost origins by default. Penpot fetches
// manifest.json and plugin.js from its own origin, so that origin has to be
// allowed, or Penpot reports that the plugin does not exist.
const allowedOrigins = [
  /^https:\/\/(?:[a-z0-9-]+\.)*penpot\.app$/,
  /^https?:\/\/(?:(?:[^:]+\.)?localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/,
];

/**
 * Penpot evaluates plugin.js as a plain script, not as a module, so it must
 * not import a chunk it shares with the UI. Fail the build instead of
 * shipping a plugin that breaks inside Penpot.
 */
function sandboxMustBeSelfContained(): Plugin {
  return {
    name: "sandbox-must-be-self-contained",
    apply: "build",
    generateBundle(_options, bundle) {
      const chunk = bundle["plugin.js"];
      if (!chunk || chunk.type !== "chunk") return;
      const imports = [...chunk.imports, ...chunk.dynamicImports];
      if (imports.length === 0) return;
      this.error(
        `plugin.js imports ${imports.join(", ")}. Penpot evaluates the sandbox as a ` +
          "plain script, so keep imports shared with the UI to types only.",
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), sandboxMustBeSelfContained()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 8000,
    rollupOptions: {
      input: {
        plugin: "src/plugin.ts",
        index: "./index.html",
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  worker: {
    format: "es",
  },
  preview: {
    port: 4410,
    strictPort: true,
    cors: { origin: allowedOrigins },
  },
  server: {
    port: 4410,
    strictPort: true,
    cors: { origin: allowedOrigins },
  },
});
