/**************************************************************
 * VEXORA — Firebase connection (the part of the site that lives on Firebase)
 * ------------------------------------------------------------
 * Firebase console > Project settings > Your apps > Web app (</>) > "SDK setup and configuration".
 * Copy the values here. These values are PUBLIC by design (they only name your project);
 * what protects your data are the rules in firestore.rules.
 **************************************************************/
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBkvXHxqSsTwrDeZr_FEtA93w9foQL6Xgg",
  authDomain: "vexora-international.firebaseapp.com",
  projectId: "vexora-international",
  appId: "1:28032329800:web:7c3754bfbf0c33002e507d"
};

function fbConfigured() {
  return !!(window.firebase && FIREBASE_CONFIG.projectId && FIREBASE_CONFIG.projectId.indexOf('PASTE') === -1);
}
function fbInit() {
  if (!fbConfigured()) return null;
  if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
  return firebase;
}
function fbDb() { fbInit(); return firebase.firestore(); }

// Called once, right after the normal login: gives Firebase the same Google identity.
async function fbSignInWithGoogleIdToken(idToken) {
  if (!fbInit() || !idToken) return null;
  const cred = firebase.auth.GoogleAuthProvider.credential(idToken);
  const res = await firebase.auth().signInWithCredential(cred);
  return res.user;
}

// Resolves with the signed-in Firebase user, or null when there is none (for example a login from before this update).
function fbWaitForUser() {
  return new Promise(resolve => {
    if (!fbInit()) return resolve(null);
    const off = firebase.auth().onAuthStateChanged(u => { off(); resolve(u || null); });
  });
}
