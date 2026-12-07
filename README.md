# Tempo

A minimalist time tracker: task tiles with start/stop timers, a weekly calendar and per-task breakdowns.
Static site (GitHub Pages) backed by Firebase Auth + Firestore. No build step.

Preview with sample data (no Firebase needed): open `index.html?demo` from a local server.

```bash
python -m http.server 5173
```

Then visit http://localhost:5173/?demo

## Firebase setup (one time, ~10 minutes)

### 1. Create the project
1. Go to https://console.firebase.google.com → **Create a project**. Name it anything (e.g. `tempo`). Google Analytics is not needed.
2. On the project overview, click the **Web** icon (`</>`) to add a web app. Nickname `tempo`; skip Firebase Hosting.
3. Firebase shows a `firebaseConfig = { ... }` object. Copy its values into [`js/firebase-config.js`](js/firebase-config.js).

### 2. Turn on username/password login
1. **Build → Authentication → Get started**.
2. **Sign-in method** tab → **Email/Password** → Enable → Save. (Leave "Email link" off.)
3. **Users** tab → **Add user**:
   - Email: `<your-username>@tempo.local` (e.g. `jasper@tempo.local`). This is what your username maps to; no email is ever sent.
   - Password: your choice.
4. Copy the new user's **User UID** from the users table.

### 3. Create the database
1. **Build → Firestore Database → Create database**. Pick a location near you, start in **production mode**.
2. Open the **Rules** tab, paste the contents of [`firestore.rules`](firestore.rules), replace `PASTE_YOUR_UID` with the UID you copied, and click **Publish**.

The rules only allow your UID, so even if someone else signs up through the Firebase API, they can't read or write anything.

### 4. Allow your GitHub Pages domain
**Authentication → Settings → Authorized domains → Add domain** → `jasperpiermarini.github.io`
(`localhost` is already allowed for local testing.)

## Deploy to GitHub Pages
1. Push this folder to a GitHub repository.
2. Repo **Settings → Pages** → Source: **Deploy from a branch** → branch `master` (or `main`), folder `/ (root)` → Save.
3. After a minute the site is live at `https://jasperpiermarini.github.io/<repo-name>/`.

The Firebase config values in `firebase-config.js` are meant to be public; security comes from Authentication plus the Firestore rules.

## iPhone
Open the site in Safari → Share → **Add to Home Screen**. It runs full-screen like an app.
The home-screen app keeps its own storage separate from Safari, so you'll sign in once there. After that it stays signed in.

## How it works
- **Tasks** live in `users/{uid}/tasks`, **time entries** in `users/{uid}/entries` as `{ taskId, start, end }`. A running timer is an entry with `end: null`.
  Because the start time is stored, a timer keeps counting if you close the tab, and you can stop it from another device.
- Only one timer runs at a time: starting a task stops the current one in the same write.
- **Timer page** ends with today's total across all tasks, split by task.
- **Week view**: tap a block to edit or delete it, or tap an empty spot to add time there. Weeks start on Monday.
- **Summary**: pick 4 weeks / 12 weeks / 6 months / 1 year / all time, or **Custom** with your own from/to dates, to see totals, average per week and per active day,
  best week, a share-by-task donut, a per-week (per-month for ranges over 60 weeks) stacked chart, average per weekday, and a per-task table.
  Averages count from the week you started tracking if that's later than the range start. It only reads data; nothing is written.
- **Archive** hides a task but keeps its history; **Delete** removes the task and all of its entries.
- Firestore's offline cache means the app keeps working on a spotty connection and syncs when it's back.
