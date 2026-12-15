import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runAgentBatch } from "../../lib/agent-cli";
import type { LlmClient } from "../../lib/llm";

describe("agent CLI batch runner and eval.mjs compatibility", () => {
  it("writes plans.jsonl and tool-log.jsonl that pass eval.mjs with 0 violations using fake model", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "atp-cli-test-"));
    try {
      const requestsPath = join(tmpDir, "requests.jsonl");
      const plansPath = join(tmpDir, "plans.jsonl");
      const toolsPath = join(tmpDir, "tool-log.jsonl");

      // Two requests: individual + group with different caps
      const reqs = [
        {
          id: "t01",
          asOf: "2026-12-14",
          dates: ["2026-12-15"],
          hours: { from: "08:00", to: "18:00" },
          startingPoint: "p001",
          budget: { kind: "individual", amount: 300_000 },
          interests: { me: ["history", "culture"] },
        },
        {
          id: "t02",
          asOf: "2026-12-14",
          dates: ["2026-12-15"],
          hours: { from: "09:00", to: "20:00" },
          startingPoint: "p001",
          budget: {
            kind: "group",
            total: 900_000,
            members: [{ id: "m1", cap: 200_000 }, { id: "m2", cap: 400_000 }, { id: "m3" }],
          },
          interests: { m1: ["history"], m2: ["culture"], m3: ["art"] },
        },
      ];
      writeFileSync(requestsPath, `${reqs.map((r) => JSON.stringify(r)).join("\n")}\n`);

      const fakeLlm: LlmClient = {
        model: "fake-flash",
        async generateJson(prompt) {
          if (prompt.includes("propose 8 to 12 places")) {
            return {
              model: "fake-flash",
              usage: { promptTokens: 400, completionTokens: 120 },
              text: JSON.stringify({
                candidates: [
                  {
                    placeId: "p001",
                    score: 10,
                    reasoning: "Matches history.",
                    timeOfDay: "morning",
                  },
                ],
              }),
            };
          }
          return {
            model: "fake-flash",
            usage: { promptTokens: 500, completionTokens: 100 },
            text: JSON.stringify({
              stops: [
                {
                  date: "2026-12-15",
                  place: "p001",
                  start: "09:30",
                  end: "11:00",
                  items: [{ item: "p001-m1" }],
                },
              ],
            }),
          };
        },
      };

      const summary = await runAgentBatch({
        dataDir: resolve("data"),
        requestsPath,
        plansPath,
        toolsPath,
        llm: fakeLlm,
      });

      expect(summary.requestsProcessed).toBe(2);
      expect(readFileSync(plansPath, "utf8").trim().split("\n").length).toBe(2);

      // Score directly with the official byte-for-byte eval.mjs
      const evalOut = execFileSync(
        process.execPath,
        [
          resolve("eval.mjs"),
          "--data",
          resolve("data"),
          "--requests",
          requestsPath,
          "--plans",
          plansPath,
          "--tools",
          toolsPath,
        ],
        { encoding: "utf8" },
      );
      expect(evalOut.trim().endsWith("PASS")).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
