import { firebaseConfig } from "./firebase-config.js";

const DEMO = new URLSearchParams(location.search).has("demo");
const CONFIGURED = !firebaseConfig.apiKey.startsWith("PASTE");

const PALETTE = [
  "#d8432e", // bauhaus red
  "#e8b820", // yellow
  "#2f5fa8", // blue
  "#c9a24a", // gold
  "#2a8c82", // teal
  "#c46a3c", // terracotta
  "#7d9a6a", // sage
  "#7a4a7a", // plum
  "#e6dcc6", // ivory
  "#8a8f98", // slate
];

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $("#view");

const state = {
  user: null,
  route: "timer",
  tasks: [],
  running: [],       // entries with no end, newest first
  nowWeek: [],       // entries for the current week (timer page totals)
  viewWeek: [],      // entries for the week shown on the week page
  weekStart: startOfWeek(new Date()),
  nowWeekKey: 0,
  showArchived: false,
  calScroll: { key: null, top: 0 },
  lastWeekRender: 0,
  summary: null,     // entries for the summary range; null while loading
  summaryRange: loadPref("summaryRange", "12w"),
  customFrom: loadPref("customFrom", ""),   // "YYYY-MM-DD"
  customTo: loadPref("customTo", ""),
  lastSummaryRender: 0,
};

// [key, label, weeks] — null weeks means all time
const RANGES = [["4w", "4 wks", 4], ["12w", "12 wks", 12], ["26w", "6 mo", 26], ["52w", "1 yr", 52], ["all", "All", null]];

let store = null;
let unsubs = [];
let unsubNowWeek = null;
let unsubViewWeek = null;
let unsubSummary = null;

/* ─── Boot ─────────────────────────────────────────── */

if (DEMO) store = await import("./store-demo.js");
else if (CONFIGURED) store = await import("./store-firebase.js");

if (!store) {
  showScreen("setup");
} else {
  store.onAuth((user) => (user ? startSession(user) : endSession()));
}

function showScreen(name) {
  for (const s of ["loading", "setup", "login", "app"]) $(`#screen-${s}`).hidden = s !== name;
}

function startSession(user) {
  endSubscriptions();
  state.user = user;
  showScreen("app");
  unsubs.push(store.watchTasks((t) => { state.tasks = t; render(); }, onErr));
  unsubs.push(store.watchRunning((r) => { state.running = r.sort((a, b) => b.start - a.start); render(); }, onErr));
  subscribeNowWeek();
  subscribeViewWeek();
  route();
}

function endSession() {
  endSubscriptions();
  state.user = null;
  state.tasks = state.running = state.nowWeek = state.viewWeek = [];
  view.innerHTML = "";
  showScreen("login");
}

function endSubscriptions() {
  unsubs.forEach((u) => u());
  unsubs = [];
  unsubNowWeek?.();
  unsubViewWeek?.();
  unsubSummary?.();
  unsubNowWeek = unsubViewWeek = unsubSummary = null;
  state.summary = null;
}

// A range query on `start` misses entries that began before the week; the pad catches overnight ones.
function watchWeek(ws, cb) {
  return store.watchRange(addDays(ws, -2), addDays(ws, 7), cb, onErr);
}

function subscribeNowWeek() {
  unsubNowWeek?.();
  const ws = startOfWeek(new Date());
  state.nowWeekKey = ws.getTime();
  unsubNowWeek = watchWeek(ws, (list) => { state.nowWeek = list; render(); });
}

function subscribeViewWeek() {
  unsubViewWeek?.();
  state.viewWeek = [];
  unsubViewWeek = watchWeek(state.weekStart, (list) => { state.viewWeek = list; render(); });
}

// Presets: week-aligned, ending with the current week; start is null for "all time".
// Custom: whole days from customFrom through customTo (inclusive).
function summaryBounds() {
  if (state.summaryRange === "custom") {
    const [a, b] = customDates();
    return { start: a, end: addDays(b, 1), custom: true };
  }
  const thisWeek = startOfWeek(new Date());
  const weeks = (RANGES.find((r) => r[0] === state.summaryRange) || RANGES[1])[2];
  return { start: weeks ? addDays(thisWeek, -7 * (weeks - 1)) : null, end: addDays(thisWeek, 7) };
}

// Only listens while the summary page is open, so long ranges don't stream in the background.
function subscribeSummary() {
  unsubSummary?.();
  state.summary = null;
  const { start, end } = summaryBounds();
  const from = start ? addDays(start, -2) : new Date(2000, 0, 1);
  unsubSummary = store.watchRange(from, end, (list) => { state.summary = list; render(); }, onErr);
}

// Custom range dates, defaulting to the 1st of this month → today, and swapped if entered backwards.
function customDates() {
  const today = startOfDay(new Date());
  let a = fromDateInput(state.customFrom) || new Date(today.getFullYear(), today.getMonth(), 1);
  let b = fromDateInput(state.customTo) || today;
  if (a > b) [a, b] = [b, a];
  return [a, b];
}

function unsubscribeSummary() {
  unsubSummary?.();
  unsubSummary = null;
  state.summary = null;
}

/* ─── Login ─────────────────────────────────────────── */

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const btn = $("button[type=submit]", f);
  $("#loginErr").textContent = "";
  btn.disabled = true;
  try {
    await store.signIn(f.username.value, f.password.value);
    f.password.value = "";
  } catch (ex) {
    $("#loginErr").textContent = ex.code === "auth/too-many-requests"
      ? "Too many attempts. Try again in a few minutes."
      : ex.code === "auth/network-request-failed"
        ? "Can't reach the server. Check your connection."
        : "Incorrect username or password.";
  } finally {
    btn.disabled = false;
  }
});

/* ─── Routing & rendering ─────────────────────────────────────────── */

function route() {
  const r = location.hash.replace(/^#\/?/, "");
  state.route = ["week", "summary"].includes(r) ? r : "timer";
  $$(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === state.route));
  if (state.route === "summary") { if (!unsubSummary) subscribeSummary(); }
  else unsubscribeSummary();
  hideTip();
  view.innerHTML = "";
  render();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", () => state.user && route());

let raf = 0;
function render() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    if (!state.user) return;
    if (drag) { drag.pendingRender = true; return; } // don't wipe the calendar mid-drag
    if (state.route === "week") renderWeek();
    else if (state.route === "summary") renderSummary();
    else renderTimer();
  });
}

/* ─── Timer page ─────────────────────────────────────────── */

