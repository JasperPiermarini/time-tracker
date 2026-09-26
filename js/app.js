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
};

let store = null;
let unsubs = [];
let unsubNowWeek = null;
let unsubViewWeek = null;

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
  unsubNowWeek = unsubViewWeek = null;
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
  state.route = r === "week" ? "week" : "timer";
  $$(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === state.route));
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
    if (state.route === "week") renderWeek();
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

/* ─── Actions ─────────────────────────────────────────── */

document.addEventListener("click", (e) => {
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

setInterval(() => {
  if (!state.user) return;
  if (startOfWeek(new Date()).getTime() !== state.nowWeekKey) subscribeNowWeek();
  updateLive();
  if (state.route === "week" && state.running.length && Date.now() - state.lastWeekRender > 30000) render();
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

const pad = (n) => String(n).padStart(2, "0");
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
