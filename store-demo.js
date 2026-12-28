// Demo data layer: same interface as store-firebase.js, kept in this browser only.
// Used until firebase-config.js is filled in, or when the address ends with ?demo

const KEY = "budget-demo";
const ME = { uid: "demo", email: "demo@example.com", name: "Demo user", photo: "" };

export function createDemoStore() {
  const fresh = () => ({
    signedIn: false,
    budgets: { demo: { name: "My budget", ownerEmail: ME.email, ownerName: ME.name, memberEmails: [ME.email] } },
    months: {},
    transactions: {},
  });
  let data;
  try { data = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch { data = fresh(); }

  const watchers = new Set();
  const watch = (fn) => { watchers.add(fn); queueMicrotask(() => watchers.has(fn) && fn()); return () => watchers.delete(fn); };
  const change = async (fn) => {
    const result = fn();
    localStorage.setItem(KEY, JSON.stringify(data));
    [...watchers].forEach((w) => w());
    return result;
  };
  const newId = () => Math.random().toString(36).slice(2, 12);
  const between = (b, from, to) => Object.entries(data.transactions)
    .filter(([, t]) => t.budget === b && t.date >= from && t.date <= to);
  const month = (b, m) => data.months[`${b}/${m}`] || {};

  return {
    demo: true,
    onUser: (cb) => watch(() => cb(data.signedIn ? ME : null)),
    signIn: () => change(() => { data.signedIn = true; }),
    signOut: async () => { await change(() => { data.signedIn = false; }); location.reload(); },

    ensureOwnBudget: async () => {},
    watchBudgets: (cb) => watch(() => cb(Object.entries(data.budgets).map(([id, b]) => ({ id, ...b })))),
    renameBudget: (b, name) => change(() => { data.budgets[b].name = name; }),
    setStartDay: (b, startDay) => change(() => { data.budgets[b].startDay = startDay; }),
    share: (b, email) => change(() => {
      const list = data.budgets[b].memberEmails;
      if (!list.includes(email)) list.push(email);
    }),
    unshare: (b, email) => change(() => {
      data.budgets[b].memberEmails = data.budgets[b].memberEmails.filter((e) => e !== email);
    }),

    watchMonth: (b, m, cb) => watch(() => cb({ ...month(b, m) })),
    getMonth: async (b, m) => ({ ...month(b, m) }),
    newId,
    saveCategories: (b, m, categories) => change(() => {
      data.months[`${b}/${m}`] = { ...month(b, m), ...categories };
    }),
    deleteCategory: (b, m, id) => change(() => { delete month(b, m)[id]; }),

    watchTransactions: (b, from, to, cb) => watch(() => cb(between(b, from, to).map(([id, t]) => ({ id, ...t })))),
    getSpent: async (b, from, to) => between(b, from, to).reduce((total, [, t]) => total + t.amount, 0),
    addTransaction: (b, t) => change(() => {
      data.transactions[newId()] = {
        ...t, budget: b, createdByEmail: ME.email, createdByName: ME.name, createdAt: Date.now(),
      };
    }),
    updateTransaction: (b, id, t) => change(() => { Object.assign(data.transactions[id], t); }),
    deleteTransaction: (b, id) => change(() => { delete data.transactions[id]; }),
  };
}