function renderTimer() {
  const active = state.tasks.filter((t) => !t.archived);
  const archived = state.tasks.filter((t) => t.archived);
  const run = state.running[0];
  const runTask = run && taskById(run.taskId);
  const runningId = run?.taskId;

  view.innerHTML = `
    <section class="now ${run ? "is-on" : ""}" style="--c:${runTask?.color || "var(--gold)"}">
      ${raysSvg()}
      <div class="now-inner">
        <p class="eyebrow">${run ? "Now running" : "Idle"}</p>
        <h1 class="now-name">${run ? esc(runTask?.name || "Unknown task") : "Choose a task to begin"}</h1>
        <div class="now-clock" data-clock>00:00:00</div>
        ${run ? `
          <div class="now-actions">
            <button class="btn" data-action="edit-entry" data-id="${run.id}">Adjust</button>
            <button class="btn btn-primary" data-action="stop">Stop</button>
          </div>` : ""}
      </div>
    </section>

    <h2 class="section-title">Tasks</h2>
    <div class="tiles">
      ${active.map((t) => tileHtml(t, t.id === runningId)).join("")}
      <button class="tile tile-add" data-action="new-task"><span class="plus">+</span>New task</button>
    </div>

    ${archived.length ? `
      <button class="archived-toggle" data-action="toggle-archived">
        ${state.showArchived ? "Hide" : "Show"} archived (${archived.length})
      </button>
      ${state.showArchived ? `<div class="tiles tiles-archived">${archived.map((t) => tileHtml(t, false, true)).join("")}</div>` : ""}
    ` : ""}

    <section class="day-total">
      <h2 class="section-title">Today</h2>
      <div class="day-total-row">
        <div>
          <p class="eyebrow">${fmtDate(new Date(), { weekday: "long", month: "short", day: "numeric" })}</p>
          <div class="day-total-num" data-day-total>0m</div>
        </div>
        <div class="day-total-meta" data-day-meta></div>
      </div>
      <div class="stack" data-day-stack aria-hidden="true"></div>
      <ul class="day-legend" data-day-legend></ul>
    </section>
  `;
  updateLive();
}

function tileHtml(t, running, archived = false) {
  return `
    <article class="tile ${running ? "is-running" : ""} ${archived ? "is-archived" : ""}" style="--c:${t.color};--on:${onColor(t.color)}">
      <button class="tile-edit" data-action="edit-task" data-id="${t.id}" aria-label="Edit ${esc(t.name)}">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>
      </button>
      <h3 class="tile-name">${esc(t.name)}</h3>
      <dl class="tile-stats">
        <div><dt>Today</dt><dd data-today="${t.id}">0m</dd></div>
        <div><dt>Week</dt><dd data-week="${t.id}">0m</dd></div>
      </dl>
      <div class="tile-foot">
        <span class="tile-status">${archived ? "Archived" : running ? `Running<br><span data-elapsed></span>` : "Stopped"}</span>
        ${archived ? "" : `
          <button class="toggle" data-action="toggle" data-id="${t.id}" aria-label="${running ? "Stop" : "Start"} ${esc(t.name)}"><i></i></button>`}
      </div>
    </article>`;
}

// Cheap per-second update of clocks and totals without rebuilding the DOM.
function updateLive() {
  const run = state.running[0];
  const runTask = run && taskById(run.taskId);
  document.title = run ? `${fmtClock(Date.now() - run.start)} · ${runTask?.name || "Tempo"}` : "Tempo";
  if (state.route !== "timer") return;

  const now = new Date();
  const d0 = startOfDay(now), d1 = addDays(d0, 1);
  const w0 = startOfWeek(now), w1 = addDays(w0, 7);
  const today = {}, week = {};
  for (const e of merged(state.nowWeek)) {
    today[e.taskId] = (today[e.taskId] || 0) + overlap(e, d0, d1);
    week[e.taskId] = (week[e.taskId] || 0) + overlap(e, w0, w1);
  }
  $$("[data-today]", view).forEach((el) => { el.textContent = fmtDur(today[el.dataset.today] || 0); });
  $$("[data-week]", view).forEach((el) => { el.textContent = fmtDur(week[el.dataset.week] || 0); });
  const elapsed = run ? fmtClock(now - run.start) : "00:00:00";
  const clock = $("[data-clock]", view);
  if (clock) clock.textContent = elapsed;
  $$("[data-elapsed]", view).forEach((el) => { el.textContent = elapsed; });

  // Today's total, across every task (archived/deleted included, so it always matches the week view).
  const dayRows = Object.entries(today).filter(([, ms]) => ms >= 1000)
    .map(([id, ms]) => ({ task: taskById(id) || unknownTask(id), ms }))
    .sort((a, b) => b.ms - a.ms);
  const dayMs = dayRows.reduce((a, r) => a + r.ms, 0);
  const weekMs = Object.values(week).reduce((a, b) => a + b, 0);
  const totalEl = $("[data-day-total]", view);
  if (!totalEl) return;
  totalEl.textContent = fmtDur(dayMs);
  $("[data-day-meta]", view).innerHTML = `${dayRows.length} task${dayRows.length === 1 ? "" : "s"} today<br>${fmtDur(weekMs)} this week`;
  $("[data-day-stack]", view).innerHTML = dayRows.map((r) => `<i style="--c:${r.task.color};flex:${r.ms}"></i>`).join("");
  $("[data-day-legend]", view).innerHTML = dayRows.length
    ? dayRows.map((r) => `<li><i class="sw" style="--c:${r.task.color}"></i><span>${esc(r.task.name)}</span><b>${fmtDur(r.ms)}</b></li>`).join("")
    : `<li class="muted">Nothing tracked yet today.</li>`;
}

/* ─── Week page ─────────────────────────────────────────── */

