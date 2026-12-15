#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");

// Load local .env if present (never committed) without overwriting already-set env vars
const envPath = join(root, ".env");
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const outDir = join(root, ".agent-dist");
const tscBin = join(root, "node_modules", ".bin", "tsc");

execFileSync(
  tscBin,
  [
    "--ignoreConfig",
    join(root, "lib", "agent-cli.ts"),
    "--outDir",
    outDir,
    "--module",
    "commonjs",
    "--moduleResolution",
    "node",
    "--ignoreDeprecations",
    "6.0",
    "--target",
    "ES2022",
    "--types",
    "node",
    "--esModuleInterop",
    "--skipLibCheck",
    "--resolveJsonModule",
  ],
  { cwd: root, stdio: "inherit" },
);

const compiledEntry = join(outDir, "agent-cli.js");
const mod = await import(pathToFileURL(compiledEntry).href);
const runCliMain = mod.runCliMain ?? mod.default?.runCliMain;
await runCliMain(process.argv.slice(2));
