// Paste the config object from Firebase console → Project settings → Your apps → Web app.
// These values are safe to publish: access is controlled by Authentication + firestore.rules.
export const firebaseConfig = {
  apiKey: "PASTE_API_KEY",
  authDomain: "PASTE_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_PROJECT_ID",
  storageBucket: "PASTE_PROJECT_ID.appspot.com",
  messagingSenderId: "PASTE_SENDER_ID",
  appId: "PASTE_APP_ID",
};

// Usernames are turned into emails for Firebase Auth: "jasper" → "jasper@tempo.local".
// Create your user in the Firebase console with that email. (Typing a full email at login also works.)
export const USERNAME_DOMAIN = "tempo.local";