function renderWeek() {
  state.lastWeekRender = Date.now();
  const ws = state.weekStart;
  const bounds = Array.from({ length: 8 }, (_, i) => addDays(ws, i));
  const entries = merged(state.viewWeek);
  const now = new Date();
  const isThisWeek = ws.getTime() === startOfWeek(now).getTime();

  // taskId → [ms per day ×7]
  const matrix = {};
  for (const e of entries) {
    for (let i = 0; i < 7; i++) {
      const ms = overlap(e, bounds[i], bounds[i + 1]);
      if (ms > 0) (matrix[e.taskId] ||= Array(7).fill(0))[i] += ms;
    }
  }
  const rows = Object.entries(matrix)
    .map(([taskId, days]) => ({ task: taskById(taskId) || unknownTask(taskId), days, total: days.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total);
  const dayTotals = Array.from({ length: 7 }, (_, i) => rows.reduce((a, r) => a + r.days[i], 0));
  const weekTotal = dayTotals.reduce((a, b) => a + b, 0);
  const maxRow = rows[0]?.total || 1;
  const activeDays = dayTotals.filter((d) => d > 0).length;

  const we = addDays(ws, 6);
  const sameMonth = ws.getMonth() === we.getMonth();
  const title = `${fmtDate(ws, { month: "short", day: "numeric" })} – ${fmtDate(we, sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" })}`;

  const blocks = (i) => entries.map((e) => {
    const d0 = bounds[i], d1 = bounds[i + 1];
    const s = Math.max(e.start, d0), en = Math.min(e.end || now, d1);
    if (en <= s) return "";
    const span = d1 - d0;
    const top = ((s - d0) / span) * 100, h = ((en - s) / span) * 100;
    const t = taskById(e.taskId) || unknownTask(e.taskId);
    const tiny = (en - s) < 30 * 60000;
    return `<button class="blk ${e.end ? "" : "is-live"} ${tiny ? "tiny" : ""}" data-action="edit-entry" data-id="${e.id}"
      style="top:${top}%;height:${h}%;--c:${t.color};--on:${onColor(t.color)}" title="${esc(t.name)} · ${fmtTime(e.start)}–${e.end ? fmtTime(e.end) : "now"}">
      <span>${esc(t.name)}</span><span class="blk-dur">${fmtDur(overlap(e, d0, d1))}</span></button>`;
  }).join("");

  const nowLine = (i) => {
    if (now < bounds[i] || now >= bounds[i + 1]) return "";
    return `<div class="now-line" style="top:${((now - bounds[i]) / (bounds[i + 1] - bounds[i])) * 100}%"></div>`;
  };

  view.innerHTML = `
    <div class="week-head">
      <button class="icon-btn" data-action="week" data-dir="-1" aria-label="Previous week">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M15 5l-7 7 7 7"/></svg>
      </button>
      <div>
        <p class="eyebrow">${isThisWeek ? "This week" : ws.getFullYear()}</p>
        <h1>${title}</h1>
      </div>
      <button class="icon-btn" data-action="week" data-dir="1" aria-label="Next week">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 5l7 7-7 7"/></svg>
      </button>
    </div>
    <div class="week-actions">
      ${isThisWeek ? "" : `<button class="btn" data-action="week" data-dir="0">Today</button>`}
      <button class="btn" data-action="add-entry">+ Add time</button>
    </div>

    <div class="summary">
      <div>
        <p class="eyebrow">Total</p>
        <div class="total-big">${fmtHours(weekTotal)}<small>h</small></div>
      </div>
      <div class="summary-meta">
        ${rows.length} task${rows.length === 1 ? "" : "s"} · ${activeDays} day${activeDays === 1 ? "" : "s"}<br>
        ${activeDays ? `${fmtDur(weekTotal / activeDays)} per active day` : "No time logged"}
      </div>
    </div>
    <div class="stack" aria-hidden="true">
      ${rows.map((r) => `<i style="--c:${r.task.color};flex:${r.total}"></i>`).join("")}
    </div>

    <section class="cal">
      <div class="cal-grid cal-head">
        <div></div>
        ${bounds.slice(0, 7).map((d, i) => `
          <div class="cal-dh ${sameDay(d, now) ? "is-today" : ""}">
            <span>${fmtDate(d, { weekday: "short" })}</span>
            <b>${d.getDate()}</b>
            <em>${dayTotals[i] ? fmtHM(dayTotals[i]) : "–"}</em>
          </div>`).join("")}
      </div>
      <div class="cal-scroll">
        <div class="cal-grid cal-body">
          <div class="cal-gutter">
            ${Array.from({ length: 23 }, (_, k) => `<span style="top:${((k + 1) / 24) * 100}%">${hourLabel(k + 1)}</span>`).join("")}
          </div>
          ${bounds.slice(0, 7).map((d, i) => `
            <div class="cal-col ${sameDay(d, now) ? "is-today" : ""}" data-day="${i}">${blocks(i)}${nowLine(i)}</div>`).join("")}
        </div>
      </div>
    </section>

    <h2 class="section-title">Breakdown</h2>
    ${rows.length ? `
      <ul class="bd">
        ${rows.map((r) => `
          <li style="--c:${r.task.color}">
            <i class="sw"></i>
            <span class="bd-name">${esc(r.task.name)}</span>
            <span class="bd-time">${fmtDur(r.total)}</span>
            <span class="bd-pct">${Math.round((r.total / weekTotal) * 100)}%</span>
            <div class="bd-bar"><b style="width:${(r.total / maxRow) * 100}%"></b></div>
          </li>`).join("")}
      </ul>
      <div class="matrix-wrap">
        <table class="matrix">
          <thead><tr><th>Task</th>${bounds.slice(0, 7).map((d) => `<th>${fmtDate(d, { weekday: "short" })}</th>`).join("")}<th>Total</th></tr></thead>
          <tbody>
            ${rows.map((r) => `
              <tr>
                <td><i class="sw" style="--c:${r.task.color}"></i>${esc(r.task.name)}</td>
                ${r.days.map((ms) => `<td class="${ms ? "" : "zero"}">${ms ? fmtHM(ms) : "·"}</td>`).join("")}
                <td class="col-total">${fmtHM(r.total)}</td>
              </tr>`).join("")}
          </tbody>
          <tfoot><tr><td>Total</td>${dayTotals.map((ms) => `<td>${ms ? fmtHM(ms) : "·"}</td>`).join("")}<td>${fmtHM(weekTotal)}</td></tr></tfoot>
        </table>
      </div>` : `<p class="empty">Nothing recorded this week. Tap the calendar to add time.</p>`}
  `;

  // Keep the calendar's scroll position across re-renders; on a new week, jump to the first entry (or 7am).
  const sc = $(".cal-scroll", view);
  const key = ws.getTime();
  if (state.calScroll.key !== key) {
    const earliest = entries.filter((e) => e.start >= ws).reduce((m, e) => Math.min(m, e.start.getHours()), 7);
    sc.scrollTop = (Math.max(0, earliest - 1) / 24) * sc.scrollHeight;
    state.calScroll = { key, top: sc.scrollTop };
  } else {
    sc.scrollTop = state.calScroll.top;
  }
  sc.addEventListener("scroll", () => { state.calScroll.top = sc.scrollTop; }, { passive: true });
}

/* ─── Summary page ─────────────────────────────────────────── */

function renderSummary() {
  state.lastSummaryRender = Date.now();

  // The range controls are built once per visit and only synced afterwards, so date pickers
  // keep focus while their results below are redrawn.
  if (!$("#sum-body", view)) {
    const [a, b] = customDates();
    state.customFrom = toDateInput(a);   // keep state in step with what the boxes show
    state.customTo = toDateInput(b);
    view.innerHTML = `
      <div class="summary-head">
        <div>
          <p class="eyebrow">Summary</p>
          <h1 data-sum-title></h1>
        </div>
        <div class="seg" role="group" aria-label="Time range">
          ${[...RANGES, ["custom", "Custom"]].map(([k, label]) => `<button data-action="range" data-range="${k}">${label}</button>`).join("")}
        </div>
      </div>
      <div class="custom-range" data-custom-row>
        <label class="field"><span>From</span><input type="date" name="from" value="${toDateInput(a)}"></label>
        <label class="field"><span>To</span><input type="date" name="to" value="${toDateInput(b)}"></label>
      </div>
      <div id="sum-body"></div>`;
  }
  $("[data-sum-title]", view).textContent = summaryTitle();
  $$("[data-range]", view).forEach((btn) => {
    const on = btn.dataset.range === state.summaryRange;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on);
  });
  $("[data-custom-row]", view).hidden = state.summaryRange !== "custom";
  const body = $("#sum-body", view);

  if (state.summary === null) {
    body.innerHTML = `<p class="empty">Loading…</p>`;
    return;
  }

  const now = new Date();
  const today0 = startOfDay(now);
  const tomorrow = addDays(today0, 1);
  const entries = merged(state.summary);
  const bounds = summaryBounds();
  const end = bounds.end;
  const firstStart = entries.reduce((m, e) => (e.start < m ? e.start : m), now);
  const custom = !!bounds.custom;
  // Presets average from the later of the range start and the week you started tracking;
  // a custom range is taken exactly as chosen.
  const effStart = custom ? bounds.start
    : bounds.start && bounds.start > startOfWeek(firstStart) ? bounds.start : startOfWeek(firstStart);
  const effEnd = end < tomorrow ? end : tomorrow;   // days that haven't happened yet don't count
  const daysInPeriod = Math.max(1, Math.round((effEnd - effStart) / 864e5));
  const WEEK_MS = 7 * 864e5;
  // A custom range under a week counts as one week, so the weekly average never exceeds the total.
  const weeksCount = custom ? Math.max(1, daysInPeriod / 7) : Math.max(1, Math.round((startOfWeek(now) - effStart) / WEEK_MS) + 1);
  const byMonth = weeksCount > 60;

  const taskMs = {}, taskSessions = {}, dayMs = {}, weekMs = {}, bucket = {};
  const weekdayMs = Array(7).fill(0);
  for (const e of entries) {
    const eEnd = e.end || now;
    let d = startOfDay(e.start < effStart ? effStart : e.start);
    let counted = false;
    while (d < eEnd && d < end) {
      const next = addDays(d, 1);
      const ms = overlap(e, d, next);
      if (ms > 0) {
        counted = true;
        const dk = d.getTime();
        const wk = startOfWeek(d).getTime();
        const bk = byMonth ? new Date(d.getFullYear(), d.getMonth(), 1).getTime() : wk;
        taskMs[e.taskId] = (taskMs[e.taskId] || 0) + ms;
        dayMs[dk] = (dayMs[dk] || 0) + ms;
        weekMs[wk] = (weekMs[wk] || 0) + ms;
        ((bucket[bk] ||= {})[e.taskId] = (bucket[bk][e.taskId] || 0) + ms);
        weekdayMs[(d.getDay() + 6) % 7] += ms;
      }
      d = next;
    }
    if (counted) taskSessions[e.taskId] = (taskSessions[e.taskId] || 0) + 1;
  }

  const rows = Object.entries(taskMs)
    .map(([id, ms]) => ({ id, task: taskById(id) || unknownTask(id), ms, sessions: taskSessions[id] || 0 }))
    .sort((a, b) => b.ms - a.ms);
  const total = rows.reduce((a, r) => a + r.ms, 0);

  if (!total) {
    body.innerHTML = `<p class="empty">No time recorded in this range.</p>`;
    return;
  }

  // Headline numbers
  const activeDays = Object.values(dayMs).filter((ms) => ms > 0).length;
  const [bestWeekKey, bestWeekMs] = Object.entries(weekMs).reduce((m, kv) => (kv[1] > m[1] ? kv : m), [null, 0]);
  const avgWeek = total / weeksCount;
  const stats = [
    ["Total", `${fmtHours(total)}<small>h</small>`,
      custom ? `${daysInPeriod} day${daysInPeriod === 1 ? "" : "s"}` : `${weeksCount} week${weeksCount === 1 ? "" : "s"}`],
    ["Avg / week", `${fmtHours(avgWeek)}<small>h</small>`, custom ? (daysInPeriod < 7 ? "range under a week" : `over ${+weeksCount.toFixed(1)} weeks`) : "incl. this week"],
    ["Avg / active day", fmtDur(total / activeDays), `${activeDays} of ${daysInPeriod} days`],
    ["Best week", `${fmtHours(bestWeekMs)}<small>h</small>`, bestWeekKey ? `Week of ${fmtDate(new Date(+bestWeekKey), { month: "short", day: "numeric" })}` : ""],
  ];

  // Trend buckets: weekly, or monthly for very long ranges
  const buckets = [];
  for (let b = byMonth ? new Date(effStart.getFullYear(), effStart.getMonth(), 1) : startOfWeek(effStart);
    b < effEnd;
    b = byMonth ? new Date(b.getFullYear(), b.getMonth() + 1, 1) : addDays(b, 7)) {
    const per = bucket[b.getTime()] || {};
    const segs = rows.filter((r) => per[r.id]).map((r) => ({ color: r.task.color, name: r.task.name, ms: per[r.id] }));
    const sum = segs.reduce((a, s) => a + s.ms, 0);
    const label = byMonth ? fmtDate(b, { month: "short", year: "2-digit" }) : fmtDate(b, { month: "short", day: "numeric" });
    buckets.push({
      label, segs, total: sum,
      tip: `${byMonth ? fmtDate(b, { month: "long", year: "numeric" }) : `Week of ${label}`}: ${fmtDur(sum)}` +
        segs.map((s) => `\n${s.name}: ${fmtDur(s.ms)}`).join(""),
    });
  }

  // Weekday averages over the number of each weekday that has passed in the period
  const weekdayCount = Array(7).fill(0);
  for (let d = new Date(effStart); d < effEnd; d = addDays(d, 1)) weekdayCount[(d.getDay() + 6) % 7]++;
  const weekdayBuckets = weekdayMs.map((ms, i) => {
    const avg = weekdayCount[i] ? ms / weekdayCount[i] : 0;
    const name = fmtDate(addDays(startOfWeek(now), i), { weekday: "short" });
    return { label: name, total: avg, segs: avg ? [{ color: "var(--gold)", ms: avg }] : [], tip: `${name}: ${fmtDur(avg)} on average` };
  });

  body.innerHTML = `
    <div class="stats">
      ${stats.map(([label, value, sub]) => `
        <div class="stat"><p class="eyebrow">${label}</p><div class="stat-value">${value}</div><p class="stat-sub">${esc(sub)}</p></div>`).join("")}
    </div>

    <h2 class="section-title">By task</h2>
    <div class="pie-wrap">
      ${donutSvg(rows, total)}
      <ul class="bd pie-legend">
        ${rows.map((r) => `
          <li style="--c:${r.task.color}" data-tip="${esc(`${r.task.name}: ${fmtDur(r.ms)} (${pct(r.ms, total)})`)}">
            <i class="sw"></i>
            <span class="bd-name">${esc(r.task.name)}</span>
            <span class="bd-time">${fmtDur(r.ms)}</span>
            <span class="bd-pct">${pct(r.ms, total)}</span>
          </li>`).join("")}
      </ul>
    </div>

    <h2 class="section-title">${byMonth ? "Per month" : "Per week"}</h2>
    ${barChart(buckets, { avg: byMonth ? 0 : avgWeek })}
    <ul class="chart-legend">
      ${rows.length > 1 ? rows.map((r) => `<li><i class="sw" style="--c:${r.task.color}"></i>${esc(r.task.name)}</li>`).join("") : ""}
      ${byMonth ? "" : `<li class="legend-avg"><i class="dash"></i>Avg ${fmtHours(avgWeek)}h / week</li>`}
    </ul>

    <h2 class="section-title">Average day of week</h2>
    ${barChart(weekdayBuckets, { labelEvery: 1 })}

    <h2 class="section-title">Details</h2>
    <div class="matrix-wrap">
      <table class="matrix summary-table">
        <thead><tr><th>Task</th><th>Total</th><th>Share</th><th>Avg / wk</th><th>Sessions</th><th>Avg session</th></tr></thead>
        <tbody>
          ${rows.map((r) => `
            <tr>
              <td><i class="sw" style="--c:${r.task.color}"></i>${esc(r.task.name)}${r.task.archived ? ` <span class="muted">(archived)</span>` : ""}</td>
              <td class="col-total">${fmtHM(r.ms)}</td>
              <td>${pct(r.ms, total)}</td>
              <td>${fmtHM(r.ms / weeksCount)}</td>
              <td>${r.sessions}</td>
              <td>${fmtHM(r.ms / (r.sessions || 1))}</td>
            </tr>`).join("")}
        </tbody>
        <tfoot><tr><td>Total</td><td>${fmtHM(total)}</td><td>100%</td><td>${fmtHM(avgWeek)}</td>
          <td>${rows.reduce((a, r) => a + r.sessions, 0)}</td><td>${fmtHM(total / (rows.reduce((a, r) => a + r.sessions, 0) || 1))}</td></tr></tfoot>
      </table>
    </div>
  `;
}

function summaryTitle() {
  const { start, end } = summaryBounds();
  const last = addDays(end, -1);
  if (!start) return "All time";
  const opts = { month: "short", day: "numeric" };
  const s = fmtDate(start, start.getFullYear() === last.getFullYear() ? opts : { ...opts, year: "numeric" });
  return `${s} – ${fmtDate(last, { ...opts, year: "numeric" })}`;
}

// Donut with a 2px surface gap between slices; more than 8 tasks fold into "Other".
function donutSvg(rows, total) {
  let slices = rows.map((r) => ({ name: r.task.name, color: r.task.color, ms: r.ms }));
  if (slices.length > 8) {
    const rest = slices.slice(7).reduce((a, s) => a + s.ms, 0);
    slices = [...slices.slice(0, 7), { name: "Other", color: "#5a5750", ms: rest }];
  }
  const R = 92, r = 60, C = 100;
  const pt = (a, rad) => `${(C + rad * Math.sin(a)).toFixed(2)} ${(C - rad * Math.cos(a)).toFixed(2)}`;
  let a0 = 0;
  const paths = slices.map((s) => {
    const tip = esc(`${s.name}: ${fmtDur(s.ms)} (${pct(s.ms, total)})`);
    if (slices.length === 1) {
      return `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="${s.color}" stroke-width="${R - r}" data-tip="${tip}"/>`;
    }
    const a1 = a0 + (s.ms / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M${pt(a0, R)}A${R} ${R} 0 ${large} 1 ${pt(a1, R)}L${pt(a1, r)}A${r} ${r} 0 ${large} 0 ${pt(a0, r)}Z`;
    a0 = a1;
    return `<path d="${d}" fill="${s.color}" data-tip="${tip}"/>`;
  }).join("");
  return `
    <div class="donut">
      <svg viewBox="0 0 200 200" role="img" aria-label="Share of time by task">
        <g stroke="var(--bg)" stroke-width="2" stroke-linejoin="round">${paths}</g>
        <circle cx="${C}" cy="${C}" r="${r - 8}" fill="none" stroke="var(--gold-dim)" stroke-width=".5"/>
      </svg>
      <div class="donut-center"><b>${fmtHours(total)}</b><span>hours</span></div>
    </div>`;
}

// Stacked column chart in HTML so it reflows to any width. Values are ms; the axis is in hours.
function barChart(buckets, { avg = 0, labelEvery = 0 } = {}) {
  const maxMs = Math.max(avg, ...buckets.map((b) => b.total), 3600000);
  const maxH = maxMs / 3600000;
  const step = [0.5, 1, 2, 5, 10, 20, 25, 50, 100].find((s) => maxH / s <= 4) || 200;
  const top = Math.ceil(maxH / step) * step;
  const ticks = [];
  for (let v = step; v <= top + 1e-9; v += step) ticks.push(v);
  const every = labelEvery || Math.max(1, Math.ceil(buckets.length / 8));
  const y = (ms) => (ms / 3600000 / top) * 100;
  return `
    <div class="bars">
      <div class="bars-plot">
        ${ticks.map((v) => `<div class="bars-grid" style="bottom:${(v / top) * 100}%"><span>${+v.toFixed(1)}h</span></div>`).join("")}
        ${avg ? `<div class="bars-avg" style="bottom:${y(avg)}%"></div>` : ""}
        <div class="bars-cols">
          ${buckets.map((b) => `
            <div class="bar-col" data-tip="${esc(b.tip)}">
              <div class="bar-stack" style="height:${y(b.total)}%">
                ${b.segs.map((s) => `<i style="--c:${s.color};flex:${s.ms}"></i>`).join("")}
              </div>
            </div>`).join("")}
        </div>
      </div>
      <div class="bars-x">
        ${buckets.map((b, i) => `<span>${i % every === 0 ? esc(b.label) : ""}</span>`).join("")}
      </div>
    </div>`;
}

// Custom range pickers: `change` fires once a complete, valid date is entered.
view.addEventListener("change", (e) => {
  const input = e.target.closest("[data-custom-row] input");
  if (!input || !fromDateInput(input.value)) return;
  if (input.name === "from") state.customFrom = input.value;
  else state.customTo = input.value;
  const [a, b] = customDates();   // normalizes a backwards entry, so the boxes match the results
  state.customFrom = toDateInput(a);
  state.customTo = toDateInput(b);
  $("[data-custom-row] input[name=from]", view).value = state.customFrom;
  $("[data-custom-row] input[name=to]", view).value = state.customTo;
  savePref("customFrom", state.customFrom);
  savePref("customTo", state.customTo);
  subscribeSummary();
  render();
});

/* ─── Tooltip ─────────────────────────────────────────── */

const tip = document.createElement("div");
tip.className = "tip";
tip.setAttribute("role", "tooltip");
document.body.append(tip);

function showTip(el, x, y) {
  tip.textContent = el.dataset.tip;
  tip.classList.add("show");
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.min(Math.max(8, x - w / 2), innerWidth - w - 8)}px`;
  tip.style.top = `${y - h - 14 < 8 ? y + 18 : y - h - 14}px`;
}
function hideTip() { tip.classList.remove("show"); }

view.addEventListener("pointermove", (e) => {
  const el = e.target.closest("[data-tip]");
  if (el) showTip(el, e.clientX, e.clientY);
  else hideTip();
});
// On touch, a tap shows the tip and it stays until the next tap elsewhere.
document.addEventListener("pointerdown", (e) => {
  const el = view.contains(e.target) && e.target.closest("[data-tip]");
  if (el) showTip(el, e.clientX, e.clientY);
  else hideTip();
});
view.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hideTip(); });
addEventListener("scroll", hideTip, { passive: true });

/* ─── Actions ─────────────────────────────────────────── */

document.addEventListener("click", (e) => {
  if (suppressClick) { suppressClick = false; return; } // click that ends a drag
  const el = e.target.closest("[data-action]");
  if (!el) {
    const col = e.target.closest(".cal-col");
    if (col) addEntryAt(col, e.clientY);
    return;
  }
  const id = el.dataset.id;
  switch (el.dataset.action) {
    case "toggle": toggleTask(id); break;
    case "stop": store.stopEntries(state.running.map((r) => r.id), onErr); break;
    case "new-task": openTaskDialog(null); break;
    case "edit-task": openTaskDialog(taskById(id)); break;
    case "toggle-archived": state.showArchived = !state.showArchived; render(); break;
    case "week": changeWeek(+el.dataset.dir); break;
    case "range":
      state.summaryRange = el.dataset.range;
      savePref("summaryRange", state.summaryRange);
      subscribeSummary();
      render();
      break;
    case "add-entry": openEntryDialog(null, defaultNewRange()); break;
    case "edit-entry": openEntryDialog(entryById(id)); break;
    case "close-dialog": el.closest("dialog").close(); break;
    case "delete-task": deleteTask(); break;
    case "archive-task": archiveTask(); break;
    case "delete-entry": deleteEntry(); break;
    case "sign-out": if (confirm("Sign out of Tempo on this device?")) store.signOut(); break;
  }
});

function toggleTask(taskId) {
  const runningIds = state.running.map((r) => r.id);
  if (state.running[0]?.taskId === taskId) store.stopEntries(runningIds, onErr);
  else store.startTask(taskId, runningIds, onErr);
}

function changeWeek(dir) {
  state.weekStart = dir === 0 ? startOfWeek(new Date()) : addDays(state.weekStart, 7 * dir);
  subscribeViewWeek();
  render();
}

function addEntryAt(col, clientY) {
  const rect = col.getBoundingClientRect();
  const mins = Math.floor(Math.round(((clientY - rect.top) / rect.height) * 1440) / 15) * 15;
  const start = addDays(state.weekStart, +col.dataset.day);
  start.setHours(0, Math.min(Math.max(mins, 0), 1425), 0, 0);
  openEntryDialog(null, { start, end: new Date(start.getTime() + 60 * 60000) });
}

/* ─── Drag to create on the week calendar ─────────────────
   Mouse: press on empty space and drag. Touch: press and hold (~0.35s) until the
   ghost block appears, then drag — a quick swipe still scrolls, a tap still adds 1h.
   Snaps to 5 minutes; on release the Add-time dialog opens with the range filled in. */

let drag = null;          // { col, anchor, startMin, endMin, ghost, pendingRender }
let pending = null;       // press that may turn into a drag
let suppressClick = false;
const SNAP = 5;
const HOLD_MS = 350;

function colMinutes(col, clientY) {
  const r = col.getBoundingClientRect();
  return Math.min(Math.max(((clientY - r.top) / r.height) * 1440, 0), 1440);
}

function beginDrag(col, clientY) {
  const anchor = Math.min(Math.floor(colMinutes(col, clientY) / SNAP) * SNAP, 1440 - SNAP);
  const ghost = document.createElement("div");
  ghost.className = "blk-ghost";
  ghost.innerHTML = "<span></span>";
  col.appendChild(ghost);
  drag = { col, anchor, startMin: anchor, endMin: anchor + SNAP, ghost, pendingRender: false };
  hideTip();
  navigator.vibrate?.(10);
  updateDrag(clientY);
}

function updateDrag(clientY) {
  const { col, anchor, ghost } = drag;
  // Auto-scroll when the pointer nears the edge of the calendar viewport.
  const sc = col.closest(".cal-scroll");
  const sr = sc.getBoundingClientRect();
  if (clientY < sr.top + 28) sc.scrollTop -= 12;
  else if (clientY > sr.bottom - 28) sc.scrollTop += 12;

  const cur = Math.round(colMinutes(col, clientY) / SNAP) * SNAP;
  if (cur > anchor) { drag.startMin = anchor; drag.endMin = cur; }
  else { drag.startMin = Math.min(cur, anchor); drag.endMin = anchor + SNAP; }
  ghost.style.top = `${(drag.startMin / 1440) * 100}%`;
  ghost.style.height = `${((drag.endMin - drag.startMin) / 1440) * 100}%`;
  const day = addDays(state.weekStart, +col.dataset.day);
  const t = (m) => { const d = new Date(day); d.setHours(0, m, 0, 0); return fmtTime(d); };
  ghost.firstChild.textContent = `${t(drag.startMin)} – ${t(drag.endMin)} · ${fmtDur((drag.endMin - drag.startMin) * 60000)}`;
}

function endDrag(commit) {
  const d = drag;
  drag = null;
  d.ghost.remove();
  if (commit) {
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 400);
    const day = addDays(state.weekStart, +d.col.dataset.day);
    const start = new Date(day); start.setHours(0, d.startMin, 0, 0);
    const end = new Date(day); end.setHours(0, d.endMin, 0, 0);
    openEntryDialog(null, { start, end });
  }
  if (d.pendingRender) render();
}

function cancelPending() {
  if (pending?.timer) clearTimeout(pending.timer);
  pending = null;
}

document.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || drag) return;
  const col = e.target.closest(".cal-col");
  if (!col || e.target.closest("[data-action]")) return;
  pending = { col, x: e.clientX, y: e.clientY, id: e.pointerId, type: e.pointerType };
  if (e.pointerType === "touch") {
    pending.timer = setTimeout(() => {
      const p = pending;
      pending = null;
      if (p) beginDrag(p.col, p.lastY ?? p.y);
    }, HOLD_MS);
  }
});

