import { firebaseConfig } from "./firebase-config.js";

// ---------- Helpers ----------

const $ = (id) => document.getElementById(id);

// Builds elements with text nodes only, so names typed by other people can never run as HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

function icon(path) {
  const t = document.createElement("template");
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  return t.content.firstChild;
}

const GOOGLE_LOGO = `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.700 1.200 9.200 3.600l6.900-6.900C35.900 2.400 30.500 0 24 0 14.600 0 6.500 5.400 2.600 13.200l8 6.200C12.400 13.700 17.700 9.500 24 9.500z"/><path fill="#4285F4" d="M47 24.500c0-1.600-.2-3.100-.4-4.500H24v9h12.900c-.6 3-2.200 5.500-4.800 7.200l7.700 6C44.400 38 47 31.900 47 24.500z"/><path fill="#FBBC05" d="M10.500 28.600c-.5-1.500-.8-3-.8-4.600s.3-3.100.8-4.600l-8-6.200C.9 16.500 0 20.100 0 24s.9 7.500 2.600 10.800z"/><path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.700-6c-2.200 1.500-4.900 2.300-8.200 2.300-6.300 0-11.600-4.200-13.500-9.900l-8 6.200C6.500 42.600 14.600 48 24 48z"/></svg>`;

const money = (n) => `${n < 0 ? "-" : ""}Rp ${Math.abs(n).toLocaleString("id-ID")}`;
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthDate = (m) => new Date(+m.slice(0, 4), +m.slice(5) - 1, 1);
const shiftMonth = (m, by) => { const d = monthDate(m); d.setMonth(d.getMonth() + by); return ymd(d).slice(0, 7); };
const monthName = (m, opts = { month: "long", year: "numeric" }) => monthDate(m).toLocaleDateString("en-GB", opts);
const longDate = (date) => new Date(`${date}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const lastDay = (m) => { const d = monthDate(m); d.setMonth(d.getMonth() + 1, 0); return ymd(d); };
const shortDate = (date) => new Date(`${date}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const sum = (list) => list.reduce((a, b) => a + b, 0);
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 4000);
}

// Writes show on screen at once and sync in the background (also after being offline),
// so callers don't wait for them. Only failures are reported.
function save(promise, denied = "Not saved. You no longer have access to this budget.") {
  promise.catch((e) => {
    console.error(e);
    toast(e.code === "permission-denied"
      ? denied
      : "Not saved. Please try again.");
  });
}

// Display size is a setting of this phone, not of the account or the budget.
const SIZE_MIN = 70;
const savedSize = () => Math.min(100, Math.max(SIZE_MIN, Number(localStorage.getItem("ui-size")) || 100));
const applySize = () => document.documentElement.style.setProperty("--ui", savedSize() / 100);
applySize();

// ---------- State ----------

let store;
let user;               // undefined = still checking, null = signed out
let budgets = null;
let budgetId = null;
let startDay = 1;       // the day a month starts in the budget on screen
let month = null;       // the month on screen, set when a budget opens
let categories = null;  // { id: { name, amount, order } }
let transactions = null;
let analysisOpen = false;
let pastMonths = {};         // "budgetId/YYYY-MM": { spent, planned }, for the analysis
let pastError = false;
let loadError = "";
let stopBudgets = () => {};
let stopMonth = () => {};

const budget = () => budgets?.find((b) => b.id === budgetId);
const isOwner = () => budgetId === user.uid;

// With start day 26, December runs from 26 November to 25 December: a month is
// named after the calendar month it ends in. Transactions only store their date,
// so changing the start day regroups them without rewriting anything.
const monthStart = (m, start = startDay) => (start > 1 ? `${shiftMonth(m, -1)}-${pad(start)}` : `${m}-01`);
const monthEnd = (m, start = startDay) => (start > 1 ? `${m}-${pad(start - 1)}` : lastDay(m));
const monthOf = (date) => (startDay > 1 && +date.slice(8) >= startDay ? shiftMonth(date.slice(0, 7), 1) : date.slice(0, 7));
const monthRange = (m, start) => `${shortDate(monthStart(m, start))} – ${shortDate(monthEnd(m, start))}`;
const thisMonth = () => monthOf(ymd(new Date()));

const sortedCategories = (from = categories) =>
  Object.entries(from || {}).map(([id, c]) => ({ id, ...c }))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
// By name too: a transaction can fall in a month where its category was added separately.
const categoryOf = (t) => {
  const list = sortedCategories();
  return list.find((c) => c.id === t.categoryId) || list.find((c) => same(c.name, t.categoryName));
};

function onUser(next) {
  if (user !== undefined && user?.uid === next?.uid) return;
  user = next;
  stopBudgets(); stopMonth();
  stopBudgets = stopMonth = () => {};
  budgets = budgetId = categories = transactions = null;
  if (user) loadBudgets();
  render();
}

function loadBudgets() {
  loadError = "";
  const fail = (e) => {
    console.error(e);
    loadError = navigator.onLine
      ? `Your budget could not be loaded (${e.code || "unknown error"}).`
      : "You are offline. Connect to the internet and try again.";
    render();
  };
  stopBudgets();
  stopBudgets = store.watchBudgets((list) => {
    budgets = list.sort((a, b) => (b.id === user.uid) - (a.id === user.uid) || a.name.localeCompare(b.name));
    const wanted = budgetId || localStorage.getItem("budget-id");
    const pick = budgets.find((b) => b.id === wanted) || budgets[0];
    if (pick && (pick.id !== budgetId || (pick.startDay || 1) !== startDay)) selectBudget(pick.id);
    else render();
  }, fail);
  store.ensureOwnBudget().catch((e) => { if (!budgets?.length) fail(e); });
}

