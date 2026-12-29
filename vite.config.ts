import tailwindcss from "@tailwindcss/vite";
import deno from "@deno/vite-plugin";
import preact from "@preact/preset-vite";
import { rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

const emitRoot404 = (): Plugin => ({
  name: "emit-root-404",
  apply: "build",
  closeBundle: async () => {
    const dir = resolve(__dirname, "web/dist/404");
    await rename(
      resolve(dir, "index.html"),
      resolve(__dirname, "web/dist/404.html"),
    );
    await rm(dir, { recursive: true, force: true });
  },
});

export default defineConfig({
  root: "./web",
  envDir: "..",
  server: { port: 3000 },
  plugins: [
    tailwindcss(),
    preact({
      prerender: {
        enabled: true,
        prerenderScript: resolve(__dirname, "web/src/prerender.tsx"),
        renderTarget: "#root",
        additionalPrerenderRoutes: [
          "/app",
          "/login",
          "/signup",
          "/sign-up",
          "/register",
          "/auth/signup",
          "/docs",
          "/pricing",
          "/compare",
          "/compare/agentmail-vs-resend",
          "/compare/agentmail-vs-mailosaur",
          "/compare/agentmail-vs-mailslurp",
          "/compare/agentmail-vs-testmail",
          "/compare/agentmail-vs-agentmail-to",
          "/guides/custom-domains",
          "/guides/mcp",
          "/guides/hermes-openclaw",
          "/guides/python",
          "/guides/e2e-email-testing",
          "/guides/playwright-email-testing",
          "/guides/gmail-alternative-for-ai-agents",
          "/self-host",
          "/blog/shared-email-domain-for-ai-agents",
          "/privacy",
          "/terms",
          "/404",
        ],
      },
    }),
    emitRoot404(),
    deno(),
  ],
  build: { sourcemap: false },
  resolve: {
    alias: {
      "@instantdb/react": "@instantdb/react",
      "@instantdb/core": "@instantdb/core",
      preact: "preact",
      "@preact/signals": "@preact/signals",
    },
  },
});
