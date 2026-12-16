/** The pages inside the Saleor dashboard. The dashboard sends the staff member's token, language and theme. */
import { texts } from "./texts.js";

const root = document.documentElement;
const page = document.getElementById("page");
const dashboard = root.dataset.dashboard;
const query = new URLSearchParams(location.search);
const isPanel = location.pathname.endsWith("/order");

let token = "";
let language = "fa";
let tab = location.pathname.endsWith("/payments") ? "payments" : "settings";
let t = texts.fa;

/* ---------- small helpers ---------- */

/** Builds an element. Text is always set as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else if (name in element && name !== "list") element[name] = value;
    else element.setAttribute(name, value === true ? "" : value);
  }
  element.append(...children.flat(Infinity).filter((child) => child || child === 0));
  return element;
}
const locale = () => (language === "fa" ? "fa-IR" : "en-GB");
const number = (n) => Math.floor(n).toLocaleString(locale());
const toman = (rials) => t.toman(number(rials / 10));
/** Codes that contain letters stay as they are, so that they can be searched for in the gateway's panel. */
const digits = (text) => (language === "fa" && !/[a-z]/i.test(text) ? String(text).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]) : String(text));
const latin = (text) => text.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 0xf));
const dateTime = (text) =>
  new Date(text).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tehran" });

/* ---------- talking to the dashboard ---------- */

const tell = (type, payload) =>
  parent.postMessage({ type, payload: { actionId: crypto.randomUUID(), ...payload } }, dashboard);
const toast = (status, title) => tell("notification", { status, title });
const openOrder = (id) => tell("redirect", { to: `/orders/${encodeURIComponent(id)}` });

function setLanguage(code) {
  language = code?.toLowerCase().startsWith("fa") ? "fa" : "en";
  t = texts[language];
  root.lang = language;
  root.dir = language === "fa" ? "rtl" : "ltr";
  document.title = t.title;
}
const setTheme = (theme) => (root.dataset.theme = theme?.toLowerCase().includes("dark") ? "dark" : "light");

addEventListener("message", ({ origin, source, data }) => {
  if (origin !== dashboard || source !== parent) return;
  const { type, payload = {} } = data ?? {};
  if (type === "handshake" || type === "tokenRefresh") {
    const isFirst = !token;
    token = payload.token;
    if (isFirst) draw();
  } else if (type === "theme") setTheme(payload.theme);
  else if (type === "localeChanged") {
    const before = language;
    setLanguage(payload.locale);
    if (before !== language && token) draw();
  }
});

class CallError extends Error {
  constructor(answer) {
    super(answer.code ?? answer.error);
    this.answer = answer;
  }
}
async function call(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
  const answer = await response.json().catch(() => ({ error: "other" }));
  if (!response.ok) throw new CallError(answer);
  return answer;
}
const errorText = (error) => t.errors[error.message] ?? t.errors.other;

/* ---------- settings ---------- */

function field({ id, label, hint, wide, control }) {
  const error = h("p", { className: "error", id: `${id}-error`, role: "alert" });
  const note = hint && h("p", { className: "hint", id: `${id}-hint` }, hint);
  control.id = id;
  control.setAttribute("aria-describedby", `${id}-hint ${id}-error`);
  return h("div", { className: wide ? "field wide" : "field" }, h("label", { htmlFor: id }, label), control, note, error);
}
const toggle = (label, checked, onchange) => {
  const input = h("input", { type: "checkbox", role: "switch", checked, onchange });
  return { input, element: h("label", { className: "switch" }, input, h("span", {}, label)) };
};

function showError({ field: name, code }) {
  const control = document.getElementById(name);
  const box = document.getElementById(`${name}-error`);
  if (control?.closest("details")) control.closest("details").open = true;
  if (!control || !box) return toast("error", t.errors[code] ?? t.errors.other);
  box.textContent = t.errors[code] ?? t.errors.other;
  control.setAttribute("aria-invalid", "true");
  control.focus();
}
function clearErrors() {
  for (const box of document.querySelectorAll(".field .error")) box.textContent = "";
  for (const control of document.querySelectorAll("[aria-invalid]")) control.removeAttribute("aria-invalid");
}

/** Which gateways are unfolded, so that saving does not fold them. */
const opened = new Set();
const BANKS = ["saman", "mellat", "sadad", "parsian", "pasargad", "saderat", "eghtesadnovin", "irankish"];
const sectionOf = (id) => (BANKS.includes(id) ? "bank" : ["snapppay", "torobpay", "digipay"].includes(id) ? "credit" : "card");