// Also runs when the start day of the open budget changes.
function selectBudget(id) {
  const showsNow = !month || month === thisMonth();
  budgetId = id;
  startDay = budget().startDay || 1;
  if (showsNow) month = thisMonth();
  pastMonths = {};
  localStorage.setItem("budget-id", id);
  watchMonth();
}

function watchMonth() {
  stopMonth();
  categories = transactions = null;
  const fail = (e) => {
    console.error(e);
    // Losing access is handled by watchBudgets, which moves to another budget.
    if (e.code !== "permission-denied") toast("This month could not be loaded.");
  };
  const a = store.watchMonth(budgetId, month, (c) => { categories = c; render(); }, fail);
  const b = store.watchTransactions(budgetId, monthStart(month), monthEnd(month), (t) => { transactions = t; render(); }, fail);
  stopMonth = () => { a(); b(); };
  if (analysisOpen) loadPastMonths();
  render();
}

function goMonth(by) {
  month = shiftMonth(month, by);
  watchMonth();
}

// ---------- Screens ----------

const SCREENS = { home: homeScreen, transaction: transactionScreen, profile: profileScreen };
const tab = () => (SCREENS[location.hash.slice(1)] ? location.hash.slice(1) : "home");

function render() {
  const ready = Boolean(user && budget());
  const showsMonth = tab() !== "profile";
  $("nav").hidden = !ready;
  $("add").hidden = !(ready && showsMonth && categories && transactions);
  for (const a of $("nav").children) {
    if (a.hash === `#${tab()}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }

  let view;
  if (user === undefined) view = h("p", { class: "loading" }, "Loading…");
  else if (user === null) view = welcomeScreen();
  else if (!ready && loadError) view = errorScreen();
  else if (!ready) view = h("p", { class: "loading" }, "Loading your budget…");
  else view = SCREENS[tab()]();
  $("screen").replaceChildren(...[view].flat().filter(Boolean));
}

function welcomeScreen() {
  const error = h("p", { class: "error", role: "alert" });
  const button = h("button", { class: "btn", type: "button", onclick: async () => {
    error.textContent = "";
    button.disabled = true;
    try {
      await store.signIn();
    } catch (e) {
      console.error(e);
      error.textContent = {
        "auth/popup-closed-by-user": "",
        "auth/cancelled-popup-request": "",
        "auth/popup-blocked": "Your browser blocked the Google window. Allow pop-ups for this site and try again.",
        "auth/unauthorized-domain": `${location.hostname} is not allowed yet. Add it in Firebase under Authentication > Settings > Authorized domains.`,
        "auth/operation-not-allowed": "Google sign-in is not turned on yet in Firebase under Authentication > Sign-in method.",
        "auth/network-request-failed": "No connection. Check your internet and try again.",
      }[e.code] ?? `Sign-in did not work (${e.code || e.message}). Please try again.`;
    }
    button.disabled = false;
  } });
  if (store.demo) button.append("Open the demo");
  else { button.innerHTML = GOOGLE_LOGO; button.append("Sign in with Google"); }

  return h("div", { class: "welcome" },
    h("img", { src: "icon.svg", alt: "" }),
    h("h1", {}, h("span", {}, "Your monthly "), h("span", { class: "accent" }, "budget.")),
    h("p", { class: "muted" }, "Set an amount for each category, record what you spend, and share it with the people you budget with."),
    button, error,
    store.demo && h("p", { class: "small muted" }, "Demo mode: data stays in this browser only. Google sign-in and sharing start working once firebase-config.js is filled in."));
}

function errorScreen() {
  return h("div", { class: "welcome" },
    h("h1", {}, "Something went wrong"),
    h("p", { class: "muted" }, loadError),
    h("button", { class: "btn primary", type: "button", onclick: () => { loadBudgets(); render(); } }, "Try again"),
    h("button", { class: "link", type: "button", onclick: () => store.signOut() }, "Sign out"));
}

function monthHeader() {
  return h("header", { class: "month" },
    h("button", { class: "icon-btn", type: "button", "aria-label": "Previous month", onclick: () => goMonth(-1) }, icon("M15 5l-7 7 7 7")),
    h("h1", {}, monthName(month),
      startDay > 1 && h("small", { class: "num" }, monthRange(month)),
      budgets.length > 1 && h("small", {}, budget().name)),
    h("button", { class: "icon-btn", type: "button", "aria-label": "Next month", onclick: () => goMonth(1) }, icon("M9 5l7 7-7 7")));
}

function bar(spent, planned) {
  const percent = planned > 0 ? Math.min(100, (spent / planned) * 100) : spent > 0 ? 100 : 0;
  return h("div", { class: `bar${spent > planned ? " is-over" : ""}`, "aria-hidden": "true" },
    h("i", { style: `width:${percent}%` }));
}

function tile(category, name) {
  const colour = category ? `c${Math.abs(category.order || 0) % 7}` : "none";
  return h("span", { class: `tile ${colour}`, "aria-hidden": "true" }, ([...name.trim()][0] || "?").toUpperCase());
}

function homeScreen() {
  if (!categories || !transactions) return [monthHeader(), h("p", { class: "loading" }, "Loading…")];

  const list = sortedCategories();
  const spentBy = {};
  // Spending whose category is not in this month still counts, so show it.
  const orphans = {};
  for (const t of transactions) {
    const id = categoryOf(t)?.id;
    if (id) spentBy[id] = (spentBy[id] || 0) + t.amount;
    else orphans[t.categoryName] = (orphans[t.categoryName] || 0) + t.amount;
  }
  const planned = sum(list.map((c) => c.amount));
  const spent = sum(transactions.map((t) => t.amount));
  const left = planned - spent;

  const prev = shiftMonth(month, -1);
  const actions = h("div", { class: "actions" },
    h("button", { class: `btn${list.length ? "" : " primary"}`, type: "button", onclick: () => categorySheet() }, "Add category"),
    h("button", { class: "btn", type: "button", onclick: () => copyFrom(prev) }, `Copy from ${monthName(prev, { month: "long" })}`));

  return [
    monthHeader(),
    h("section", { class: "summary" },
      h("p", { class: "muted" }, left < 0 ? "Over budget by" : "Left to spend"),
      h("p", { class: `big num${left < 0 ? " over" : ""}` }, h("span", { class: "accent" }, "Rp "), Math.abs(left).toLocaleString("id-ID")),
      bar(spent, planned),
      h("div", { class: "pair num" },
        h("p", {}, h("span", { class: "small muted" }, "Actual"), h("b", {}, money(spent))),
        h("p", {}, h("span", { class: "small muted" }, "Projected"), h("b", {}, money(planned)))),
      (transactions.length > 0 || analysisOpen) && h("button", {
        id: "analysis-toggle", class: "btn wide", type: "button", "aria-expanded": String(analysisOpen), onclick: toggleAnalysis,
      }, analysisOpen ? "Hide analysis" : "Show analysis")),
    analysisOpen && analysis(spent, planned),
    list.length + Object.keys(orphans).length > 0 && h("ul", { class: "list" },
      list.map((c) => {
        const used = spentBy[c.id] || 0;
        const rest = c.amount - used;
        return h("li", {}, h("button", { class: "row", type: "button", onclick: () => categorySheet(c) },
          tile(c, c.name),
          h("span", { class: "grow" },
            h("span", { class: "line" },
              h("span", { class: "name" }, c.name),
              h("span", { class: `num small ${rest < 0 ? "over" : "muted"}` }, rest < 0 ? `${money(-rest)} over` : `${money(rest)} left`)),
            bar(used, c.amount),
            h("span", { class: "small muted num" }, `${money(used)} of ${money(c.amount)}`))));
      }),
      Object.entries(orphans).map(([name, used]) => h("li", {}, h("div", { class: "row" },
        tile(null, name),
        h("span", { class: "grow" },
          h("span", { class: "line" },
            h("span", { class: "name" }, name),
            h("span", { class: "num small over" }, money(used))),
          h("span", { class: "small muted" }, "Not in this month's budget")))))),
    !list.length && h("div", { class: "empty", style: "margin-top:12px" },
      h("h2", {}, "No budget for this month yet"),
      h("p", {}, "Add your first category, such as Snack, and how much you plan to spend on it.")),
    actions,
  ];
}

// ---------- Analysis (opened from Home) ----------

const HISTORY = 6;
// The last six months up to today, moved only when an older or later month is open.
function historyMonths() {
  const now = thisMonth();
  const end = month > now || month <= shiftMonth(now, -HISTORY) ? month : now;
  return Array.from({ length: HISTORY }, (_, i) => shiftMonth(end, i - HISTORY + 1));
}
const shortMoney = (n) => `Rp ${n.toLocaleString("id-ID", { notation: "compact", maximumFractionDigits: 1 })}`;

function toggleAnalysis() {
  analysisOpen = !analysisOpen;
  if (analysisOpen) {
    pastMonths = {};
    loadPastMonths();
  }
  render();
  $("analysis-toggle")?.focus();
}

// Earlier months are read once each time the analysis opens, to keep database use low.
async function loadPastMonths() {
  const b = budgetId;
  const cache = pastMonths;
  const wanted = historyMonths().filter((m) => m !== month && !cache[`${b}/${m}`]);
  pastError = false;
  try {
    await Promise.all(wanted.map(async (m) => {
      const [plan, spent] = await Promise.all([store.getMonth(b, m), store.getSpent(b, monthStart(m), monthEnd(m))]);
      cache[`${b}/${m}`] = { spent, planned: sum(Object.values(plan).map((c) => c.amount)) };
    }));
  } catch (e) {
    console.error(e);
    pastError = true;
  }
  if (cache === pastMonths && b === budgetId) render();
}

function analysis(spent, planned) {
  // Keeps this month right when the person moves on to another one.
  pastMonths[`${budgetId}/${month}`] = { spent, planned };
  return h("div", { id: "analysis" }, paceChart(spent, planned), shareChart(spent), monthsChart());
}

const chartCard = (title, ...body) => h("section", { class: "card" }, h("h2", {}, title), ...body);

// Running total by day, against the month's budget.
function paceChart(spent, planned) {
  if (!spent) return chartCard("Spending through the month", h("p", { class: "small muted" }, "Nothing spent this month yet."));
  // Days are counted from the start of the month, which is not always the 1st.
  const from = Date.parse(monthStart(month));
  const dayOf = (date) => Math.round((Date.parse(date) - from) / 864e5) + 1;
  const dateAt = (n) => new Date(from + (n - 1) * 864e5).toISOString().slice(0, 10);
  const days = dayOf(monthEnd(month));
  const lastSpent = Math.max(...transactions.map((t) => dayOf(t.date)));
  const end = month < thisMonth() ? days : month === thisMonth() ? Math.max(dayOf(ymd(new Date())), lastSpent) : lastSpent;

  const byDay = Array(end + 1).fill(0);
  for (const t of transactions) byDay[dayOf(t.date)] += t.amount;
  let running = 0;
  const totals = byDay.map((n) => (running += n)).slice(1);

  const top = Math.max(spent, planned) * 1.05;
  const x = (day) => ((day - 1) / (days - 1)) * 100;
  const y = (amount) => 100 - (amount / top) * 100;
  const label = (n) => new Date(`${dateAt(n)}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

  const readout = h("p", { class: "readout num", "aria-live": "polite" });
  const dot = h("i", { class: "dot" });
  const cursor = h("i", { class: "cursor" });
  let day = end;
  const show = (d) => {
    day = Math.min(end, Math.max(1, d));
    const total = totals[day - 1];
    readout.replaceChildren(
      h("b", {}, money(total)), ` spent by ${label(day)}`,
      h("span", { class: "muted" }, `${money(byDay[day])} on this day${planned ? `, ${Math.round((total / planned) * 100)}% of budget used` : ""}`));
    dot.style.cssText = `left:${x(day)}%;top:${y(total)}%`;
    cursor.style.left = `${x(day)}%`;
  };

  const art = document.createElement("template");
  const points = totals.map((n, i) => `${x(i + 1).toFixed(2)},${y(n).toFixed(2)}`).join(" ");
  art.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}"/></svg>`;

  const pick = (e) => {
    const box = plot.getBoundingClientRect();
    show(Math.round(((e.clientX - box.left) / box.width) * (days - 1)) + 1);
  };
  const plot = h("div", {
    class: "plot", tabindex: 0, role: "group",
    "aria-label": `Running total for ${monthName(month)}. Use the left and right arrow keys to read each day.`,
    onpointerdown: pick, onpointermove: pick,
    onkeydown: (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (step) { e.preventDefault(); show(day + step); }
    },
  },
    planned > 0 && h("div", { class: "limit", style: `top:${y(planned)}%` }),
    art.content.firstChild, cursor, dot);
  show(end);

  return chartCard("Spending through the month", readout, plot,
    h("div", { class: "days num", "aria-hidden": "true" },
      [1, 10, 20, days].map((d) => h("span", { style: `left:${x(d)}%` }, String(+dateAt(d).slice(8))))),
    planned > 0 && h("p", { class: "key small muted num" }, h("span", {}, h("i", { class: "k-limit" }), `Budget ${money(planned)}`)),
    h("p", { class: "small muted" }, "Slide along the chart to see each day."));
}

// Categories ranked by how much of the month's spending they took.
function shareChart(spent) {
  if (!spent) return null;
  const totals = {};
  for (const t of transactions) {
    const name = categoryOf(t)?.name || t.categoryName;
    totals[name] = (totals[name] || 0) + t.amount;
  }
  const ranked = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const percent = (n) => { const p = (n / spent) * 100; return p < 1 ? "<1%" : `${Math.round(p)}%`; };
  return chartCard("Where the money went",
    h("ol", { class: "shares" }, ranked.map(([name, n]) => h("li", {},
      h("div", { class: "line small" }, h("span", {}, name), h("span", { class: "num" }, money(n), h("b", {}, percent(n)))),
      h("div", { class: "share", "aria-hidden": "true" }, h("i", { style: `width:${(n / ranked[0][1]) * 100}%` }))))));
}

// Spent against budget for the last six months.
function monthsChart() {
  const title = "Compared with other months";
  let list = historyMonths().map((m) => ({ m, ...pastMonths[`${budgetId}/${m}`] }));
  if (list.some((x) => x.spent === undefined)) {
    return chartCard(title, pastError
      ? h("p", { class: "small muted" }, "Earlier months could not be loaded. ",
          h("button", { class: "link", type: "button", onclick: () => { loadPastMonths(); render(); } }, "Try again"))
      : h("p", { class: "small muted" }, "Loading earlier months…"));
  }
  const first = list.findIndex((x) => x.spent || x.planned);
  list = first < 0 ? [] : list.slice(first);
  if (list.length < 2) return chartCard(title, h("p", { class: "small muted" }, "Once a second month has data, the two are compared here."));

  const top = Math.max(...list.map((x) => Math.max(x.spent, x.planned)));
  const height = (n) => `${(n / top) * 100}%`;
  return chartCard(title,
    h("ul", { class: "months" }, list.map((x) => {
      const over = x.spent > x.planned;
      return h("li", {}, h("button", {
        type: "button", "aria-current": x.m === month && "true",
        "aria-label": `${monthName(x.m)}: spent ${money(x.spent)} of ${money(x.planned)}${over ? ", over budget" : ""}`,
        onclick: () => { if (x.m !== month) { month = x.m; watchMonth(); } },
      },
        h("span", { class: "col" },
          h("i", { class: over ? "is-over" : null, style: `height:${height(x.spent)}` }),
          x.planned > 0 && h("u", { style: `bottom:${height(x.planned)}` })),
        h("b", { class: "num" }, shortMoney(x.spent).slice(3)),
        h("span", {}, monthName(x.m, { month: "short" }))));
    })),
    h("p", { class: "key small muted" },
      h("span", {}, h("i", { class: "k-spent" }), "Spent"),
      list.some((x) => x.spent > x.planned) && h("span", {}, h("i", { class: "k-over" }), "Over budget"),
      h("span", {}, h("i", { class: "k-plan" }), "Budget")),
    h("p", { class: "small muted" }, "Amounts in rupiah. Tap a month to open it."));
}

function transactionScreen() {
  if (!categories || !transactions) return [monthHeader(), h("p", { class: "loading" }, "Loading…")];

  const days = {};
  for (const t of [...transactions].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)) {
    (days[t.date] ||= []).push(t);
  }
  const shared = budget().memberEmails.length > 1;

  return [
    monthHeader(),
    !transactions.length && h("div", { class: "empty", style: "margin-top:20px" },
      h("h2", {}, "No transactions this month"),
      h("p", {}, "Record what you spend and it is counted against its category.")),
    ...Object.entries(days).map(([date, list]) => h("section", {},
      h("h2", { class: "day num" },
        h("span", {}, longDate(date)),
        h("span", {}, money(sum(list.map((t) => t.amount))))),
      h("ul", { class: "list" }, list.map((t) => {
        const category = categoryOf(t);
        const name = category?.name || t.categoryName;
        const who = shared && (t.createdByEmail === user.email ? "you" : t.createdByName || t.createdByEmail);
        const details = [t.description && name, who && `by ${who}`].filter(Boolean).join(", ");
        return h("li", {}, h("button", { class: "row", type: "button", onclick: () => transactionSheet(t) },
          tile(category, name),
          h("span", { class: "grow" },
            h("span", { class: "line" },
              h("span", { class: "name" }, t.description || name),
              h("span", { class: "amount num" }, money(t.amount))),
            details && h("span", { class: "small muted" }, details))));
      })))),
  ];
}

