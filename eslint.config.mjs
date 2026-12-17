import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "next-env.d.ts",
      "coverage/**",
      "eval.mjs",
      "data/**",
      "dev-set/**",
      "runs/**",
      "ci-runs/**",
      ".agent-dist/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