function gatewayGroup(id, saved, isChanged) {
  const enabled = toggle(t.on, saved.enabled);
  enabled.input.setAttribute("aria-label", `${t.gateways[id]}: ${t.on}`);
  const testMode = toggle(t.testMode, saved.testMode);
  const name = h("input", { type: "text", value: saved.name, maxLength: 60 });
  const codes = saved.codes.map(({ key, isLong, isSaved, ending, options, value }) => {
    const control = options
      ? h("select", { className: "ltr" }, options.map((one) => h("option", { value: one, selected: one === value }, one)))
      : h(isLong ? "textarea" : "input", {
          className: "ltr",
          autocomplete: "off",
          placeholder: isSaved ? t.savedCode(ending) : "",
        });
    control.spellcheck = false;
    return { key, control, label: t.ownCodes[id]?.[key] ?? t.codes[key], wide: isLong };
  });
  const max = h("input", {
    type: "text",
    inputMode: "numeric",
    value: saved.maxAmount === null ? "" : number(saved.maxAmount / 10),
    onblur: () => {
      const amount = latin(max.value).replace(/\D/g, "");
      max.value = amount && number(Number(amount));
    },
  });

  const answer = h("span", { role: "status" });
  const check = h("button", { type: "button", className: "btn" }, t.check);
  check.addEventListener("click", async () => {
    if (isChanged()) return void (answer.textContent = t.checkSaveFirst);
    check.disabled = true;
    answer.className = "muted";
    answer.textContent = t.checking;
    try {
      const result = await call("POST", `/api/settings/check/${id}`);
      answer.className = result.ok ? "muted" : "error";
      answer.textContent = result.ok
        ? result.testMode ? t.checkOkTest : t.checkOk
        : (result.message ?? t.checkReason[result.reason] ?? t.errors.other);
    } catch (error) {
      answer.className = "error";
      answer.textContent = errorText(error);
    }
    check.disabled = false;
  });

  const state = !saved.enabled ? "off" : saved.testMode ? "test" : "on";
  const element = h(
    "details",
    {
      className: "group",
      open: opened.has(id),
      ontoggle: ({ target }) => (target.open ? opened.add(id) : opened.delete(id)),
    },
    h(
      "summary",
      {},
      h("h3", {}, t.gateways[id]),
      h("span", { className: `status ${{ off: "plain", on: "good", test: "wait" }[state]}` }, t.state[state]),
    ),
    h(
      "div",
      { className: "fields" },
      h("div", { className: "wide" }, enabled.element),
      t.notes[id] && h("p", { className: "hint wide" }, t.notes[id]),
      codes.map(({ key, control, label, wide }) => field({ id: `${id}.${key}`, label, control, wide })),
      field({ id: `${id}.name`, label: t.name, control: name }),
      field({ id: `${id}.maxAmount`, label: t.max, hint: t.maxHint, control: max }),
      saved.hasTestMode
        ? h("div", { className: "field" }, testMode.element, h("p", { className: "hint" }, t.testHint))
        : h("p", { className: "hint" }, t.noTest),
      h("div", { className: "row wide" }, check, answer),
    ),
  );
  const read = () => {
    const amount = latin(max.value).replace(/\D/g, "");
    return {
      enabled: enabled.input.checked,
      testMode: testMode.input.checked,
      name: name.value,
      codes: Object.fromEntries(codes.map(({ key, control }) => [key, control.value])),
      maxAmount: amount ? Number(amount) * 10 : null,
    };
  };
  return { element, read };
}

async function settingsTab(box) {
  const saved = await call("GET", "/api/settings");
  const origins = h("textarea", { className: "ltr", value: saved.returnOrigins.join("\n") });
  origins.spellcheck = false;
  let atStart = "";
  const read = () => ({
    gateways: Object.fromEntries(groups.map(([id, group]) => [id, group.read()])),
    returnOrigins: origins.value.split("\n"),
  });
  const isChanged = () => JSON.stringify(read()) !== atStart;
  const groups = Object.entries(saved.gateways).map(([id, gateway]) => [id, gatewayGroup(id, gateway, isChanged)]);
  const part = (name) => {
    const own = groups.filter(([id]) => sectionOf(id) === name).map(([, group]) => group.element);
    return h("section", { className: "part" }, h("h2", {}, t.sections[name]), own);
  };
  const save = h("button", { type: "submit", className: "btn primary" }, t.save);

  const form = h(
    "form",
    {
      noValidate: true,
      onsubmit: async (event) => {
        event.preventDefault();
        clearErrors();
        save.disabled = true;
        save.textContent = t.saving;
        try {
          await call("PUT", "/api/settings", read());
          toast("success", t.saved);
          await draw();
        } catch (error) {
          if (error.answer?.field) showError(error.answer);
          else toast("error", errorText(error));
        }
        save.disabled = false;
        save.textContent = t.save;
      },
    },
    ["card", "bank", "credit"].map(part),
    h(
      "section",
      { className: "part" },
      field({ id: "returnOrigins", label: t.origins, hint: t.originsHint, wide: true, control: origins }),
    ),
    h("div", { className: "save-bar" }, save),
  );
  atStart = JSON.stringify(read());
  box.replaceChildren(form);
}

/* ---------- payments ---------- */

