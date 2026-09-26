// Firestore-backed store. Data layout:
//   users/{uid}/tasks/{id}    { name, color, archived, createdAt }
//   users/{uid}/entries/{id}  { taskId, start, end }   end == null → running
import { firebaseConfig, USERNAME_DOMAIN } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, setPersistence, browserLocalPersistence,
  signInWithEmailAndPassword, onAuthStateChanged, signOut as fbSignOut,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, onSnapshot, query, where, orderBy, writeBatch,
  addDoc, updateDoc, deleteDoc, getDocs, Timestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
let db;
try {
  // Offline cache: the app keeps working (and queues writes) with a flaky phone connection.
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch {
  db = getFirestore(app);
}
// "Remember me": stay signed in on this browser until you sign out.
setPersistence(auth, browserLocalPersistence).catch(() => {});

let uid = null;
const col = (name) => collection(db, "users", uid, name);
const ts = (d) => Timestamp.fromDate(d);
const toEntry = (d) => {
  const x = d.data();
  return { id: d.id, taskId: x.taskId, start: x.start ? x.start.toDate() : new Date(), end: x.end ? x.end.toDate() : null };
};
// Writes resolve only once the server acks; don't block the UI on them (they apply locally at once).
const fire = (p, onErr) => p.catch(onErr);

export const isDemo = false;

export function onAuth(cb) {
  return onAuthStateChanged(auth, (user) => {
    uid = user ? user.uid : null;
    cb(user ? { uid: user.uid, email: user.email } : null);
  });
}

export async function signIn(username, password) {
  const u = username.trim().toLowerCase();
  const email = u.includes("@") ? u : `${u}@${USERNAME_DOMAIN}`;
  await signInWithEmailAndPassword(auth, email, password);
}

export const signOut = () => fbSignOut(auth);

export function watchTasks(cb, onErr) {
  return onSnapshot(query(col("tasks"), orderBy("createdAt")),
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), onErr);
}

export function watchRunning(cb, onErr) {
  return onSnapshot(query(col("entries"), where("end", "==", null)),
    (snap) => cb(snap.docs.map(toEntry)), onErr);
}

// Entries whose start falls in [from, to).
export function watchRange(from, to, cb, onErr) {
  return onSnapshot(query(col("entries"), where("start", ">=", ts(from)), where("start", "<", ts(to))),
    (snap) => cb(snap.docs.map(toEntry)), onErr);
}

export function addTask({ name, color }, onErr) {
  fire(addDoc(col("tasks"), { name, color, archived: false, createdAt: Timestamp.now() }), onErr);
}

export function updateTask(id, data, onErr) {
  fire(updateDoc(doc(col("tasks"), id), data), onErr);
}

export async function deleteTask(id) {
  const snap = await getDocs(query(col("entries"), where("taskId", "==", id)));
  const refs = [...snap.docs.map((d) => d.ref), doc(col("tasks"), id)];
  for (let i = 0; i < refs.length; i += 450) {
    const b = writeBatch(db);
    refs.slice(i, i + 450).forEach((r) => b.delete(r));
    await b.commit();
  }
}

export async function countTaskEntries(id) {
  const snap = await getDocs(query(col("entries"), where("taskId", "==", id)));
  return snap.size;
}

// Stops everything in runningIds, then starts taskId — atomically.
export function startTask(taskId, runningIds, onErr) {
  const now = Timestamp.now();
  const b = writeBatch(db);
  runningIds.forEach((id) => b.update(doc(col("entries"), id), { end: now }));
  b.set(doc(col("entries")), { taskId, start: now, end: null });
  fire(b.commit(), onErr);
}

export function stopEntries(ids, onErr) {
  if (!ids.length) return;
  const now = Timestamp.now();
  const b = writeBatch(db);
  ids.forEach((id) => b.update(doc(col("entries"), id), { end: now }));
  fire(b.commit(), onErr);
}

export function addEntry({ taskId, start, end }, onErr) {
  fire(addDoc(col("entries"), { taskId, start: ts(start), end: end ? ts(end) : null }), onErr);
}

export function updateEntry(id, data, onErr) {
  const out = {};
  if ("taskId" in data) out.taskId = data.taskId;
  if ("start" in data) out.start = ts(data.start);
  if ("end" in data) out.end = data.end ? ts(data.end) : null;
  fire(updateDoc(doc(col("entries"), id), out), onErr);
}

export function deleteEntry(id, onErr) {
  fire(deleteDoc(doc(col("entries"), id)), onErr);
}