document.addEventListener("pointermove", (e) => {
  if (drag) { e.preventDefault(); updateDrag(e.clientY); return; }
  if (!pending || e.pointerId !== pending.id) return;
  const moved = Math.hypot(e.clientX - pending.x, e.clientY - pending.y);
  pending.lastY = e.clientY;
  if (pending.type === "touch") { if (moved > 8) cancelPending(); } // it's a scroll
  else if (moved > 4) {
    const p = pending;
    pending = null;
    beginDrag(p.col, p.y);
    updateDrag(e.clientY);
  }
});

document.addEventListener("pointerup", () => {
  cancelPending();
  if (drag) endDrag(true);
});
document.addEventListener("pointercancel", () => {
  cancelPending();
  if (drag) endDrag(false);
});

// iOS: once the hold has armed a drag, stop the page/calendar from scrolling under the finger.
document.addEventListener("touchmove", (e) => { if (drag) e.preventDefault(); }, { passive: false });
// …and keep the long-press from opening the system callout / text selection.
document.addEventListener("contextmenu", (e) => { if (drag || e.target.closest(".cal-col")) e.preventDefault(); });

function defaultNewRange() {
  const end = new Date();
  end.setSeconds(0, 0);
  return { start: new Date(end.getTime() - 60 * 60000), end };
}