function describe(payment) {
  const last = payment.events.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
  const success = payment.events.find((event) => event.type === "CHARGE_SUCCESS");
  const status = payment.refunded > 0 ? "refunded"
    : payment.charged > 0 ? "paid"
    : payment.events.some((event) => event.type === "CHARGE_FAILURE") ? "failed"
    : "waiting";
  return {
    status,
    tone: { paid: "good", failed: "bad", waiting: "wait", refunded: "plain" }[status],
    reason: status === "failed" || last?.type === "REFUND_FAILURE" ? last?.message : "",
    tracking: /\S+$/.exec(success?.message ?? "")?.[0] ?? "",
  };
}
const badge = ({ status, tone }) => h("span", { className: `status ${tone}` }, t.status[status]);
const gatewayName = ({ gateway, testMode }) =>
  gateway ? `${t.gateways[gateway]}${testMode ? ` (${t.test})` : ""}` : "—";
const code = (text) => h("span", { className: "ltr" }, digits(text));
const cardText = ({ card }) => card?.lastDigits && code(`**** ${card.lastDigits}`);

function paymentRow(payment) {
  const info = describe(payment);
  return h(
    "tr",
    {},
    h("td", { className: "amount" }, toman(payment.amount)),
    h("td", {}, badge(info), info.reason && h("p", { className: "reason" }, info.reason)),
    h("td", {}, gatewayName(payment), cardText(payment) && h("div", { className: "muted" }, cardText(payment))),
    h("td", {}, info.tracking ? code(info.tracking) : "—"),
    h(
      "td",
      {},
      payment.order
        ? h("button", { type: "button", className: "link", onclick: () => openOrder(payment.order.id) }, code(`#${payment.order.number}`))
        : h("span", { className: "muted" }, t.noOrder),
    ),
    h("td", { className: "muted" }, dateTime(payment.createdAt)),
  );
}

async function paymentsTab(box) {
  const rows = h("tbody", {});
  const more = h("button", { type: "button", className: "btn more", hidden: true }, t.more);
  let next = null;
  const load = async () => {
    const answer = await call("GET", `/api/payments${next ? `?after=${encodeURIComponent(next)}` : ""}`);
    rows.append(...answer.payments.map(paymentRow));
    next = answer.next;
    more.hidden = !next;
  };
  more.addEventListener("click", async () => {
    more.disabled = true;
    await load().catch((error) => toast("error", errorText(error)));
    more.disabled = false;
  });
  await load();
  box.replaceChildren(
    ...(rows.children.length || next
      ? [
          h("table", { className: "table" }, h("thead", {}, h("tr", {}, t.columns.map((name) => h("th", { scope: "col" }, name)))), rows),
          more,
        ]
      : [h("p", { className: "empty" }, t.empty)]),
  );
}

/* ---------- panel on the order page ---------- */

function panelSection(payment) {
  const info = describe(payment);
  const rows = [
    [t.gateway, gatewayName(payment)],
    [t.tracking, info.tracking && code(info.tracking)],
    [t.card, cardText(payment)],
    [t.time, dateTime(payment.createdAt)],
  ];
  return h(
    "section",
    {},
    h("div", { className: "row" }, h("span", { className: "amount" }, toman(payment.amount)), badge(info)),
    info.reason && h("p", { className: "reason" }, info.reason),
    h("dl", {}, rows.filter(([, value]) => value).map(([name, value]) => [h("dt", {}, name), h("dd", {}, value)])),
  );
}
async function orderPanel(box) {
  const { payments } = await call("GET", `/api/orders/${encodeURIComponent(query.get("orderId") ?? "")}/payments`);
  box.replaceChildren(...(payments.length ? payments.map(panelSection) : [h("p", { className: "muted" }, t.emptyOrder)]));
}

/* ---------- drawing ---------- */

async function fill(box, content) {
  try {
    await content(box);
  } catch (error) {
    box.replaceChildren(
      h("p", { className: "notice bad", role: "alert" }, errorText(error)),
      h("button", { type: "button", className: "btn more", onclick: draw }, t.retry),
    );
  }
}

async function draw() {
  const box = h("div", {}, h("p", { className: "muted" }, t.loading));
  if (isPanel) {
    box.className = "panel";
    page.replaceChildren(box);
    await fill(box, orderPanel);
    return;
  }
  const openTab = (name) => () => {
    tab = name;
    draw();
  };
  const tabs = ["settings", "payments"].map((name) =>
    h("button", { type: "button", role: "tab", "aria-selected": String(tab === name), onclick: openTab(name) }, t[name]),
  );
  page.replaceChildren(
    h("div", { className: "page" }, h("div", { className: "tabs", role: "tablist", "aria-label": t.title }, tabs), box),
  );
  await fill(box, tab === "payments" ? paymentsTab : settingsTab);
}

setTheme(query.get("theme"));
setLanguage("fa");
if (parent === window) page.replaceChildren(h("p", { className: "page muted" }, t.errors.outside));
else {
  if (isPanel) {
    new ResizeObserver(() => token && tell("widgetResize", { height: Math.ceil(page.getBoundingClientRect().height) })).observe(page);
  }
  tell("notifyReady", {});
}
