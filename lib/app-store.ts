import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ScheduleStop, ScheduleViolation } from "./schedule-validator";

export type UserRole = "member" | "business" | "admin";

export interface UserAccount {
  id: string;
  email: string;
  password: string;
  displayName: string;
  token: string;
  role?: UserRole;
  interests: string[];
  visitedPlaceIds: string[];
}

export interface AppPost {
  id: string;
  authorId: string;
  kind: "moment" | "promotional";
  placeId: string | null;
  title: string;
  body: string;
  status: "approved" | "pending";
  createdAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
}

export interface GroupMember {
  userId: string;
  displayName: string;
  capVnd: number | null;
}

export interface AppGroup {
  id: string;
  name: string;
  inviteCode: string;
  groupTotalVnd: number;
  members: GroupMember[];
  createdAt: string;
}

export interface CandidateProposal {
  placeId: string;
  name: string;
  district: string;
  type: string;
  setting: "indoor" | "outdoor";
  score: number;
  reasoning: string;
  timeOfDay: "morning" | "afternoon" | "evening";
}

export interface ToolLogEntry {
  requestId: string;
  seq: number;
  tool: string;
  args: Record<string, unknown> | string;
}

export interface AgentRunLog {
  runId: string;
  planId: string;
  createdAt: string;
  model: string;
  prompts: string[];
  toolLog: ToolLogEntry[];
  repairRounds: number;
  seconds: number;
  limitWarning: string | null;
  violationsBlocked: ScheduleViolation[];
}

export type AppPlanStatus = "awaiting_place_confirmation" | "draft" | "saved";

export interface AppPlan {
  id: string;
  ownerId: string;
  groupId: string | null; // null for individual plans
  mode: "individual" | "group";
  version: number;
  status: AppPlanStatus;
  asOf: string;
  dates: string[];
  hours: { from: string; to: string };
  startingPoint: string;
  individualAmountVnd: number | null;
  /** Snapshot of group total or live group total. */
  groupTotalVnd: number | null;
  candidates: CandidateProposal[];
  pinnedPlaceIds: string[];
  removedPlaceIds: string[];
  placesConfirmedAt: string | null;
  stops: ScheduleStop[];
  perPersonCost: Record<string, number>;
  totalVnd: number;
  limitWarning: string | null;
  lastRunId: string | null;
  savedAt: string | null;
  sharedWith: string[];
  createdAt: string;
  updatedAt: string;
}

export interface IdempotencyRecord {
  bodyHash: string;
  status: number;
  body: unknown;
}

export interface AppState {
  users: Record<string, UserAccount>;
  tokens: Record<string, string>; // token -> userId
  groups: Record<string, AppGroup>;
  plans: Record<string, AppPlan>;
  runLogs: Record<string, AgentRunLog>;
  idempotency: Record<string, IdempotencyRecord>;
  posts: Record<string, AppPost>;
}

export function createSeedAppState(): AppState {
  const usersList: UserAccount[] = [
    {
      id: "u-linh",
      email: "linh.demo@atp.example",
      password: "demo-pass-linh",
      displayName: "Linh (Demo)",
      token: "tok-demo-linh",
      interests: ["history", "culture", "cafe"],
      visitedPlaceIds: [],
    },
    {
      id: "u-minh",
      email: "minh.demo@atp.example",
      password: "demo-pass-minh",
      displayName: "Minh (Demo)",
      token: "tok-demo-minh",
      interests: ["food", "street_food", "local_life"],
      visitedPlaceIds: [],
    },
    {
      id: "u-an",
      email: "an.demo@atp.example",
      password: "demo-pass-an",
      displayName: "An (Demo)",
      token: "tok-demo-an",
      interests: ["art", "photography", "cafe"],
      visitedPlaceIds: [],
    },
    {
      id: "u-khang",
      email: "khang.demo@atp.example",
      password: "demo-pass-khang",
      displayName: "Khang (Demo)",
      token: "tok-demo-khang",
      interests: ["nature", "shopping", "entertainment"],
      visitedPlaceIds: [],
    },
    {
      id: "u-outsider",
      email: "outsider.demo@atp.example",
      password: "demo-pass-outsider",
      displayName: "Outsider (Demo)",
      token: "tok-demo-outsider",
      role: "member",
      interests: ["food", "nightlife"],
      visitedPlaceIds: [],
    },
    {
      id: "u-business",
      email: "business.demo@atp.example",
      password: "demo-pass-business",
      displayName: "Business Partner (Demo)",
      token: "tok-demo-business",
      role: "business",
      interests: ["food"],
      visitedPlaceIds: [],
    },
    {
      id: "u-admin",
      email: "admin.demo@atp.example",
      password: "demo-pass-admin",
      displayName: "Admin (Demo)",
      token: "tok-demo-admin",
      role: "admin",
      interests: ["culture"],
      visitedPlaceIds: [],
    },
  ];

  const users: Record<string, UserAccount> = {};
  const tokens: Record<string, string> = {};
  for (const u of usersList) {
    users[u.id] = u;
    tokens[u.token] = u.id;
  }

  const groups: Record<string, AppGroup> = {
    "g-hcm-weekend": {
      id: "g-hcm-weekend",
      name: "HCMC Weekend Crew",
      inviteCode: "inv-hcm-weekend-2026",
      groupTotalVnd: 2_000_000,
      createdAt: "2026-12-10T08:00:00.000Z",
      members: [
        { userId: "u-linh", displayName: "Linh (Demo)", capVnd: 500_000 },
        { userId: "u-minh", displayName: "Minh (Demo)", capVnd: 350_000 },
        { userId: "u-an", displayName: "An (Demo)", capVnd: 450_000 },
        { userId: "u-khang", displayName: "Khang (Demo)", capVnd: null },
      ],
    },
  };

  return {
    users,
    tokens,
    groups,
    plans: {},
    runLogs: {},
    idempotency: {},
    posts: {},
  };
}

function getPersistencePath(): string | null {
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return null;
  return process.env.STATE_FILE_PATH ?? join(process.cwd(), ".runtime-data", "state.json");
}

const globalStore = globalThis as unknown as { __atpAppState?: AppState };

export function getAppState(): AppState {
  if (!globalStore.__atpAppState) {
    const filePath = getPersistencePath();
    if (filePath && existsSync(filePath)) {
      try {
        const parsed = JSON.parse(readFileSync(filePath, "utf8")) as AppState;
        if (parsed && parsed.users && parsed.groups) {
          parsed.posts ??= {};
          globalStore.__atpAppState = parsed;
          return globalStore.__atpAppState;
        }
      } catch {
        // Fall through to clean seed
      }
    }
    globalStore.__atpAppState = createSeedAppState();
  }
  return globalStore.__atpAppState;
}

export function saveAppState(): void {
  const filePath = getPersistencePath();
  if (!filePath || !globalStore.__atpAppState) return;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(globalStore.__atpAppState, null, 2));
  } catch {
    // Best-effort persistence on read-only environments
  }
}

export function resetAppState(): AppState {
  globalStore.__atpAppState = createSeedAppState();
  return globalStore.__atpAppState;
}