/* ─── Task dialog ─────────────────────────────────────────── */

const taskDlg = $("#taskDialog");
const taskForm = $("#taskForm");

function openTaskDialog(task) {
  taskForm.reset();
  $("#taskErr").textContent = "";
  taskDlg.dataset.id = task?.id || "";
  $("#taskDialogTitle").textContent = task ? "Edit task" : "New task";
  taskForm.name.value = task?.name || "";
  $("[data-action=delete-task]", taskForm).hidden = !task;
  const archiveBtn = $("[data-action=archive-task]", taskForm);
  archiveBtn.hidden = !task;
  archiveBtn.textContent = task?.archived ? "Restore" : "Archive";
  const used = new Set(state.tasks.map((t) => t.color));
  setSwatch(task?.color || PALETTE.find((c) => !used.has(c)) || PALETTE[state.tasks.length % PALETTE.length]);
  taskDlg.showModal();
  if (!task && !matchMedia("(pointer: coarse)").matches) taskForm.name.focus();
}

function setSwatch(color) {
  taskForm.color.value = color;
  const custom = !PALETTE.includes(color);
  $("#swatches").innerHTML = `
    ${PALETTE.map((c) => `<button type="button" style="--c:${c}" data-color="${c}" class="${c === color ? "selected" : ""}" aria-label="Color ${c}"></button>`).join("")}
    <label class="swatch-custom ${custom ? "selected" : ""}" style="${custom ? `background:${color}` : ""}" title="Custom color">
      <input type="color" value="${custom ? color : "#c9a24a"}" aria-label="Custom color">
    </label>`;
}

