"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  interests: string[];
}

interface PlaceSummary {
  id: string;
  name: string;
  nameEn: string | null;
  type: string;
  categoryVi: string;
  district: string;
  address: string;
  setting: "indoor" | "outdoor";
  entryPriceVnd: number | null;
  priceLevel: number | null;
  typicalDurationMin: number;
  interests: string[];
  openHours: Record<string, [number, number][]> | null;
  openingHoursNote: string | null;
  menuCount: number;
  isCandidate: boolean;
}

interface PlaceDetail extends PlaceSummary {
  description: string;
  lat: number | null;
  lon: number | null;
  images: string[];
  sources: { url: string; covers?: string[] }[];
  checkedOn: string;
  menu: { id: string; name: string; kind: string; priceVnd: number }[];
}

interface GroupData {
  id: string;
  name: string;
  inviteCode: string;
  invitePath: string;
  groupTotalVnd: number;
  lowestCapVnd: number | null;
  members: { userId: string; displayName: string; capVnd: number | null }[];
}

interface CandidateProposal {
  placeId: string;
  name: string;
  district: string;
  type: string;
  setting: "indoor" | "outdoor";
  score: number;
  reasoning: string;
  timeOfDay: "morning" | "afternoon" | "evening";
}

interface ScheduleStop {
  date: string;
  place: string;
  start: string;
  end: string;
  items: { item: string; qty?: number; for?: string[] }[];
}

interface Violation {
  code: string;
  stopIndex: number | null;
  memberId?: string;
  message: string;
}

interface PlanData {
  id: string;
  ownerId: string;
  groupId: string | null;
  mode: "individual" | "group";
  version: number;
  status: "awaiting_place_confirmation" | "draft" | "saved";
  asOf: string;
  dates: string[];
  hours: { from: string; to: string };
  startingPoint: string;
  candidates: CandidateProposal[];
  pinnedPlaceIds: string[];
  removedPlaceIds: string[];
  stops: ScheduleStop[];
  perPersonCost: Record<string, number>;
  totalVnd: number;
  limitWarning: string | null;
  lastRunId: string | null;
  savedAt: string | null;
  sharedWith: string[];
}

interface RunLogData {
  runId: string;
  model: string;
  prompts: string[];
  toolLog: { seq: number; tool: string; args: unknown }[];
  repairRounds: number;
  seconds: number;
  limitWarning: string | null;
  violationsBlocked: Violation[];
}

const DEMO_ACCOUNTS = [
  { label: "Linh", email: "linh.demo@atp.example", password: "demo-pass-linh" },
  { label: "Minh", email: "minh.demo@atp.example", password: "demo-pass-minh" },
  { label: "An", email: "an.demo@atp.example", password: "demo-pass-an" },
  { label: "Khang", email: "khang.demo@atp.example", password: "demo-pass-khang" },
  { label: "Outsider", email: "outsider.demo@atp.example", password: "demo-pass-outsider" },
];

const fmtVnd = (n: number | null | undefined) =>
  n === null || n === undefined ? "No cap" : `${n.toLocaleString("en-US")} VND`;

