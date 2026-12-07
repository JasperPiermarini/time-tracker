// In-memory store with sample data, for previewing the UI without Firebase: open index.html?demo
// Same interface as store-firebase.js. Nothing is saved.

export const isDemo = true;

let seq = 0;
const id = () => `d${++seq}`;
const tasks = [];
const entries = [];
const listeners = new Set();

function seed() {
  const defs = [["Deep work", "#2f5fa8"], ["Meetings", "#d8432e"], ["Email", "#e8b820"], ["Design", "#2a8c82"], ["Admin", "#8a8f98"]];
  defs.forEach(([name, color], i) => tasks.push({ id: id(), name, color, archived: false, createdAt: i }));
  const now = new Date();
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const plan = [
    [0, 9, 0, 11, 30], [1, 11, 45, 12, 30], [3, 13, 30, 16, 0], [2, 16, 0, 16, 40], [4, 16, 45, 17, 30],
  ];
  for (let day = -140; day < 7; day++) {   // ~20 weeks of history for the summary page
    const weekday = (day % 7 + 7) % 7;
    if (day < 0 && weekday > 4 && (day * 7) % 5) continue;   // mostly weekdays
    for (const [t, h1, m1, h2, m2] of plan) {
      if ((((day * 3 + t * 5) % 7) + 7) % 7 < 2) continue;
      const s = new Date(monday); s.setDate(s.getDate() + day); s.setHours(h1, m1 + (day * 7) % 20, 0, 0);
      const e = new Date(monday); e.setDate(e.getDate() + day); e.setHours(h2, m2, 0, 0);
      if (e > now) continue;
      entries.push({ id: id(), taskId: tasks[t].id, start: s, end: e });
    }
  }
  entries.push({ id: id(), taskId: tasks[0].id, start: new Date(now - 47 * 60000), end: null });
}
seed();

const emit = () => queueMicrotask(() => listeners.forEach((fn) => fn()));
const watch = (fn) => { listeners.add(fn); fn(); return () => listeners.delete(fn); };
const copy = (e) => ({ ...e });

export function onAuth(cb) { queueMicrotask(() => cb({ uid: "demo", email: "demo" })); return () => {}; }
export async function signIn() {}
export async function signOut() { location.search = ""; }

export const watchTasks = (cb) => watch(() => cb(tasks.map((t) => ({ ...t }))));
export const watchRunning = (cb) => watch(() => cb(entries.filter((e) => !e.end).map(copy)));
export const watchRange = (from, to, cb) =>
  watch(() => cb(entries.filter((e) => e.start >= from && e.start < to).map(copy)));

export function addTask({ name, color }) { tasks.push({ id: id(), name, color, archived: false, createdAt: Date.now() }); emit(); }
export function updateTask(tid, data) { Object.assign(tasks.find((t) => t.id === tid), data); emit(); }
export async function countTaskEntries(tid) { return entries.filter((e) => e.taskId === tid).length; }
export async function deleteTask(tid) {
  tasks.splice(tasks.findIndex((t) => t.id === tid), 1);
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i].taskId === tid) entries.splice(i, 1);
  emit();
}

export function startTask(taskId, runningIds) {
  const now = new Date();
  entries.filter((e) => runningIds.includes(e.id)).forEach((e) => { e.end = now; });
  entries.push({ id: id(), taskId, start: now, end: null });
  emit();
}
export function stopEntries(ids) {
  const now = new Date();
  entries.filter((e) => ids.includes(e.id)).forEach((e) => { e.end = now; });
  emit();
}
export function addEntry(data) { entries.push({ id: id(), ...data }); emit(); }
export function updateEntry(eid, data) { Object.assign(entries.find((e) => e.id === eid), data); emit(); }
export function deleteEntry(eid) { entries.splice(entries.findIndex((e) => e.id === eid), 1); emit(); }