$("#swatches").addEventListener("click", (e) => {
  const b = e.target.closest("[data-color]");
  if (b) setSwatch(b.dataset.color);
});
$("#swatches").addEventListener("change", (e) => {
  if (e.target.type === "color") setSwatch(e.target.value.toLowerCase());
});

taskForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = taskForm.name.value.trim();
  if (!name) { $("#taskErr").textContent = "Give the task a name."; return; }
  const data = { name, color: taskForm.color.value };
  const id = taskDlg.dataset.id;
  if (id) store.updateTask(id, data, onErr);
  else store.addTask(data, onErr);
  taskDlg.close();
});

function archiveTask() {
  const t = taskById(taskDlg.dataset.id);
  if (!t) return;
  if (!t.archived && state.running[0]?.taskId === t.id) store.stopEntries(state.running.map((r) => r.id), onErr);
  store.updateTask(t.id, { archived: !t.archived }, onErr);
  taskDlg.close();
  toast(t.archived ? `Restored “${t.name}”` : `Archived “${t.name}”. History is kept.`);
}

async function deleteTask() {
  const t = taskById(taskDlg.dataset.id);
  if (!t) return;
  const n = await store.countTaskEntries(t.id).catch(() => null);
  const what = n == null ? "all of its recorded time" : `${n} recorded entr${n === 1 ? "y" : "ies"}`;
  if (!confirm(`Delete “${t.name}” and ${what}?\n\nThis can't be undone. Archive it instead to keep its history.`)) return;
  taskDlg.close();
  try {
    await store.deleteTask(t.id);
    toast(`Deleted “${t.name}”`);
  } catch (ex) { onErr(ex); }
}

