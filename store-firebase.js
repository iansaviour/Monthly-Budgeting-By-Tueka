// Data layer: Google sign-in + Firestore.
//
// budgets/{ownerUid}                       name, ownerEmail, ownerName, memberEmails[], startDay (1 when missing)
// budgets/{ownerUid}/months/{YYYY-MM}      categories: { id: { name, amount, order } }
// budgets/{ownerUid}/transactions/{id}     month, date, categoryId, categoryName, description, amount, createdBy…

import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithPopup, signOut, GoogleAuthProvider, connectAuthEmulator,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator,
  collection, doc, query, where, onSnapshot, getDoc, getDocsFromServer, setDoc, addDoc, updateDoc, deleteDoc,
  arrayUnion, arrayRemove, deleteField, serverTimestamp, FieldPath, terminate, clearIndexedDbPersistence,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

export function createFirebaseStore(config, { emulator = false } = {}) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  if (emulator) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8787);
  }

  let me = null;
  const budgetRef = (b) => doc(db, "budgets", b);
  const monthRef = (b, m) => doc(db, "budgets", b, "months", m);
  const txCol = (b) => collection(db, "budgets", b, "transactions");
  const between = (b, from, to) => query(txCol(b), where("date", ">=", from), where("date", "<=", to));

  async function ensureOwnBudget() {
    const ref = budgetRef(me.uid);
    if ((await getDoc(ref)).exists()) return;
    await setDoc(ref, {
      name: `${me.name.split(" ")[0].slice(0, 40)}'s budget`,
      ownerEmail: me.email,
      ownerName: me.name,
      memberEmails: [me.email],
      createdAt: serverTimestamp(),
    });
  }

  return {
    onUser(cb) {
      return onAuthStateChanged(auth, (u) => {
        me = u && {
          uid: u.uid,
          email: (u.email || "").toLowerCase(),
          name: u.displayName || u.email || "",
          photo: u.photoURL || "",
        };
        cb(me);
      });
    },
    // A popup is used on purpose: the redirect flow loses its result on
    // github.io because mobile browsers block third-party storage.
    signIn() {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      return signInWithPopup(auth, provider);
    },
    // Also wipes the offline copy, so nothing is left on a borrowed phone.
    async signOut() {
      await signOut(auth);
      try {
        await terminate(db);
        await clearIndexedDbPersistence(db);
      } catch (e) {
        console.warn("Offline copy not cleared", e);
      }
      location.reload();
    },

    ensureOwnBudget,
    watchBudgets(cb, onError) {
      const q = query(collection(db, "budgets"), where("memberEmails", "array-contains", me.email));
      // createdAt is empty until the server has saved a new budget. Before that,
      // reading its months would be refused, so wait for the confirmed version.
      return onSnapshot(q, (s) => cb(s.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((b) => b.createdAt)), onError);
    },
    renameBudget: (b, name) => updateDoc(budgetRef(b), { name }),
    setStartDay: (b, startDay) => updateDoc(budgetRef(b), { startDay }),
    share: (b, email) => updateDoc(budgetRef(b), { memberEmails: arrayUnion(email) }),
    unshare: (b, email) => updateDoc(budgetRef(b), { memberEmails: arrayRemove(email) }),

    watchMonth(b, m, cb, onError) {
      return onSnapshot(monthRef(b, m), (s) => cb(s.data()?.categories || {}), onError);
    },
    async getMonth(b, m) {
      return (await getDoc(monthRef(b, m))).data()?.categories || {};
    },
    newId: () => doc(collection(db, "budgets")).id,
    // Merging keeps categories another person adds at the same moment.
    saveCategories: (b, m, categories) => setDoc(monthRef(b, m), { categories }, { merge: true }),
    deleteCategory: (b, m, id) => updateDoc(monthRef(b, m), new FieldPath("categories", id), deleteField()),

    watchTransactions(b, from, to, cb, onError) {
      return onSnapshot(between(b, from, to), (s) => cb(s.docs.map((d) => {
        const t = d.data({ serverTimestamps: "estimate" });
        return { id: d.id, ...t, createdAt: t.createdAt?.toMillis?.() || 0 };
      })), onError);
    },
    // Asks the server, so being offline is an error and not a total that is too low.
    async getSpent(b, from, to) {
      const s = await getDocsFromServer(between(b, from, to));
      return s.docs.reduce((total, d) => total + d.data().amount, 0);
    },
    addTransaction: (b, t) => addDoc(txCol(b), {
      ...t, createdByEmail: me.email, createdByName: me.name, createdAt: serverTimestamp(),
    }),
    updateTransaction: (b, id, t) => updateDoc(doc(txCol(b), id), t),
    deleteTransaction: (b, id) => deleteDoc(doc(txCol(b), id)),
  };
}
