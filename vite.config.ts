import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const projectRoot = dirname(fileURLToPath(import.meta.url));
const defaultDevPort = 51720;

function resolveDevPort(value: string | undefined) {
  if (!value) return defaultDevPort;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PROTOLINK_DEV_PORT must be an integer between 1 and 65535.");
  }
  return port;
}

const devPort = resolveDevPort(process.env.PROTOLINK_DEV_PORT);

function collectPageInputs(dir: string, relativeDir = "") {
  const inputs: Record<string, string> = {};
  if (!existsSync(dir)) return inputs;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
    const absolutePath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(inputs, collectPageInputs(absolutePath, relativePath));
      continue;
    }
    if (entry.isFile() && entry.name === "index.html") {
      inputs[relativeDir || "index"] = absolutePath;
    }
  }
  return inputs;
}

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": resolve(projectRoot, "src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: devPort,
    strictPort: true,
    open: false,
  },
  build: {
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: collectPageInputs(resolve(projectRoot, "src/pages")),
    },
  },
});
