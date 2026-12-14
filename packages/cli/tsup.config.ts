import { createRequire } from "node:module";
import { defineConfig } from "tsup";

const nodeRequire = createRequire(import.meta.url);

const vueSfcOptionalExternal = {
  name: "vue-sfc-optional-external",
  setup(build: {
    onResolve: (
      opts: { filter: RegExp },
      cb: (args: { path: string; importer: string; resolveDir: string }) => unknown,
    ) => void;
  }) {
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (!args.importer.includes("compiler-sfc")) return null;
      try {
        nodeRequire.resolve(args.path, { paths: [args.resolveDir] });
        return null;
      } catch {
        return { path: args.path, external: true };
      }
    });
  },
};

export default defineConfig({
  entry: {
    adf: "src/adf.ts",
    "adf-kb": "src/adf-kb.ts",
  },
  format: ["esm"],
  target: "node22",
  platform: "node",
  bundle: true,
  splitting: false,
  clean: true,
  sourcemap: true,
  noExternal: [/^@adf\//],
  esbuildPlugins: [vueSfcOptionalExternal],
  banner: {
    js: [
      "#!/usr/bin/env node",
      'import { createRequire as __adfCreateRequire } from "node:module";',
      "const require = __adfCreateRequire(import.meta.url);",
    ].join("\n"),
  },
});
