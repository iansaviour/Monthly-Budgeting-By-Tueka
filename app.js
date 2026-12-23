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
const thisMonth = () => ymd(new Date()).slice(0, 7);
const monthDate = (m) => new Date(+m.slice(0, 4), +m.slice(5) - 1, 1);
const shiftMonth = (m, by) => { const d = monthDate(m); d.setMonth(d.getMonth() + by); return ymd(d).slice(0, 7); };
const monthName = (m, opts = { month: "long", year: "numeric" }) => monthDate(m).toLocaleDateString("en-GB", opts);
const lastDay = (m) => { const d = monthDate(m); d.setMonth(d.getMonth() + 1, 0); return ymd(d); };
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
function save(promise) {
  promise.catch((e) => {
    console.error(e);
    toast(e.code === "permission-denied"
      ? "Not saved. You no longer have access to this budget."
      : "Not saved. Please try again.");
  });
}

// ---------- State ----------

let store;
let user;               // undefined = still checking, null = signed out
let budgets = null;
let budgetId = null;
let month = thisMonth();
let categories = null;  // { id: { name, amount, order } }
let transactions = null;
let loadError = "";
let stopBudgets = () => {};
let stopMonth = () => {};

const budget = () => budgets?.find((b) => b.id === budgetId);
const isOwner = () => budgetId === user.uid;
const sortedCategories = () =>
  Object.entries(categories || {}).map(([id, c]) => ({ id, ...c }))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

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
    if (pick && pick.id !== budgetId) selectBudget(pick.id);
    else render();
  }, fail);
  store.ensureOwnBudget().catch((e) => { if (!budgets?.length) fail(e); });
}

function selectBudget(id) {
  budgetId = id;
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
  const b = store.watchTransactions(budgetId, month, (t) => { transactions = t; render(); }, fail);
  stopMonth = () => { a(); b(); };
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
    h("h1", {}, monthName(month), budgets.length > 1 && h("small", {}, budget().name)),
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
  for (const t of transactions) spentBy[t.categoryId] = (spentBy[t.categoryId] || 0) + t.amount;
  const planned = sum(list.map((c) => c.amount));
  const spent = sum(transactions.map((t) => t.amount));
  const left = planned - spent;

  // Spending whose category was removed from this month still counts, so show it.
  const orphans = {};
  for (const t of transactions) {
    if (!categories[t.categoryId]) orphans[t.categoryName] = (orphans[t.categoryName] || 0) + t.amount;
  }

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
        h("p", {}, h("span", { class: "small muted" }, "Projected"), h("b", {}, money(planned))))),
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
        h("span", {}, new Date(`${date}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })),
        h("span", {}, money(sum(list.map((t) => t.amount))))),
      h("ul", { class: "list" }, list.map((t) => {
        const category = categories[t.categoryId];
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

    h("div", { class: "section" },
      h("button", { class: "btn wide", type: "button", onclick: () => {
        if (!navigator.onLine) return toast("Connect to the internet before signing out, so nothing unsaved is lost.");
        store.signOut();
      } }, "Sign out")),
  ];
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

function confirmSheet(title, text, action, onConfirm) {
  openSheet(title,
    h("p", { class: "muted" }, text),
    h("div", { class: "actions" },
      h("button", { class: "btn", type: "button", onclick: closeSheet }, "Cancel"),
      h("button", { class: "btn danger", type: "button", onclick: () => { closeSheet(); onConfirm(); } }, action)));
}

const nextOrder = () => Math.max(-1, ...sortedCategories().map((c) => c.order || 0)) + 1;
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

function transactionSheet(t) {
  const [b, m] = [budgetId, month];
  const list = sortedCategories();
  const today = ymd(new Date());
  const defaultDate = today.startsWith(m) ? today : m < today ? lastDay(m) : `${m}-01`;
  let chosen = t?.categoryId ?? (list.length ? null : "new");

  const amount = moneyInput(t?.amount);
  const description = h("input", { type: "text", maxlength: 200, autocomplete: "off", placeholder: "Chitato", value: t?.description || "" });
  const date = h("input", { type: "date", min: `${m}-01`, max: lastDay(m), required: true, value: t?.date || defaultDate });
  const newName = h("input", { type: "text", maxlength: 60, autocomplete: "off", placeholder: "Snack" });
  const newField = field("New category name", newName);
  newField.hidden = chosen !== "new";
  const error = h("p", { class: "error", role: "alert" });

  const chip = (id, label) => h("label", { class: "chip" },
    h("input", { type: "radio", name: "category", value: id, checked: chosen === id, onchange: () => {
      chosen = id;
      newField.hidden = id !== "new";
      if (id === "new") newName.focus();
    } }),
    h("span", {}, label));

  openSheet(t ? "Edit transaction" : "Add transaction", h("form", {
    onsubmit: (e) => {
      e.preventDefault();
      if (!amount.amount()) { error.textContent = "Enter an amount."; return amount.focus(); }
      if (!chosen) { error.textContent = "Choose a category."; return; }
      let categoryId = chosen;
      let categoryName = categories[chosen]?.name || t?.categoryName || list.find((c) => c.id === chosen)?.name;
      if (chosen === "new") {
        categoryName = newName.value.trim();
        if (!categoryName) { error.textContent = "Enter a name for the new category."; return newName.focus(); }
        const existing = sortedCategories().find((c) => same(c.name, categoryName));
        categoryId = existing?.id || store.newId();
        if (!existing) save(store.saveCategories(b, m, { [categoryId]: { name: categoryName, amount: 0, order: nextOrder() } }));
      }
      const data = {
        month: m, date: date.value, categoryId, categoryName,
        description: description.value.trim(), amount: amount.amount(),
      };
      save(t ? store.updateTransaction(b, t.id, data) : store.addTransaction(b, data));
      closeSheet();
    },
  },
    moneyField("Amount", amount),
    h("fieldset", { class: "field" }, h("legend", {}, "Category"),
      h("div", { class: "chips" },
        list.map((c) => chip(c.id, c.name)),
        t && !categories[t.categoryId] && chip(t.categoryId, t.categoryName),
        chip("new", "+ New category"))),
    newField,
    field("Description (optional)", description),
    field("Date", date),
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

start().catch((e) => {
  console.error(e);
  $("screen").replaceChildren(h("p", { class: "loading" }, "The app could not start. Check your connection and reload the page."));
});