function profileScreen() {
  const b = budget();
  const others = b.memberEmails.filter((e) => e !== b.ownerEmail);
  return [
    h("header", { class: "row", style: "padding:20px 0" },
      user.photo ? h("img", { class: "tile", src: user.photo, alt: "", referrerpolicy: "no-referrer" }) : tile({ order: 0 }, user.name || "?"),
      h("div", { class: "grow" },
        h("h1", { class: "name", style: "font-size:19px" }, user.name),
        h("p", { class: "small muted", style: "overflow-wrap:anywhere" }, user.email))),

    budgets.length > 1 && h("section", { class: "section" },
      h("h2", {}, "Budget to show"),
      h("ul", { class: "list" }, budgets.map((x) => h("li", {},
        h("button", { class: "row", type: "button", "aria-pressed": String(x.id === budgetId), onclick: () => x.id !== budgetId && selectBudget(x.id) },
          h("span", { class: "grow" },
            h("span", { class: "name" }, x.name), h("br"),
            h("span", { class: "small muted" }, x.id === user.uid ? "Yours" : `Shared by ${x.ownerName || x.ownerEmail}`)),
          x.id === budgetId && h("b", { class: "small", style: "color:var(--accent)" }, "Showing")))))),

    h("section", { class: "section" },
      h("h2", {}, isOwner() ? "This budget" : "Shared with you"),
      h("ul", { class: "list" },
        h("li", {}, h("div", { class: "row" },
          h("span", { class: "grow" }, h("span", { class: "small muted" }, "Name"), h("br"), h("span", { class: "name" }, b.name)),
          isOwner() && h("button", { class: "link", type: "button", onclick: renameSheet }, "Rename"))),
        h("li", {}, h("div", { class: "row" },
          h("span", { class: "grow" }, h("span", { class: "small muted" }, "Month starts on"), h("br"),
            h("span", { class: "name" }, startDayName(startDay)), h("br"),
            h("span", { class: "small muted num" }, `${monthName(thisMonth())}: ${monthRange(thisMonth())}`)),
          isOwner() && h("button", { class: "link", type: "button", "aria-label": "Change the day a month starts", onclick: startDaySheet }, "Change"))),
        !isOwner() && h("li", {}, h("div", { class: "row" },
          h("span", { class: "grow" }, h("span", { class: "small muted" }, "Owner"), h("br"),
            h("span", { class: "name" }, b.ownerName || b.ownerEmail)),
          h("button", { class: "link danger", type: "button", onclick: leaveSheet }, "Leave"))))),

    isOwner() && h("section", { class: "section" },
      h("h2", {}, "People with access"),
      others.length
        ? h("ul", { class: "list" }, others.map((email) => h("li", {}, h("div", { class: "row" },
            h("span", { class: "grow name" }, email),
            h("button", { class: "link danger", type: "button", "aria-label": `Remove ${email}`, onclick: () => removePersonSheet(email) }, "Remove")))))
        : h("p", { class: "small muted" }, "Only you. People you add can see this budget and add or change its categories and transactions."),
      h("div", { class: "actions" },
        h("button", { class: "btn primary", type: "button", onclick: shareSheet }, "Share with someone"),
        others.length > 0 && h("button", { class: "btn", type: "button", onclick: sendLink }, "Send app link"))),

    sizeSection(),

    h("div", { class: "section" },
      h("button", { class: "btn wide", type: "button", onclick: () => {
        if (!navigator.onLine) return toast("Connect to the internet before signing out, so nothing unsaved is lost.");
        store.signOut();
      } }, "Sign out")),
  ];
}

