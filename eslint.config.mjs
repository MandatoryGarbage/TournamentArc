import js from "@eslint/js";
import nextVitals from "eslint-config-next/core-web-vitals";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

const webFiles = ["apps/web/**/*.{js,jsx,ts,tsx,mjs}"];

export default defineConfig([
  globalIgnores([
    "**/node_modules/**",
    "**/.next/**",
    "**/.next-e2e/**",
    "**/test-results/**",
    "**/playwright-report/**",
    "**/dist/**",
    "**/.turbo/**",
    "**/generated/**",
  ]),

  // Everything except the Next.js app: plain TypeScript rules.
  {
    files: ["**/*.{js,mjs,ts,tsx}"],
    ignores: webFiles,
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: globals.node },
  },

  // Next.js app: Next's recommended rules (includes React, hooks and accessibility).
  ...nextVitals.map((config) => ({ ...config, files: webFiles })),
  {
    files: webFiles,
    settings: { next: { rootDir: "apps/web/" } },
  },
]);
