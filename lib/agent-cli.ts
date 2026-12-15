import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildScheduleStage2, proposePlacesStage1, type AgentClock } from "./agent";
import { loadDataset } from "./dataset";
import { createGeminiClient, type LlmClient, type LlmTokenUsage } from "./llm";
import type { PlanBudget } from "./schedule-validator";
import type { ToolSessionContext } from "./tools";

export interface EvalRequestLine {
  id: string;
  asOf: string;
  dates: string[];
  hours: { from: string; to: string };
  startingPoint: string;
  budget: PlanBudget;
  interests: Record<string, string[]>;
}

export interface EvalPlanLine {
  requestId: string;
  stops: unknown[];
  perPersonCost: Record<string, number>;
  toolCalls: number;
  seconds: number;
}

export interface BatchRunSummary {
  requestsProcessed: number;
  plansPath: string;
  toolsPath: string;
  totalUsage: LlmTokenUsage;
  model: string;
  results: {
    requestId: string;
    stops: number;
    toolCalls: number;
    seconds: number;
    violations: number;
    limitWarning: string | null;
  }[];
}

export async function runAgentBatch(options: {
  dataDir: string;
  requestsPath: string;
  plansPath: string;
  toolsPath: string;
  llm?: LlmClient;
  delayBetweenRequestsMs?: number;
  clock?: AgentClock;
}): Promise<BatchRunSummary> {
  const dataset = loadDataset(resolve(options.dataDir));
  const rawLines = readFileSync(resolve(options.requestsPath), "utf8")
    .replace(/^\uFEFF/, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const requests = rawLines.map((line) => JSON.parse(line) as EvalRequestLine);

  const llm = options.llm ?? createGeminiClient();
  const clock: AgentClock = options.clock ?? { nowMs: () => Date.now() };
  const planLines: string[] = [];
  const toolLines: string[] = [];
  const totalUsage: LlmTokenUsage = { promptTokens: 0, completionTokens: 0 };
  const results: BatchRunSummary["results"] = [];

  for (let i = 0; i < requests.length; i++) {
    const req = requests[i];
    const startMs = clock.nowMs();
    const memberIds =
      req.budget.kind === "individual" ? ["me"] : req.budget.members.map((m) => m.id);
    const visitedPlaceIds: Record<string, string[]> = {};
    for (const id of memberIds) visitedPlaceIds[id] = [];

    const session: ToolSessionContext = {
      sessionMemberId: memberIds[0],
      sessionGroupId: req.budget.kind === "group" ? `cli-group-${req.id}` : null,
      memberInterests: req.interests,
      visitedPlaceIds,
      scheduleContext: {
        asOf: req.asOf,
        dates: req.dates,
        hours: req.hours,
        startingPoint: req.startingPoint,
        budget: req.budget,
      },
      // Criterion 5: CLI agent MUST read weather from data/ folder, NEVER live forecast.
      useLiveWeather: false,
    };

    const s1 = await proposePlacesStage1({
      requestId: req.id,
      session,
      dataset,
      llm,
      clock,
    });
    const s2 = await buildScheduleStage2({
      requestId: req.id,
      session,
      dataset,
      llm,
      candidates: s1.candidates,
      pinnedPlaceIds: [],
      removedPlaceIds: [],
      existingToolLog: s1.toolLog,
      existingPrompts: s1.prompts,
      existingWeather: s1.weatherByDate,
      clock,
      startMs,
    });

    totalUsage.promptTokens += s1.tokenUsage.promptTokens + s2.tokenUsage.promptTokens;
    totalUsage.completionTokens += s1.tokenUsage.completionTokens + s2.tokenUsage.completionTokens;

    const seconds = Number(((clock.nowMs() - startMs) / 1000).toFixed(2));
    const planLine: EvalPlanLine = {
      requestId: req.id,
      stops: s2.stops,
      perPersonCost: s2.perPersonCost,
      toolCalls: s2.toolLog.length,
      seconds,
    };
    planLines.push(JSON.stringify(planLine));
    for (const entry of s2.toolLog) {
      toolLines.push(JSON.stringify(entry));
    }

    results.push({
      requestId: req.id,
      stops: s2.stops.length,
      toolCalls: s2.toolLog.length,
      seconds,
      violations: s2.violations.length,
      limitWarning: s2.limitWarning,
    });
    if (process.env.NODE_ENV !== "test") {
      console.error(
        `[${i + 1}/${requests.length}] ${req.id}: stops=${s2.stops.length} calls=${s2.toolLog.length} seconds=${seconds}s violations=${s2.violations.length}`,
      );
    }

    if (options.delayBetweenRequestsMs && i + 1 < requests.length) {
      await new Promise((r) => setTimeout(r, options.delayBetweenRequestsMs));
    }
  }

  mkdirSync(dirname(resolve(options.plansPath)), { recursive: true });
  mkdirSync(dirname(resolve(options.toolsPath)), { recursive: true });
  writeFileSync(resolve(options.plansPath), `${planLines.join("\n")}\n`);
  writeFileSync(resolve(options.toolsPath), `${toolLines.join("\n")}\n`);

  return {
    requestsProcessed: requests.length,
    plansPath: resolve(options.plansPath),
    toolsPath: resolve(options.toolsPath),
    totalUsage,
    model: llm.model,
    results,
  };
}

function parseCliArgs(argv: string[]) {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (["--data", "--requests", "--out", "--plans", "--tools", "--delay-ms"].includes(a)) {
      const val = argv[++i];
      if (!val) throw new Error(`${a} requires a value`);
      out[a.slice(2)] = val;
    }
  }
  if (!out.data || !out.requests) {
    throw new Error(
      "Usage: npm run agent -- --data <dir> --requests <file.jsonl> --out <dir> [--delay-ms <ms>]",
    );
  }
  const outDir = out.out ?? "runs/latest";
  return {
    dataDir: out.data,
    requestsPath: out.requests,
    plansPath: out.plans ?? join(outDir, "plans.jsonl"),
    toolsPath: out.tools ?? join(outDir, "tool-log.jsonl"),
    delayBetweenRequestsMs: out["delay-ms"] ? Number(out["delay-ms"]) : 0,
  };
}

export async function runCliMain(argv: string[]): Promise<void> {
  const opts = parseCliArgs(argv);
  const summary = await runAgentBatch(opts);
  console.log(
    JSON.stringify(
      {
        model: summary.model,
        requestsProcessed: summary.requestsProcessed,
        plansPath: summary.plansPath,
        toolsPath: summary.toolsPath,
        totalUsage: summary.totalUsage,
        results: summary.results,
      },
      null,
      2,
    ),
  );
}