function sizeSection() {
  const value = h("output", { class: "num", for: "size" }, `${savedSize()}%`);
  const slider = h("input", {
    id: "size", type: "range", min: SIZE_MIN, max: 100, step: 5, value: savedSize(),
    oninput: () => { value.textContent = `${slider.value}%`; },
    // Applied on release: resizing while dragging would move the slider away from the finger.
    onchange: () => { localStorage.setItem("ui-size", slider.value); applySize(); },
  });
  return h("section", { class: "section" },
    h("h2", {}, "Display"),
    h("div", { class: "card size" },
      h("div", { class: "pair" }, h("label", { for: "size" }, "Text and button size"), value),
      slider,
      h("div", { class: "pair small muted", "aria-hidden": "true" }, h("span", {}, "Smaller"), h("span", {}, "Normal")),
      h("p", { class: "small muted" }, "Saved on this device only.")));
}

// ---------- Sheets ----------

function openSheet(title, ...body) {
  $("sheet").replaceChildren(
    h("div", { class: "sheet-head" },
      h("h2", { id: "sheet-title" }, title),
      h("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: closeSheet }, icon("M6 6l12 12M18 6L6 18"))),
    ...body);
  if (!$("sheet").open) $("sheet").showModal();
}
const closeSheet = () => $("sheet").close();

function field(label, input) {
  return h("label", { class: "field" }, h("span", {}, label), input);
}

function moneyInput(value) {
  const input = h("input", {
    type: "text", inputmode: "numeric", autocomplete: "off", placeholder: "0", class: "num",
    value: value ? value.toLocaleString("id-ID") : "",
    oninput: () => {
      const digits = input.value.replace(/\D/g, "").slice(0, 12);
      input.value = digits ? Number(digits).toLocaleString("id-ID") : "";
    },
  });
  input.amount = () => Number(input.value.replace(/\D/g, ""));
  return input;
}
const moneyField = (label, input) => field(label, h("div", { class: "money" }, h("span", { "aria-hidden": "true" }, "Rp"), input));

// Browsers always show their own short format in a date input, so the long date is
// drawn on top of it. The real input stays underneath and still opens the calendar.
function dateInput(props) {
  const text = h("span", { "aria-hidden": "true" });
  const show = () => { text.textContent = input.value ? longDate(input.value) : "Choose a date"; };
  const input = h("input", {
    type: "date", required: true, ...props, oninput: show,
    onclick: () => { try { input.showPicker(); } catch { /* the browser opens it itself */ } },
  });
  show();
  return { input, element: h("div", { class: "date" }, input, text, icon("M5 6h14v14H5zM5 10h14M9 3v4M15 3v4")) };
}

function confirmSheet(title, text, action, onConfirm) {
  openSheet(title,
    h("p", { class: "muted" }, text),
    h("div", { class: "actions" },
      h("button", { class: "btn", type: "button", onclick: closeSheet }, "Cancel"),
      h("button", { class: "btn danger", type: "button", onclick: () => { closeSheet(); onConfirm(); } }, action)));
}

const nextOrder = (from) => Math.max(-1, ...sortedCategories(from).map((c) => c.order || 0)) + 1;
const nameTaken = (name, exceptId) => sortedCategories().some((c) => c.id !== exceptId && same(c.name, name));

function categorySheet(category) {
  // Captured now, so a save can't land in another month or budget.
  const [b, m] = [budgetId, month];
  const name = h("input", { type: "text", maxlength: 60, autocomplete: "off", placeholder: "Snack", value: category?.name || "" });
  const amount = moneyInput(category?.amount);
  const error = h("p", { class: "error", role: "alert" });
  openSheet(category ? "Edit category" : "Add category", h("form", {
    onsubmit: (e) => {
      e.preventDefault();
      const label = name.value.trim();
      if (!label) { error.textContent = "Enter a category name."; return name.focus(); }
      if (nameTaken(label, category?.id)) { error.textContent = `${label} is already in this month.`; return name.focus(); }
      save(store.saveCategories(b, m, {
        [category?.id || store.newId()]: { name: label, amount: amount.amount(), order: category?.order ?? nextOrder() },
      }));
      closeSheet();
    },
  },
    field("Category", name),
    moneyField(`Projected for ${monthName(m)}`, amount),
    error,
    h("button", { class: "btn primary wide" }, category ? "Save changes" : "Add category"),
    category && h("button", { class: "link danger", type: "button", onclick: () =>
      confirmSheet(`Delete ${category.name}?`,
        `It is removed from ${monthName(m)} only. Its transactions stay and still count as spending.`,
        "Delete category", () => save(store.deleteCategory(b, m, category.id))) }, "Delete category")));
  if (!category) name.focus();
}

async function copyFrom(prev) {
  const [b, m] = [budgetId, month];
  try {
    const source = await store.getMonth(b, prev);
    if (b !== budgetId || m !== month) return;
    const missing = Object.entries(source).filter(([id, c]) => !categories[id] && !nameTaken(c.name));
    if (!Object.keys(source).length) return toast(`${monthName(prev)} has no categories to copy.`);
    if (!missing.length) return toast(`Everything from ${monthName(prev)} is already here.`);
    save(store.saveCategories(b, m, Object.fromEntries(missing)));
    toast(`Copied ${missing.length} ${missing.length === 1 ? "category" : "categories"} from ${monthName(prev)}.`);
  } catch (e) {
    console.error(e);
    toast(`${monthName(prev)} could not be loaded. Check your connection.`);
  }
}

// A dropdown that filters while typing. Text that matches nothing can be added as a new category.
// plan() gives the categories of the month the transaction falls in.
function categoryPicker(t, plan) {
  let active = -1;
  let options = [];
  let newName = null; // set only when the person picks the "Add ... as a new category" row

  const known = () => {
    const list = [];
    const add = ({ id, name }) => { if (!list.some((c) => c.id === id || same(c.name, name))) list.push({ id, name }); };
    sortedCategories(plan()).forEach(add);
    sortedCategories().forEach(add); // the month on screen, when the date is in another one
    // The category of an older transaction may have been deleted from this month.
    if (t) add({ id: t.categoryId, name: t.categoryName });
    return list;
  };
  const input = h("input", {
    id: "category", type: "text", role: "combobox", maxlength: 60, autocomplete: "off", placeholder: "Type or choose",
    "aria-expanded": "false", "aria-controls": "category-list", "aria-autocomplete": "list",
    value: t ? categoryOf(t)?.name || t.categoryName : "",
    onfocus: () => { input.select(); open(); },
    onclick: () => { if (list.hidden) open(); },
    oninput: () => { newName = null; open(input.value); },
    onblur: () => close(),
    onkeydown: (e) => {
      if (list.hidden) { if (e.key === "ArrowDown") { e.preventDefault(); open(); } return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        if (options.length) mark(active < 0 && step < 0 ? options.length - 1 : (active + step + options.length) % options.length);
      } else if (e.key === "Enter" && options[active]) {
        e.preventDefault();
        choose(options[active]);
      } else if (e.key === "Escape") {
        e.preventDefault(); // closes the list, not the whole form
        close();
      }
    },
  });
  // Keeps the cursor in the field, so a tap on a row is not lost when the list closes.
  const list = h("ul", { id: "category-list", role: "listbox", "aria-label": "Categories", hidden: true, onmousedown: (e) => e.preventDefault() });

  function open(typed = "") {
    const text = typed.trim();
    const all = known();
    // Names starting with the text come first, then words starting with it, then the rest.
    const rank = (c) => {
      const at = ` ${c.name.toLowerCase()}`.indexOf(` ${text.toLowerCase()}`);
      return at < 0 ? 2 : Math.min(at, 1);
    };
    options = all.filter((c) => c.name.toLowerCase().includes(text.toLowerCase()));
    if (text) options.sort((x, y) => rank(x) - rank(y));
    if (text && !all.some((c) => same(c.name, text))) options.push({ add: text });
    list.replaceChildren(...options.map((o, i) => h("li", {
      id: `category-${i}`, role: "option", "aria-selected": "false", class: o.add ? "add" : null, onclick: () => choose(o),
    }, o.add ? `+ Add “${o.add}” as a new category` : o.name)));
    if (!options.length) list.replaceChildren(h("li", { class: "hint" }, "Type a name to add your first category."));
    list.scrollTop = 0;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    mark(text && options.length ? 0 : -1);
    // Waits for the phone keyboard to finish opening.
    setTimeout(() => { if (!list.hidden) list.scrollIntoView({ block: "nearest" }); }, 300);
  }
  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  function mark(i) {
    active = i;
    [...list.children].forEach((li, n) => { if (options.length) li.setAttribute("aria-selected", String(n === i)); });
    if (i < 0) return input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-activedescendant", `category-${i}`);
    list.children[i].scrollIntoView({ block: "nearest" });
  }
  function choose(o) {
    input.value = o.add || o.name;
    newName = o.add || null;
    close();
  }

  return {
    input,
    element: h("div", { class: "field picker" }, h("label", { for: "category" }, "Category"),
      h("div", { class: "picker-box" }, input, icon("M6 9l6 6 6-6"), list)),
    // { id, name }, { name } for a new category, or null when the text is not a choice yet
    value() {
      const text = input.value.trim();
      return known().find((c) => same(c.name, text)) || (newName && same(newName, text) ? { name: newName } : null);
    },
  };
}

function transactionSheet(t) {
  const [b, m] = [budgetId, month];
  const today = ymd(new Date());
  const defaultDate = monthOf(today) === m ? today : m < monthOf(today) ? monthEnd(m) : monthStart(m);

  // The date decides which month a transaction counts in, whatever month is on screen.
  let target = m;
  let plan = categories;
  const note = h("p", { class: "small muted", "aria-live": "polite" });
  function detectMonth() {
    const next = date.input.value ? monthOf(date.input.value) : m;
    note.hidden = !date.input.value || (startDay === 1 && next === m);
    note.classList.toggle("moved", next !== m);
    note.textContent = `Counts in ${monthName(next)} (${monthRange(next)})${next === m ? "." : `, not ${monthName(m)}.`}`;
    if (next === target) return;
    target = next;
    plan = next === m ? categories : {};
    if (next !== m) {
      store.getMonth(b, next).then((c) => { if (target === next) plan = c; })
        .catch((e) => console.warn("Categories of the other month not loaded", e));
    }
  }

  const picker = categoryPicker(t, () => plan);
  const amount = moneyInput(t?.amount);
  const description = h("input", { type: "text", maxlength: 200, autocomplete: "off", placeholder: "Chitato", value: t?.description || "" });
  const date = dateInput({ min: "2000-01-01", max: "2099-12-31", value: t?.date || defaultDate });
  date.input.addEventListener("input", detectMonth);
  detectMonth();
  const error = h("p", { class: "error", role: "alert" });

  openSheet(t ? "Edit transaction" : "Add transaction", h("form", {
    onsubmit: (e) => {
      e.preventDefault();
      if (!amount.amount()) { error.textContent = "Enter an amount."; return amount.focus(); }
      const category = picker.value();
      if (!category) {
        error.textContent = picker.input.value.trim() ? "Pick a category from the list, or add it as a new one." : "Choose a category.";
        return picker.input.focus();
      }
      const categoryName = category.name;
      const categoryId = category.id || store.newId();
      if (!category.id) save(store.saveCategories(b, target, { [categoryId]: { name: categoryName, amount: 0, order: nextOrder(plan) } }));
      const data = {
        month: date.input.value.slice(0, 7), date: date.input.value, categoryId, categoryName,
        description: description.value.trim(), amount: amount.amount(),
      };
      save(t ? store.updateTransaction(b, t.id, data) : store.addTransaction(b, data));
      closeSheet();
      if (target !== m) toast(`Saved in ${monthName(target)}.`);
    },
  },
    moneyField("Amount", amount),
    picker.element,
    field("Description (optional)", description),
    field("Date", date.element),
    note,
    error,
    h("button", { class: "btn primary wide" }, t ? "Save changes" : "Add transaction"),
    t && h("button", { class: "link danger", type: "button", onclick: () =>
      confirmSheet("Delete this transaction?", `${t.description || t.categoryName}, ${money(t.amount)}. This cannot be undone.`,
        "Delete transaction", () => save(store.deleteTransaction(b, t.id))) }, "Delete transaction")));
  if (!t) amount.focus();
}

function renameSheet() {
  const b = budgetId;
  const name = h("input", { type: "text", maxlength: 60, autocomplete: "off", value: budget().name });
  openSheet("Rename budget", h("form", { onsubmit: (e) => {
    e.preventDefault();
    if (!name.value.trim()) return name.focus();
    save(store.renameBudget(b, name.value.trim()));
    closeSheet();
  } }, field("Budget name", name), h("button", { class: "btn primary wide" }, "Save name")));
}

const startDayName = (day) => {
  const end = { 1: "st", 2: "nd", 3: "rd" }[day > 10 && day < 14 ? 0 : day % 10] || "th";
  return day > 1 ? `${day}${end} of the month before` : "1st";
};

function startDaySheet() {
  const b = budgetId;
  const preview = h("p", { class: "small muted", "aria-live": "polite" });
  const show = () => {
    const m = ymd(new Date()).slice(0, 7);
    preview.textContent = `${monthName(m)} would run from ${longDate(monthStart(m, +day.value))} to ${longDate(monthEnd(m, +day.value))}.`;
  };
  // Stops at 28, the last day every month has.
  const day = h("select", { onchange: show }, Array.from({ length: 28 }, (_, i) =>
    h("option", { value: i + 1, selected: i + 1 === startDay }, startDayName(i + 1))));
  show();
  openSheet("Month starts on", h("form", { onsubmit: (e) => {
    e.preventDefault();
    save(store.setStartDay(b, +day.value), "Not saved. The rules in Firebase need updating first, see the README.");
    closeSheet();
  } },
    field("First day", day),
    preview,
    h("p", { class: "small muted" }, "Applies to every month and to everyone who shares this budget. Transactions move to the month their date falls in. Nothing is deleted, and you can change it back."),
    h("button", { class: "btn primary wide" }, "Save")));
}

function shareSheet() {
  const b = budgetId;
  const email = h("input", { type: "email", autocomplete: "off", autocapitalize: "none", placeholder: "name@gmail.com" });
  const error = h("p", { class: "error", role: "alert" });
  openSheet("Share with someone", h("form", { novalidate: true, onsubmit: (e) => {
    e.preventDefault();
    const value = email.value.trim().toLowerCase();
    const members = budget().memberEmails;
    if (!value || !email.checkValidity()) error.textContent = "Enter a full email address.";
    else if (members.includes(value)) error.textContent = "This person already has access.";
    else if (members.length >= 20) error.textContent = "A budget can have up to 20 people.";
    else {
      save(store.share(b, value));
      closeSheet();
      return toast("Added. Use Send app link to let them know.");
    }
    email.focus();
  } },
    field("Their Google account email", email),
    h("p", { class: "small muted" }, "They see this budget after signing in here with that email, and can add or change categories and transactions."),
    error,
    h("button", { class: "btn primary wide" }, "Give access")));
  email.focus();
}

function removePersonSheet(email) {
  const b = budgetId;
  confirmSheet("Remove access?", `${email} will no longer see this budget. Transactions they added stay.`,
    "Remove access", () => save(store.unshare(b, email)));
}

function leaveSheet() {
  const b = budgetId;
  confirmSheet("Leave this budget?", "You will no longer see it. The owner can share it with you again.",
    "Leave budget", () => save(store.unshare(b, user.email)));
}

async function sendLink() {
  const url = location.origin + location.pathname;
  try {
    if (navigator.share) await navigator.share({ title: "Monthly Budget", text: "I shared my budget with you. Sign in with your Google account to see it.", url });
    else { await navigator.clipboard.writeText(url); toast("Link copied."); }
  } catch (e) {
    if (e.name !== "AbortError") toast(`Send them this address: ${url}`);
  }
}

// ---------- Start ----------

$("add").addEventListener("click", () => transactionSheet());
$("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) closeSheet(); });
window.addEventListener("hashchange", () => { closeSheet(); render(); window.scrollTo(0, 0); });

async function start() {
  const params = new URLSearchParams(location.search);
  // ?emulator is for local testing only and is ignored on the published site.
  const emulator = ["localhost", "127.0.0.1"].includes(location.hostname) && params.has("emulator");
  if (emulator || (firebaseConfig.projectId && !params.has("demo"))) {
    const { createFirebaseStore } = await import("./store-firebase.js");
    store = emulator
      ? createFirebaseStore({ apiKey: "demo", authDomain: "localhost", projectId: "demo-budget", appId: "demo" }, { emulator })
      : createFirebaseStore(firebaseConfig);
  } else {
    const { createDemoStore } = await import("./store-demo.js");
    store = createDemoStore();
  }
  store.onUser(onUser);
}

// For opening the installed app offline; the site works the same without it.
navigator.serviceWorker?.register("sw.js").catch((e) => console.warn("Offline use is not available", e));

start().catch((e) => {
  console.error(e);
  $("screen").replaceChildren(h("p", { class: "loading" }, "The app could not start. Check your connection and reload the page."));
});