/* ─── Entry dialog ─────────────────────────────────────────── */

const entryDlg = $("#entryDialog");
const entryForm = $("#entryForm");
let entryOrig = null;

function openEntryDialog(entry, preset) {
  if (!entry && !state.tasks.some((t) => !t.archived)) { toast("Create a task first."); return; }
  entryForm.reset();
  $("#entryErr").textContent = "";
  entryDlg.dataset.id = entry?.id || "";
  $("#entryDialogTitle").textContent = entry ? "Edit time" : "Add time";

  const options = state.tasks.filter((t) => !t.archived || t.id === entry?.taskId);
  entryForm.task.innerHTML = options.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("");
  entryForm.task.value = entry?.taskId || state.running[0]?.taskId || options.find((t) => !t.archived)?.id;

  const start = entry ? entry.start : preset.start;
  const end = entry ? entry.end : preset.end;
  entryForm.start.value = toLocalInput(start);
  entryForm.end.value = end ? toLocalInput(end) : "";
  entryOrig = { start: entryForm.start.value, end: entryForm.end.value, running: !!entry && !entry.end };
  $("#entryRunningHint").hidden = !entryOrig.running;
  $("[data-action=delete-entry]", entryForm).hidden = !entry;
  entryDlg.showModal();
}

entryForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const err = (m) => { $("#entryErr").textContent = m; };
  const start = fromLocalInput(entryForm.start.value);
  const end = entryForm.end.value ? fromLocalInput(entryForm.end.value) : null;
  if (!start) return err("Set a start time.");
  if (!end && !entryOrig.running) return err("Set an end time.");
  if (end && end <= start) return err("End must be after start.");
  if (start > new Date()) return err("Start can't be in the future.");

  const id = entryDlg.dataset.id;
  const taskId = entryForm.task.value;
  if (!id) {
    store.addEntry({ taskId, start, end }, onErr);
  } else {
    // Only send times that were edited, so untouched seconds aren't truncated by the minute-precision inputs.
    const data = { taskId };
    if (entryForm.start.value !== entryOrig.start) data.start = start;
    if (entryForm.end.value !== entryOrig.end) data.end = end;
    store.updateEntry(id, data, onErr);
  }
  entryDlg.close();
});

