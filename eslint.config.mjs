import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

const ALL_PACKAGES = ["config", "core", "connectors", "kb", "ws", "match", "bench", "cli", "mcp"];

function boundaryRule(pkgName, allowedInternal) {
  const forbidden = ALL_PACKAGES.filter((p) => p !== pkgName && !allowedInternal.includes(p));
  const patterns = forbidden.map((target) => ({
    regex: `^@adf/${target}(?:/.*)?$`,
    message: `Package boundary violation: @adf/${pkgName} must not import @adf/${target} (see docs/DESIGN.md §5).`,
  }));

  const otherPackages = ALL_PACKAGES.filter((p) => p !== pkgName);
  patterns.push({
    regex: `(?:^|/)\\.\\./(?:\\.\\./)*(?:${otherPackages.join("|")})(?:/|$)`,
    message: `Package boundary violation: @adf/${pkgName} must not use relative imports into another package.`,
  });

  return {
    files: [`packages/${pkgName}/src/**/*.ts`],
    rules: {
      "no-restricted-imports": "off",
      "@typescript-eslint/no-restricted-imports": ["error", { patterns }],
    },
  };
}

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/coverage/**",
      "tests/fixtures/**",
      "adapters/**",
      "website/.vitepress/cache/**",
      "website/.vitepress/dist/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts", "**/*.mts"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "no-console": "off",
    },
  },
  boundaryRule("config", []),
  boundaryRule("core", []),
  boundaryRule("connectors", ["config", "core"]),
  boundaryRule("kb", ["config", "core"]),
  boundaryRule("ws", ["config", "core"]),
  boundaryRule("match", ["config", "core", "connectors", "kb", "ws"]),
  boundaryRule("bench", ["config", "core"]),
  boundaryRule("cli", ["config", "core", "connectors", "kb", "ws", "match", "bench"]),
  boundaryRule("mcp", ["config", "core", "connectors", "kb", "ws", "match"]),
  {
    files: ["packages/cli/src/adf-kb.ts", "packages/cli/src/commands/kb.ts"],
    rules: {
      "no-restricted-imports": "off",
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^@adf/(connectors|ws|match|bench|mcp)(?:/.*)?$",
              message: "adf-kb must remain lightweight and must not import connectors/ws/match/bench/mcp.",
            },
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
);
