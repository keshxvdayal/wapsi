import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts", "src/worker.ts", "src/embedded.ts"],
  format: ["esm"],
  target: "node22",
  outDir: "dist",
  clean: true,
  // Bundle workspace packages (shipped as TS source); keep npm deps external.
  noExternal: [/^@wapsi\//],
});