const fmtMin = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export default function TravelPlannerApp() {
  const [tab, setTab] = useState<"search" | "groups" | "planner">("search");
  const [user, setUser] = useState<PublicUser | null>(null);
  const [email, setEmail] = useState("linh.demo@atp.example");
  const [password, setPassword] = useState("demo-pass-linh");
  const [authMsg, setAuthMsg] = useState<string | null>(null);

  // Search state
  const [places, setPlaces] = useState<PlaceSummary[]>([]);
  const [datasetVersion, setDatasetVersion] = useState<string>("");
  const [filterOpts, setFilterOpts] = useState<{
    types: string[];
    districts: string[];
    priceLevels: number[];
  }>({ types: [], districts: [], priceLevels: [1, 2, 3, 4] });
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [districtFilter, setDistrictFilter] = useState("");
  const [weekdayFilter, setWeekdayFilter] = useState("");
  const [timeFilter, setTimeFilter] = useState("");
  const [priceLevelFilter, setPriceLevelFilter] = useState("");
  const [settingFilter, setSettingFilter] = useState("");
  const [selectedPlace, setSelectedPlace] = useState<PlaceDetail | null>(null);

  // Groups state
  const [groups, setGroups] = useState<GroupData[]>([]);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupTotal, setNewGroupTotal] = useState("1500000");
  const [inviteInput, setInviteInput] = useState("");
  const [capDraft, setCapDraft] = useState("");
  const [totalDraft, setTotalDraft] = useState("");
  const [groupMsg, setGroupMsg] = useState<string | null>(null);
  const [groupErr, setGroupErr] = useState<string | null>(null);

  // Planner state
  const [plans, setPlans] = useState<PlanData[]>([]);
  const [activePlan, setActivePlan] = useState<PlanData | null>(null);
  const [activeRunLog, setActiveRunLog] = useState<RunLogData | null>(null);
  const [planMode, setPlanMode] = useState<"group" | "individual">("group");
  const [planGroupId, setPlanGroupId] = useState("g-hcm-weekend");
  const [indBudget, setIndBudget] = useState("300000");
  const [planDate, setPlanDate] = useState("2026-12-16");
  const [planFrom, setPlanFrom] = useState("09:00");
  const [planTo, setPlanTo] = useState("19:00");
  const [startingPoint, setStartingPoint] = useState("p017");
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [editableStopsJson, setEditableStopsJson] = useState("");
  const [violations, setViolations] = useState<Violation[]>([]);
  const [saveKey, setSaveKey] = useState("");
  const [plannerMsg, setPlannerMsg] = useState<string | null>(null);
  const [plannerErr, setPlannerErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadSession = useCallback(async () => {
    const res = await fetch("/api/auth/me");
    if (res.ok) {
      const data = (await res.json()) as { user: PublicUser };
      setUser(data.user);
    } else {
      setUser(null);
    }
  }, []);

  const loadPlaces = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (typeFilter) params.set("type", typeFilter);
    if (districtFilter) params.set("district", districtFilter);
    if (weekdayFilter) params.set("weekday", weekdayFilter);
    if (timeFilter) params.set("time", timeFilter);
    if (priceLevelFilter) params.set("priceLevel", priceLevelFilter);
    if (settingFilter) params.set("setting", settingFilter);
    const res = await fetch(`/api/places?${params.toString()}`);
    if (res.ok) {
      const data = (await res.json()) as {
        datasetVersion: string;
        places: PlaceSummary[];
        filters: { types: string[]; districts: string[]; priceLevels: number[] };
      };
      setDatasetVersion(data.datasetVersion);
      setPlaces(data.places);
      setFilterOpts(data.filters);
    }
  }, [q, typeFilter, districtFilter, weekdayFilter, timeFilter, priceLevelFilter, settingFilter]);

  const loadGroups = useCallback(async () => {
    const res = await fetch("/api/groups");
    if (res.ok) {
      const data = (await res.json()) as { groups: GroupData[] };
      setGroups(data.groups);
      if (data.groups.length > 0 && !data.groups.some((g) => g.id === planGroupId)) {
        setPlanGroupId(data.groups[0].id);
      }
    } else {
      setGroups([]);
    }
  }, [planGroupId]);

  const loadPlans = useCallback(async () => {
    const res = await fetch("/api/plans");
    if (res.ok) {
      const data = (await res.json()) as { plans: PlanData[] };
      setPlans(data.plans);
    } else {
      setPlans([]);
    }
  }, []);

  useEffect(() => {
    void loadSession();
    void loadPlaces();
    const invite = new URLSearchParams(window.location.search).get("invite");
    if (invite) {
      setInviteInput(invite);
      setTab("groups");
    }
  }, [loadSession, loadPlaces]);

  useEffect(() => {
    if (user) {
      void loadGroups();
      void loadPlans();
    } else {
      setGroups([]);
      setPlans([]);
      setActivePlan(null);
    }
  }, [user, loadGroups, loadPlans]);

  async function handleLogin(loginEmail: string, loginPass: string) {
    setAuthMsg(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: loginEmail, password: loginPass }),
    });
    const data = (await res.json()) as { user?: PublicUser; detail?: string };
    if (res.ok && data.user) {
      setUser(data.user);
      setActivePlan(null);
      setActiveRunLog(null);
      setViolations([]);
      setPlannerMsg(null);
      setPlannerErr(null);
      setAuthMsg(`Signed in as ${data.user.displayName}`);
    } else {
      setAuthMsg(data.detail ?? "Sign in failed.");
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    setActivePlan(null);
    setActiveRunLog(null);
    setAuthMsg("Signed out.");
  }

  async function openPlaceDetail(id: string) {
    const res = await fetch(`/api/places/${encodeURIComponent(id)}`);
    if (res.ok) {
      setSelectedPlace((await res.json()) as PlaceDetail);
    }
  }

  async function handleCreateGroup() {
    setGroupMsg(null);
    setGroupErr(null);
    const res = await fetch("/api/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newGroupName, groupTotalVnd: Number(newGroupTotal) }),
    });
    const data = (await res.json()) as { name?: string; detail?: string };
    if (res.ok) {
      setNewGroupName("");
      setGroupMsg(`Created group "${data.name}".`);
      await loadGroups();
    } else {
      setGroupErr(data.detail ?? "Could not create group.");
    }
  }

  async function handleJoinByInvite() {
    setGroupMsg(null);
    setGroupErr(null);
    const code = inviteInput.trim().replace(/^.*invite=/, "");
    if (!code) return;
    const res = await fetch(`/api/groups/join/${encodeURIComponent(code)}`, { method: "POST" });
    const data = (await res.json()) as { name?: string; detail?: string };
    if (res.ok) {
      setGroupMsg(`Joined group "${data.name}".`);
      await loadGroups();
    } else {
      setGroupErr(data.detail ?? "Invalid invite link.");
    }
  }

  async function handleSetMyCap(groupId: string, clear = false) {
    if (!user) return;
    setGroupMsg(null);
    setGroupErr(null);
    const capVnd = clear ? null : Number(capDraft);
    const res = await fetch(`/api/groups/${groupId}/members/${user.id}/cap`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ capVnd }),
    });
    const data = (await res.json()) as { detail?: string };
    if (res.ok) {
      setGroupMsg(
        clear ? "Cleared your personal spending cap." : `Updated your cap to ${fmtVnd(capVnd)}.`,
      );
      await loadGroups();
    } else {
      setGroupErr(data.detail ?? "Could not update cap.");
    }
  }

  async function handleUpdateGroupTotal(groupId: string) {
    setGroupMsg(null);
    setGroupErr(null);
    const res = await fetch(`/api/groups/${groupId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ groupTotalVnd: Number(totalDraft) }),
    });
    const data = (await res.json()) as { detail?: string };
    if (res.ok) {
      setGroupMsg("Updated group total.");
      await loadGroups();
    } else {
      setGroupErr(data.detail ?? "Could not update group total.");
    }
  }

  async function handleProposePlaces() {
    setBusy(true);
    setPlannerMsg(null);
    setPlannerErr(null);
    setViolations([]);
    try {
      const res = await fetch("/api/plans/propose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: planMode,
          groupId: planMode === "group" ? planGroupId : undefined,
          individualAmountVnd: planMode === "individual" ? Number(indBudget) : undefined,
          dates: [planDate],
          hours: { from: planFrom, to: planTo },
          startingPoint,
        }),
      });
      const data = (await res.json()) as {
        plan?: PlanData;
        runLog?: RunLogData;
        detail?: string;
      };
      if (res.ok && data.plan) {
        setActivePlan(data.plan);
        setActiveRunLog(data.runLog ?? null);
        setPinnedIds([]);
        setRemovedIds([]);
        setEditableStopsJson("");
        setSaveKey(`save-${data.plan.id}-${Date.now()}`);
        setPlannerMsg(
          `Step 1 complete: agent proposed ${data.plan.candidates.length} places. Pin or remove places, then click Confirm Places.`,
        );
        await loadPlans();
      } else {
        setPlannerErr(data.detail ?? "Failed to propose places.");
      }
    } finally {
      setBusy(false);
    }
  }

  function togglePin(placeId: string) {
    setRemovedIds((prev) => prev.filter((id) => id !== placeId));
    setPinnedIds((prev) =>
      prev.includes(placeId) ? prev.filter((id) => id !== placeId) : [...prev, placeId],
    );
  }

  function toggleRemove(placeId: string) {
    setPinnedIds((prev) => prev.filter((id) => id !== placeId));
    setRemovedIds((prev) =>
      prev.includes(placeId) ? prev.filter((id) => id !== placeId) : [...prev, placeId],
    );
  }

  async function handleConfirmPlaces() {
    if (!activePlan) return;
    setBusy(true);
    setPlannerMsg(null);
    setPlannerErr(null);
    setViolations([]);
    try {
      const res = await fetch(`/api/plans/${activePlan.id}/confirm-places`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinnedPlaceIds: pinnedIds, removedPlaceIds: removedIds }),
      });
      const data = (await res.json()) as {
        plan?: PlanData;
        violations?: Violation[];
        runLog?: RunLogData;
        detail?: string;
      };
      if (res.ok && data.plan) {
        setActivePlan(data.plan);
        setActiveRunLog(data.runLog ?? null);
        setViolations(data.violations ?? []);
        setEditableStopsJson(JSON.stringify(data.plan.stops, null, 2));
        setSaveKey(`save-${data.plan.id}-v${data.plan.version}`);
        setPlannerMsg(
          "Draft schedule built. Review spending, optionally edit stops below, and press Save to share with your group.",
        );
        await loadPlans();
      } else {
        setPlannerErr(data.detail ?? "Failed to confirm places.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateDraft() {
    if (!activePlan) return;
    setPlannerMsg(null);
    setPlannerErr(null);
    let parsedStops: unknown;
    try {
      parsedStops = JSON.parse(editableStopsJson);
    } catch {
      setPlannerErr("Edited stops JSON is not valid JSON.");
      return;
    }
    const res = await fetch(`/api/plans/${activePlan.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stops: parsedStops }),
    });
    const data = (await res.json()) as {
      plan?: PlanData;
      violations?: Violation[];
      detail?: string;
    };
    if (res.ok && data.plan) {
      setActivePlan(data.plan);
      setViolations(data.violations ?? []);
      setSaveKey(`save-${data.plan.id}-v${data.plan.version}`);
      setPlannerMsg("Draft updated and re-checked by the backend validator (not yet shared).");
      await loadPlans();
    } else {
      setPlannerErr(data.detail ?? "Draft update rejected.");
      setViolations(data.violations ?? []);
    }
  }

  async function handleSavePlan() {
    if (!activePlan) return;
    setPlannerMsg(null);
    setPlannerErr(null);
    const key = saveKey || `save-${activePlan.id}-v${activePlan.version}`;
    const res = await fetch(`/api/plans/${activePlan.id}/save`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify({ reviewedVersion: activePlan.version }),
    });
    const data = (await res.json()) as {
      status?: string;
      savedAt?: string;
      sharedWith?: string[];
      detail?: string;
      violations?: Violation[];
    };
    if (res.ok) {
      const replayed = res.headers.get("idempotent-replayed") === "true";
      setViolations([]);
      setPlannerMsg(
        replayed
          ? `Idempotent replay: already saved at ${data.savedAt} and shared once with ${(data.sharedWith ?? []).join(", ")}.`
          : `Saved at ${data.savedAt} and shared with ${(data.sharedWith ?? []).join(", ")}.`,
      );
      await loadPlans();
      const refreshed = await fetch(`/api/plans/${activePlan.id}`);
      if (refreshed.ok) {
        const refData = (await refreshed.json()) as { plan: PlanData; runLog: RunLogData | null };
        setActivePlan(refData.plan);
        setActiveRunLog(refData.runLog);
      }
    } else {
      setPlannerErr(data.detail ?? "Save refused by backend validator.");
      setViolations(data.violations ?? []);
    }
  }

  async function selectPlan(planId: string) {
    const res = await fetch(`/api/plans/${planId}`);
    if (res.ok) {
      const data = (await res.json()) as { plan: PlanData; runLog: RunLogData | null };
      setActivePlan(data.plan);
      setActiveRunLog(data.runLog);
      setPinnedIds(data.plan.pinnedPlaceIds);
      setRemovedIds(data.plan.removedPlaceIds);
      setEditableStopsJson(JSON.stringify(data.plan.stops, null, 2));
      setSaveKey(`save-${data.plan.id}-v${data.plan.version}`);
      setViolations([]);
      setTab("planner");
    }
  }

  const startOptions = useMemo(() => places.slice(0, 60), [places]);

  return (
    <div className="container">
      <header className="header">
        <div>
          <h1>AI Travel Planner — Ho Chi Minh City</h1>
          <p className="subtitle">
            Checked shared data ({datasetVersion || "150 places"}) · Two human confirmations ·
            Backend validator
          </p>
        </div>

        <div className="row">
          {user ? (
            <>
              <span className="badge ok">
                Signed in: {user.displayName} ({user.id})
              </span>
              <button onClick={handleLogout}>Sign out</button>
            </>
          ) : (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                void handleLogin(email, password);
              }}
            >
              <input
                aria-label="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="email"
              />
              <input
                aria-label="Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="password"
              />
              <button className="primary" type="submit">
                Sign in
              </button>
            </form>
          )}
        </div>
      </header>

      <div className="card">
        <div className="row" style={{ alignItems: "center" }}>
          <strong style={{ fontSize: "0.85rem" }}>Quick demo accounts (no real data):</strong>
          {DEMO_ACCOUNTS.map((acc) => (
            <button
              key={acc.email}
              onClick={() => {
                setEmail(acc.email);
                setPassword(acc.password);
                void handleLogin(acc.email, acc.password);
              }}
            >
              {acc.label}
            </button>
          ))}
          {authMsg && <span className="badge">{authMsg}</span>}
        </div>
      </div>

      <nav className="tabs">
        <button
          className={`tab ${tab === "search" ? "active" : ""}`}
          onClick={() => setTab("search")}
        >
          1. Places &amp; Menus ({places.length})
        </button>
        <button
          className={`tab ${tab === "groups" ? "active" : ""}`}
          onClick={() => setTab("groups")}
        >
          2. Groups &amp; Spending Caps ({groups.length})
        </button>
        <button
          className={`tab ${tab === "planner" ? "active" : ""}`}
          onClick={() => setTab("planner")}
        >
          3. AI Trip Planner (2 Confirmations)
        </button>
      </nav>

      {tab === "search" && (
        <div>
          <div className="card">
            <h2>Search Checked Places</h2>
            <div className="row">
              <div className="field">
                <label>Keyword</label>
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="museum, pho..."
                />
              </div>
              <div className="field">
                <label>Type</label>
                <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                  <option value="">All types</option>
                  {filterOpts.types.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>District</label>
                <select value={districtFilter} onChange={(e) => setDistrictFilter(e.target.value)}>
                  <option value="">All districts</option>
                  {filterOpts.districts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Weekday</label>
                <select value={weekdayFilter} onChange={(e) => setWeekdayFilter(e.target.value)}>
                  <option value="">Any day</option>
                  {["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Open at (HH:MM)</label>
                <input
                  value={timeFilter}
                  onChange={(e) => setTimeFilter(e.target.value)}
                  placeholder="13:00"
                />
              </div>
              <div className="field">
                <label>Price Level</label>
                <select
                  value={priceLevelFilter}
                  onChange={(e) => setPriceLevelFilter(e.target.value)}
                >
                  <option value="">Any</option>
                  {filterOpts.priceLevels.map((pl) => (
                    <option key={pl} value={pl}>
                      Level {pl}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Setting</label>
                <select value={settingFilter} onChange={(e) => setSettingFilter(e.target.value)}>
                  <option value="">Indoor &amp; Outdoor</option>
                  <option value="indoor">Indoor</option>
                  <option value="outdoor">Outdoor</option>
                </select>
              </div>
              <button className="primary" onClick={() => void loadPlaces()}>
                Search
              </button>
            </div>
          </div>

          <div className="grid-2">
            <div className="card" style={{ maxHeight: 620, overflowY: "auto" }}>
              <h3>Results ({places.length})</h3>
              {places.map((p) => (
                <div
                  key={p.id}
                  className={`place-item ${selectedPlace?.id === p.id ? "selected" : ""}`}
                  onClick={() => void openPlaceDetail(p.id)}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <strong>
                      {p.id} — {p.name}
                    </strong>
                    <span className="badge">{p.setting}</span>
                  </div>
                  <div style={{ fontSize: "0.85rem", color: "#475569" }}>
                    {p.type} · {p.district} · Price level {p.priceLevel ?? "-"} · {p.menuCount} menu
                    item(s)
                  </div>
                </div>
              ))}
            </div>

            <div className="card">
              {selectedPlace ? (
                <div>
                  <h3>
                    {selectedPlace.id}: {selectedPlace.name}
                  </h3>
                  {selectedPlace.nameEn && (
                    <p style={{ marginTop: -8, color: "#475569" }}>{selectedPlace.nameEn}</p>
                  )}
                  <p>{selectedPlace.description}</p>
                  <p>
                    <strong>Address:</strong> {selectedPlace.address} ({selectedPlace.district})
                  </p>
                  <p>
                    <strong>Setting:</strong> {selectedPlace.setting} ·{" "}
                    <strong>Price level:</strong> {selectedPlace.priceLevel ?? "-"} ·{" "}
                    <strong>Checked:</strong> {selectedPlace.checkedOn}
                  </p>
                  {selectedPlace.lat !== null && selectedPlace.lon !== null && (
                    <p>
                      <a
                        href={`https://www.openstreetmap.org/?mlat=${selectedPlace.lat}&mlon=${selectedPlace.lon}#map=16/${selectedPlace.lat}/${selectedPlace.lon}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View on OpenStreetMap ({selectedPlace.lat}, {selectedPlace.lon})
                      </a>
                    </p>
                  )}
                  <h4>Opening hours (every period)</h4>
                  <table>
                    <tbody>
                      {selectedPlace.openHours &&
                        (["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const).map((day) => (
                          <tr key={day}>
                            <td style={{ width: 60 }}>
                              <strong>{day}</strong>
                            </td>
                            <td>
                              {selectedPlace.openHours?.[day]?.length
                                ? selectedPlace.openHours[day]
                                    .map(([o, c]) => `${fmtMin(o)}-${fmtMin(c)}`)
                                    .join(", ")
                                : "Closed"}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                  {selectedPlace.openingHoursNote && (
                    <p style={{ fontSize: "0.85rem", color: "#475569" }}>
                      Note: {selectedPlace.openingHoursNote}
                    </p>
                  )}
                  <h4>Menu &amp; Tickets ({selectedPlace.menu.length})</h4>
                  <table>
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Item</th>
                        <th>Kind</th>
                        <th>Price</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedPlace.menu.map((item) => (
                        <tr key={item.id}>
                          <td className="mono">{item.id}</td>
                          <td>{item.name}</td>
                          <td>{item.kind}</td>
                          <td>{fmtVnd(item.priceVnd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p style={{ color: "#475569" }}>
                  Select a place on the left to view opening hours and menu.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "groups" && (
        <div>
          {!user ? (
            <div className="card">Sign in above to view or create groups.</div>
          ) : (
            <>
              {groupErr && <div className="alert-red">{groupErr}</div>}
              {groupMsg && <div className="alert-ok">{groupMsg}</div>}

              <div className="grid-2">
                <div className="card">
                  <h3>Create Group</h3>
                  <div className="row">
                    <div className="field">
                      <label>Group Name</label>
                      <input
                        value={newGroupName}
                        onChange={(e) => setNewGroupName(e.target.value)}
                        placeholder="Weekend in Saigon"
                      />
                    </div>
                    <div className="field">
                      <label>Group Total (VND)</label>
                      <input
                        type="number"
                        value={newGroupTotal}
                        onChange={(e) => setNewGroupTotal(e.target.value)}
                      />
                    </div>
                    <button className="primary" onClick={() => void handleCreateGroup()}>
                      Create
                    </button>
                  </div>
                </div>

                <div className="card">
                  <h3>Join by Invite Link / Code</h3>
                  <div className="row">
                    <div className="field" style={{ flex: 1 }}>
                      <label>Invite Code or Link</label>
                      <input
                        value={inviteInput}
                        onChange={(e) => setInviteInput(e.target.value)}
                        placeholder="inv-hcm-weekend-2026"
                      />
                    </div>
                    <button className="primary" onClick={() => void handleJoinByInvite()}>
                      Join Group
                    </button>
                  </div>
                </div>
              </div>

              {groups.map((g) => (
                <div key={g.id} className="card">
                  <div
                    style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap" }}
                  >
                    <h3>
                      {g.name} <span className="mono">({g.id})</span>
                    </h3>
                    <div>
                      <span className="badge">Total: {fmtVnd(g.groupTotalVnd)}</span>{" "}
                      <span className="badge warn">Lowest cap: {fmtVnd(g.lowestCapVnd)}</span>
                    </div>
                  </div>
                  <p>
                    <strong>Invite link:</strong>{" "}
                    <code className="mono">
                      {typeof window !== "undefined"
                        ? `${window.location.origin}${g.invitePath}`
                        : g.invitePath}
                    </code>
                  </p>
                  <table>
                    <thead>
                      <tr>
                        <th>Member</th>
                        <th>Personal Cap</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.members.map((m) => (
                        <tr key={m.userId}>
                          <td>
                            {m.displayName} <span className="mono">({m.userId})</span>
                            {m.userId === user.id && <span className="badge ok"> you</span>}
                          </td>
                          <td>{fmtVnd(m.capVnd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="row" style={{ marginTop: 12 }}>
                    <div className="field">
                      <label>Set YOUR cap only (VND)</label>
                      <input
                        type="number"
                        value={capDraft}
                        onChange={(e) => setCapDraft(e.target.value)}
                        placeholder="350000"
                      />
                    </div>
                    <button className="primary" onClick={() => void handleSetMyCap(g.id, false)}>
                      Save my cap
                    </button>
                    <button onClick={() => void handleSetMyCap(g.id, true)}>Clear my cap</button>
                    <div className="field">
                      <label>Update group total (VND)</label>
                      <input
                        type="number"
                        value={totalDraft}
                        onChange={(e) => setTotalDraft(e.target.value)}
                        placeholder={String(g.groupTotalVnd)}
                      />
                    </div>
                    <button onClick={() => void handleUpdateGroupTotal(g.id)}>Update total</button>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {tab === "planner" && (
        <div>
          {!user ? (
            <div className="card">Sign in above to run the AI Travel Planner agent.</div>
          ) : (
            <>
              {plannerErr && <div className="alert-red">{plannerErr}</div>}
              {plannerMsg && <div className="alert-ok">{plannerMsg}</div>}
              {activePlan?.limitWarning && (
                <div className="alert-red">
                  <strong>RED WARNING (Agent Limit Reached):</strong> {activePlan.limitWarning}
                </div>
              )}

              <div className="card">
                <h2>New Trip Request (Step 1: Propose 8–12 Places)</h2>
                <div className="row">
                  <div className="field">
                    <label>Mode</label>
                    <select
                      value={planMode}
                      onChange={(e) => setPlanMode(e.target.value as "group" | "individual")}
                    >
                      <option value="group">Group</option>
                      <option value="individual">Individual</option>
                    </select>
                  </div>
                  {planMode === "group" ? (
                    <div className="field">
                      <label>Group</label>
                      <select value={planGroupId} onChange={(e) => setPlanGroupId(e.target.value)}>
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name} (total {fmtVnd(g.groupTotalVnd)}, lowest cap{" "}
                            {fmtVnd(g.lowestCapVnd)})
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="field">
                      <label>Individual Budget (VND)</label>
                      <input
                        type="number"
                        value={indBudget}
                        onChange={(e) => setIndBudget(e.target.value)}
                      />
                    </div>
                  )}
                  <div className="field">
                    <label>Date</label>
                    <input
                      type="date"
                      value={planDate}
                      onChange={(e) => setPlanDate(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>From</label>
                    <input value={planFrom} onChange={(e) => setPlanFrom(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>To</label>
                    <input value={planTo} onChange={(e) => setPlanTo(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Starting Point</label>
                    <select
                      value={startingPoint}
                      onChange={(e) => setStartingPoint(e.target.value)}
                    >
                      {startOptions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.id} — {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void handleProposePlaces()}
                  >
                    {busy ? "Running agent..." : "Propose 8–12 Places"}
                  </button>
                </div>
              </div>

              {activePlan && (
                <div className="card">
                  <div
                    style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap" }}
                  >
                    <h3>
                      Plan <span className="mono">{activePlan.id}</span> (v{activePlan.version})
                    </h3>
                    <span
                      className={`badge ${
                        activePlan.status === "saved"
                          ? "ok"
                          : activePlan.status === "draft"
                            ? "warn"
                            : ""
                      }`}
                    >
                      {activePlan.status === "saved"
                        ? "SAVED & SHARED WITH GROUP"
                        : activePlan.status === "draft"
                          ? "DRAFT (PRIVATE — NOT SHARED YET)"
                          : "AWAITING PLACE CONFIRMATION (STEP 1)"}
                    </span>
                  </div>

                  {activePlan.candidates.length > 0 && (
                    <div style={{ marginTop: 12 }}>
                      <h4>
                        Confirmation 1: Pin or Remove Proposed Places (
                        {activePlan.candidates.length})
                      </h4>
                      <table>
                        <thead>
                          <tr>
                            <th>Place</th>
                            <th>Score</th>
                            <th>Frame</th>
                            <th>Reasoning</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activePlan.candidates.map((c) => {
                            const isPinned = pinnedIds.includes(c.placeId);
                            const isRemoved = removedIds.includes(c.placeId);
                            return (
                              <tr key={c.placeId} style={{ opacity: isRemoved ? 0.45 : 1 }}>
                                <td>
                                  <strong>{c.placeId}</strong> {c.name} ({c.district}, {c.setting})
                                </td>
                                <td>{c.score}/10</td>
                                <td>{c.timeOfDay}</td>
                                <td>{c.reasoning}</td>
                                <td>
                                  {activePlan.ownerId === user.id && (
                                    <div className="row">
                                      <button
                                        className={isPinned ? "primary" : ""}
                                        onClick={() => togglePin(c.placeId)}
                                      >
                                        {isPinned ? "Pinned" : "Pin"}
                                      </button>
                                      <button
                                        className={isRemoved ? "danger" : ""}
                                        onClick={() => toggleRemove(c.placeId)}
                                      >
                                        {isRemoved ? "Removed" : "Remove"}
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {activePlan.ownerId === user.id && (
                        <div style={{ marginTop: 12 }}>
                          <button
                            className="primary"
                            disabled={busy}
                            onClick={() => void handleConfirmPlaces()}
                          >
                            {busy ? "Building schedule..." : "Confirm Places & Build Schedule"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {activePlan.status !== "awaiting_place_confirmation" && (
                    <div style={{ marginTop: 20 }}>
                      <h4>Confirmation 2: Review Schedule, Spending &amp; Save</h4>
                      <p>
                        <strong>Computed Cost (plain code):</strong> Total{" "}
                        <strong>{fmtVnd(activePlan.totalVnd)}</strong> · Per person:{" "}
                        {Object.entries(activePlan.perPersonCost)
                          .map(([m, v]) => `${m}: ${fmtVnd(v)}`)
                          .join(" | ")}
                      </p>

                      {violations.length > 0 && (
                        <div className="alert-red">
                          <strong>Backend Validator Violations ({violations.length}):</strong>
                          <ul>
                            {violations.map((v, i) => (
                              <li key={i}>
                                <code>[{v.code}]</code> {v.message}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <table>
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Time</th>
                            <th>Place</th>
                            <th>Items</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activePlan.stops.map((s, i) => (
                            <tr key={i}>
                              <td>{s.date}</td>
                              <td className="mono">
                                {s.start}–{s.end}
                              </td>
                              <td className="mono">{s.place}</td>
                              <td className="mono">
                                {s.items
                                  .map(
                                    (it) =>
                                      `${it.item}${it.qty && it.qty > 1 ? ` x${it.qty}` : ""}${it.for ? ` (${it.for.join(",")})` : ""}`,
                                  )
                                  .join(", ")}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      {activePlan.ownerId === user.id && (
                        <div style={{ marginTop: 14 }}>
                          <label style={{ fontWeight: 600, fontSize: "0.85rem" }}>
                            Edit stops manually (re-validated in backend on Save):
                          </label>
                          <textarea
                            className="mono"
                            rows={7}
                            style={{ width: "100%", marginTop: 6 }}
                            value={editableStopsJson}
                            onChange={(e) => setEditableStopsJson(e.target.value)}
                          />
                          <div className="row" style={{ marginTop: 10 }}>
                            <button onClick={() => void handleUpdateDraft()}>
                              Update Draft &amp; Check Validator
                            </button>
                            <button className="primary" onClick={() => void handleSavePlan()}>
                              Save &amp; Share with Group
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {activeRunLog && (
                    <details style={{ marginTop: 18 }}>
                      <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                        Run Log ({activeRunLog.model} · {activeRunLog.toolLog.length} tool calls ·{" "}
                        {activeRunLog.repairRounds} repair rounds · {activeRunLog.seconds}s)
                      </summary>
                      <pre
                        className="mono"
                        style={{
                          background: "#f1f5f9",
                          padding: 12,
                          borderRadius: 6,
                          overflowX: "auto",
                          maxHeight: 280,
                        }}
                      >
                        {JSON.stringify(activeRunLog, null, 2)}
                      </pre>
                    </details>
                  )}
                </div>
              )}

              <div className="card">
                <h3>Visible Plans ({plans.length})</h3>
                <p style={{ fontSize: "0.85rem", color: "#475569", marginTop: -6 }}>
                  You see your own drafts plus schedules saved by members of your groups. Unsaved
                  drafts of other members never appear here.
                </p>
                {plans.length === 0 ? (
                  <p style={{ color: "#475569" }}>No plans visible yet.</p>
                ) : (
                  <table>
                    <thead>
                      <tr>
                        <th>Plan ID</th>
                        <th>Owner</th>
                        <th>Dates</th>
                        <th>Status</th>
                        <th>Total</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {plans.map((p) => (
                        <tr key={p.id}>
                          <td className="mono">{p.id}</td>
                          <td className="mono">{p.ownerId}</td>
                          <td>{p.dates.join(", ")}</td>
                          <td>
                            <span className={`badge ${p.status === "saved" ? "ok" : "warn"}`}>
                              {p.status}
                            </span>
                          </td>
                          <td>{fmtVnd(p.totalVnd)}</td>
                          <td>
                            <button onClick={() => void selectPlan(p.id)}>Open</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <footer className="footer">
        <strong>Data &amp; service attributions:</strong> Map data and routing ©{" "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          OpenStreetMap
        </a>{" "}
        contributors (ODbL) &amp; OSRM · Place media via{" "}
        <a href="https://commons.wikimedia.org/" target="_blank" rel="noreferrer">
          Wikimedia Commons
        </a>{" "}
        · Weather forecasts by{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo
        </a>{" "}
        (CC BY 4.0).
      </footer>
    </div>
  );
}