function deleteEntry() {
  const id = entryDlg.dataset.id;
  if (!id || !confirm("Delete this time entry?")) return;
  store.deleteEntry(id, onErr);
  entryDlg.close();
}

// Tap outside a dialog to close it.
for (const dlg of [taskDlg, entryDlg]) {
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
}

/* ─── Ticker ─────────────────────────────────────────── */

let dayKey = new Date().toDateString();
setInterval(() => {
  if (!state.user) return;
  if (startOfWeek(new Date()).getTime() !== state.nowWeekKey) {
    subscribeNowWeek();
    if (unsubSummary) subscribeSummary();   // the summary range is anchored to the current week
  }
  if (new Date().toDateString() !== dayKey) { dayKey = new Date().toDateString(); render(); }
  updateLive();
  if (state.route === "week" && state.running.length && Date.now() - state.lastWeekRender > 30000) render();
  if (state.route === "summary" && state.running.length && Date.now() - state.lastSummaryRender > 60000) render();
}, 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && state.user) render(); });

/* ─── Helpers ─────────────────────────────────────────── */

function taskById(id) { return state.tasks.find((t) => t.id === id); }
function unknownTask(id) { return { id, name: "Deleted task", color: "#5a5750" }; }
function entryById(id) {
  return [...state.running, ...state.viewWeek, ...state.nowWeek].find((e) => e.id === id);
}

// Week entries plus any running entry that started before the query window.
function merged(list) {
  const map = new Map(list.map((e) => [e.id, e]));
  for (const r of state.running) if (!map.has(r.id)) map.set(r.id, r);
  return [...map.values()];
}

function overlap(e, a, b) {
  const s = e.start.getTime(), en = (e.end || new Date()).getTime();
  return Math.max(0, Math.min(en, b.getTime()) - Math.max(s, a.getTime()));
}

function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function startOfWeek(d) { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; } // Monday
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function sameDay(a, b) { return a.toDateString() === b.toDateString(); }

// Per-browser UI preferences only; storage can be unavailable (private mode), so never rely on it.
function loadPref(key, fallback) {
  try { return localStorage.getItem(`tempo.${key}`) || fallback; } catch { return fallback; }
}
function savePref(key, value) {
  try { localStorage.setItem(`tempo.${key}`, value); } catch { /* ignore */ }
}

const pad = (n) => String(n).padStart(2, "0");
const pct = (part, whole) => `${Math.round((part / whole) * 100)}%`;
function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
function fmtDur(ms) {
  const m = Math.floor(ms / 60000);
  const h = Math.floor(m / 60);
  return h ? `${h}h ${pad(m % 60)}m` : `${m}m`;
}
function fmtHM(ms) { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}:${pad(m % 60)}`; }
function fmtHours(ms) { return (ms / 3600000).toFixed(1); }
function fmtDate(d, opts) { return d.toLocaleDateString(undefined, opts); }
function fmtTime(d) { return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); }
function hourLabel(h) { return `${h % 12 || 12}${h < 12 ? "a" : "p"}`; }

function toLocalInput(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function toDateInput(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fromDateInput(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
  return m ? new Date(+m[1], m[2] - 1, +m[3]) : null;
}
function fromLocalInput(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v || "");
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : null;
}

// Dark or light text depending on the swatch's luminance.
function onColor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#141210" : "#f7f3ea";
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function raysSvg() {
  let rays = "";
  for (let a = 0; a <= 180; a += 7.5) {
    const r = (a * Math.PI) / 180;
    rays += `<line x1="100" y1="100" x2="${(100 + Math.cos(r) * 160).toFixed(1)}" y2="${(100 - Math.sin(r) * 160).toFixed(1)}"/>`;
  }
  return `<svg class="now-rays" viewBox="0 0 200 100" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <g stroke="currentColor" stroke-width=".3">${rays}</g>
    <g fill="none" stroke="currentColor" stroke-width=".4"><circle cx="100" cy="100" r="26"/><circle cx="100" cy="100" r="40"/><circle cx="100" cy="100" r="56"/></g>
  </svg>`;
}

let toastTimer = 0;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

function onErr(ex) {
  console.error(ex);
  toast(ex?.code === "permission-denied"
    ? "Permission denied: check the Firestore rules and your UID."
    : `Something went wrong: ${ex?.message || ex}`);
}
