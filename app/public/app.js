const newBill = n => ({ id: n, name: "Shop " + n, payer: null, svc: 0, tax: 0, disc: 0, fee: 0, flat: 0, paid: 0, items: [] });
const blank = () => ({ people: [], bills: [newBill(1)], cur: "IDR", sel: 1, mode: "min", next: 2 });
let s = blank(), remote = false, readOnly = false, gid = "", timer, summary = "", armed = "";
const $ = id => document.getElementById(id);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e };
// currencies without cents
const whole = () => s.cur === "IDR" || s.cur === "JPY";
const dec = () => whole() ? 0 : 2;
const fmt = u => new Intl.NumberFormat(s.cur === "IDR" ? "id-ID" : "en-US", { style: "currency", currency: s.cur, minimumFractionDigits: dec(), maximumFractionDigits: dec() }).format(u / 10 ** dec());
const parse = t => whole() ? Number(t.replace(/\D/g, "")) : Math.round(Number(t.replace(/,/g, "")) * 100);
const btn = (text, fn, cls, label) => { const b = el("button", text, cls); b.type = "button"; b.onclick = fn; if (label) b.setAttribute("aria-label", label); return b };
const line = (a, b, cls) => { const d = el("div", null, "line " + (cls || "")); d.append(el("span", a), el("span", b)); return d };
const bill = () => s.bills.find(b => b.id === s.sel) || s.bills[0];
const name = id => s.people.find(p => p.id === id)?.name;
// resolves null on cancel, otherwise the typed text (or true)
function ask(text, ok, value, type) {
  const d = $("ask"), i = $("ai"); $("aq").textContent = text; $("ayes").textContent = ok;
  i.hidden = value === undefined; i.type = type || "text"; i.value = value || ""; i.maxLength = 200; i.setAttribute("aria-label", text);
  d.returnValue = ""; d.showModal();
  return new Promise(done => d.addEventListener("close", () => done(d.returnValue !== "yes" ? null : i.hidden ? true : i.value), { once: true }));
}
$("ano").onclick = () => $("ask").close("");
$("gear").onclick = () => { $("dmsg").textContent = ""; $("set").showModal() };
$("close").onclick = () => $("set").close();
$("set").onclick = e => { if (e.target === $("set")) $("set").close() };
const today = () => new Date().toLocaleDateString("sv-SE");
function option(g) { const o = el("option", g.label); o.value = g.id; o.dataset.date = g.label.slice(0, 10); return o }

function calc(b) {
  const raw = {}; s.people.forEach(p => raw[p.id] = 0);
  let sub = 0, open = 0; const joined = new Set();
  b.items.forEach(i => {
    const who = i.who.filter(id => id in raw);
    if (!who.length) { open++; return }
    sub += i.price; who.forEach(id => { joined.add(id); raw[id] += i.price / who.length });
  });
  const amount = (k, base) => !sub ? 0 : (b[k + "M"] === "amt" ? b[k] || 0 : base * (b[k] || 0) / 100);
  const svc = amount("svc", sub), tax = amount("tax", sub + svc), disc = amount("disc", sub);
  const fee = sub ? b.fee || 0 : 0, flat = sub ? b.flat || 0 : 0;
  const exact = sub + svc + tax + fee - disc - flat;
  // if the shop rounded the bill, what was really paid wins
  const total = sub && b.paid ? b.paid : Math.round(exact);
  const round = total - Math.round(exact), each = sub && b.paid ? (b.paid - exact) / joined.size : 0;
  const rows = s.people.map(p => {
    const part = sub ? raw[p.id] / sub : 0, eq = joined.has(p.id) ? 1 / joined.size : 0;
    const r = { id: p.id, items: raw[p.id], svc: svc * part, tax: tax * part, fee: fee * eq, disc: disc * part, flat: flat * eq, round: joined.has(p.id) ? each : 0, in: joined.has(p.id) };
    r.v = r.items + r.svc + r.tax + r.fee - r.disc - r.flat + r.round; r.n = Math.floor(r.v + 1e-6); return r;
  });
  let left = total - rows.reduce((a, r) => a + r.n, 0);
  [...rows].sort((a, c) => (c.v - c.n) - (a.v - a.n)).forEach(r => { if (left > 0 && r.in) { r.n++; left-- } });
  return { rows, total, open, round, sub, svc, tax, disc, fee, flat };
}

// returns [from, to, amount]
function settle() {
  const owe = {}, bal = {}, res = [];
  s.people.forEach(p => bal[p.id] = 0);
  s.bills.forEach(b => {
    if (name(b.payer) == null) return;
    calc(b).rows.forEach(r => {
      if (r.id === b.payer || !r.n) return;
      bal[r.id] -= r.n; bal[b.payer] += r.n;
      const k = r.id + ">" + b.payer; owe[k] = (owe[k] || 0) + r.n;
    });
  });
  if (s.mode === "pair") {
    s.people.forEach(a => s.people.forEach(c => {
      const net = (owe[a.id + ">" + c.id] || 0) - (owe[c.id + ">" + a.id] || 0);
      if (net > 0) res.push([a.id, c.id, net]);
    }));
    return res;
  }
  const list = s.people.map(p => ({ id: p.id, v: bal[p.id] }));
  for (; ;) {
    list.sort((a, c) => a.v - c.v);
    const d = list[0], c = list[list.length - 1];
    if (!d || d.v >= 0 || c.v <= 0) return res;
    const n = Math.min(-d.v, c.v); res.push([d.id, c.id, n]); d.v += n; c.v -= n;
  }
}

let editing = null;
function formMode() { $("ib").textContent = editing ? "Save item" : "Add item"; $("ec").hidden = !editing }
function stopEdit() { editing = null; $("if").reset(); formMode() }
// new shop named with the first free number
function shop() { const b = newBill(s.next++); let k = 1; while (s.bills.some(x => x.name === "Shop " + k)) k++; b.name = "Shop " + k; return b }
function render() {
  const b = bill(); s.sel = b.id;
  if (editing && !b.items.includes(editing)) stopEdit();
  $("people").replaceChildren(...s.people.map(p => btn(p.name + " ×", () => {
    if (s.bills.some(x => x.payer === p.id && x.items.length)) { $("pmsg").textContent = p.name + " paid for a shop. Change that payer first."; return }
    s.people = s.people.filter(x => x !== p);
    s.bills.forEach(x => { if (x.payer === p.id) x.payer = null; x.items.forEach(i => i.who = i.who.filter(id => id !== p.id)) });
    $("pmsg").textContent = ""; render();
  }, "", "Remove " + p.name)));
  $("tabs").replaceChildren(...s.bills.map(x => {
    const g = el("span", null, "tab"), t = btn(x.name || "Shop", () => { s.sel = x.id; render() }); t.dataset.view = 1; t.setAttribute("aria-pressed", x.id === b.id);
    g.append(t);
    // a single empty shop has nothing to delete
    if (s.bills.length > 1 || x.items.length) g.append(btn("×", () => {
      s.bills = s.bills.filter(y => y !== x); if (!s.bills.length) s.bills = [shop()];
      if (s.sel === x.id) s.sel = s.bills[0].id; render();
    }, "", "Delete " + x.name));
    return g
  }),
    btn("+ Merchant", () => { const n = shop(); s.bills.push(n); s.sel = n.id; render() }));
  if (name(b.payer) == null) b.payer = s.people[0]?.id ?? null;
  $("payer").replaceChildren(...s.people.map(p => { const o = el("option", p.name); o.value = p.id; return o }));
  $("payer").value = b.payer; $("bn").value = b.name;["svc", "tax", "disc"].forEach(k => { $(k + "M").value = b[k + "M"] || "pct"; $(k).value = show(b, k) });
  ["fee", "flat", "paid"].forEach(k => $(k).value = show(b, k)); $("cur").value = s.cur;
  $("items").replaceChildren(...b.items.map(i => {
    const d = el("div", null, "item"), top = line(i.name, fmt(i.price));
    top.append(btn("✎", () => { editing = i; $("in").value = i.name; $("ip").value = String(i.price / 10 ** dec()); formMode(); $("in").focus() }, "x", "✎ " + i.name));
    top.append(btn("×", () => { b.items = b.items.filter(x => x !== i); render() }, "x", "Remove " + i.name));
    const c = el("div", null, "chips");
    s.people.forEach(p => { const t = btn(p.name, () => { i.who = i.who.includes(p.id) ? i.who.filter(x => x !== p.id) : [...i.who, p.id]; render() }); t.setAttribute("aria-pressed", i.who.includes(p.id)); c.append(t) });
    d.append(top, c); return d;
  }));
  update();
}

function update() {
  const b = bill(), c = calc(b), out = $("out"), res = settle();
  const money = v => fmt(Math.round(v)), pc = (v, base) => base ? +(v / base * 100).toFixed(2) + "%" : "0%";
  [["svc", c.sub], ["tax", c.sub + c.svc], ["disc", c.sub]].forEach(([k, base]) => $(k + "H").textContent = b[k + "M"] === "amt" ? "= " + pc(c[k], base) : "= " + money(c[k]));
  $("feeH").textContent = pc(c.fee, c.sub) + " of items, split equally";
  $("flatH").textContent = pc(c.flat, c.sub) + " of items, split equally";
  $("paidH").textContent = c.sub && b.paid ? "Rounding " + (c.round > 0 ? "+" : "") + money(c.round) + ", split equally" : "";
  $("bsum").replaceChildren(line("Items", money(c.sub)), line("Shop total", fmt(c.total), "total"));
  c.rows.filter(r => r.in).forEach(r => {
    const d = el("details"), t = el("summary"); t.append(name(r.id) + ": " + fmt(r.n)); d.append(t);
    [["Items", r.items], ["Service", r.svc], ["Tax", r.tax], ["Delivery + admin", r.fee], ["Discount", -r.disc], ["Flat discount", -r.flat], ["Rounding", r.round]].forEach(([l, v]) => d.append(line(l, money(v))));
    $("bsum").append(d);
  });
  if (c.rows.some(r => r.n < 0)) $("bsum").append(el("p", "A discount is bigger than someone’s share. Check the amounts."));
  if (c.open) $("bsum").append(el("p", c.open + " item(s) have no one selected and aren’t counted."));
  $("m1").setAttribute("aria-pressed", s.mode === "min"); $("m2").setAttribute("aria-pressed", s.mode === "pair");
  out.replaceChildren(); const text = [s.title || document.querySelector("h1").textContent];
  s.bills.filter(x => x.items.length && name(x.payer) != null).forEach(x => { const t = x.name + ", paid by " + name(x.payer); out.append(line(t, fmt(calc(x).total))); text.push(t + ": " + fmt(calc(x).total)) });
  res.forEach(([f, t, n]) => { const w = name(f) + " pays " + name(t); out.append(line(w, fmt(n), "total")); text.push(w + ": " + fmt(n)) });
  if (!res.length) out.append(el("p", "Nothing to settle yet."));
  summary = text.join("\n"); lock(); save();
}

// view-only visitors can switch shops and copy, nothing else
function lock() {
  document.querySelectorAll(".col section:not(#acct) :is(input,select,button)").forEach(e => {
    e.disabled = readOnly && !e.dataset.view && !["copy", "m1", "m2"].includes(e.id)
  });
}
function save() {
  if (readOnly) return;
  if (!remote) { try { localStorage.setItem("bill", JSON.stringify(s)) } catch (e) { } return }
  clearTimeout(timer); $("status").textContent = "Saving…";
  const id = gid, data = JSON.stringify(s);
  timer = setTimeout(async () => {
    try { const r = await fetch("api/groups/" + id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: data }); if (!r.ok) throw 0; $("status").textContent = "All changes saved." }
    catch (e) { $("status").textContent = "Save failed. If you were signed out, reload and sign in." }
  }, 500);
}

const newId = () => "g-" + Array.from(crypto.getRandomValues(new Uint8Array(12)), x => x.toString(16).padStart(2, "0")).join("");
function local() {
  try {
    const d = JSON.parse(localStorage.getItem("bill"));
    if (d?.bills) return d;
    if (d?.people) { const o = blank(); o.people = d.people; o.cur = d.cur; o.next = d.next + 1; Object.assign(o.bills[0], { id: d.next, payer: d.payer, svc: d.svc, tax: d.tax, items: d.items }); o.sel = d.next; return o }
  } catch (e) { }
  return blank();
}
async function api(path, method = "GET", body) {
  const r = await fetch("api/" + path, { method, signal: AbortSignal.timeout(8000), headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) });
  const json = (r.headers.get("content-type") || "").includes("json") ? await r.json() : null;
  return { ok: r.ok, status: r.status, json };
}
async function start() {
  let id = location.hash.startsWith("#g-") ? location.hash.slice(1) : "", me = null;
  try { const r = await api("me"); if (r.ok && r.json) me = r.json } catch (e) { }
  // no server (preview or plain file): keep data in this browser
  if (!me) { s = local(); $("status").textContent = "Saved in this browser only (no server, so no login)."; return render() }
  remote = true; try {
    const user = me.user;
    if (!user) { document.body.classList.add("gate"); $("lf").hidden = false; return }
    const list = (await api("groups")).json;
    $("me").hidden = false; $("userbar").hidden = false; $("logout").hidden = false; $("who").textContent = "Signed in as " + user;
    // a link to someone else's bill just opens your own
    if (!list.some(g => g.id === id)) id = list[0]?.id || "";
    if (id) { const r = await api("groups/" + id); if (!r.ok) throw 0; s = r.json.data }
    else { id = newId(); list.unshift({ id, label: today() + " · New bill" }) }
    gid = id;
    $("mine").replaceChildren(...list.map(option));
    $("mine").value = id;
    $("pwbox").hidden = !me.local || me.admin;
    if (me.admin) { $("users").hidden = false; await users() }
    history.replaceState(null, "", "#" + id); render();
  } catch (e) { readOnly = true; document.body.classList.add("gate"); $("amsg").textContent = "The server couldn’t load your data. Check the database, then reload." }
}
let names = [];
async function users() {
  names = (await api("users")).json;
  $("ulist").replaceChildren(...names.map(userRow));
}
function userRow(n) {
  const row = el("div", null, "row user");
  const reset = btn("Reset password", async () => {
    const pw = await ask("New password for " + n + " (10+ characters)", "Save", "", "password"); if (pw === null) return;
    const r = await api("users", "POST", { username: n, password: pw });
    $("dmsg").textContent = r.ok ? "Password reset for " + n + "." : r.json?.error || "Couldn’t reset it."
  });
  const del = btn("Delete", async () => {
    if (!await ask("Delete " + n + " and all their bills?", "Delete")) return; const r = await api("users/" + n, "DELETE");
    $("dmsg").textContent = r.ok ? n + " and their bills were deleted." : r.json?.error || "Couldn’t delete."; users()
  });
  row.append(el("span", n), reset, del); return row;
}
$("uf").onsubmit = async e => {
  e.preventDefault(); const n = $("un").value.trim().toLowerCase();
  if (names.includes(n)) { $("dmsg").textContent = n + " already exists. Use Reset password next to the name."; return }
  const r = await api("users", "POST", { username: n, password: $("up").value });
  $("dmsg").textContent = r.ok ? "Added " + n + "." : r.json?.error || "Couldn’t save."; if (r.ok) { e.target.reset(); users() }
};
$("cf").onsubmit = async e => {
  e.preventDefault(); const r = await api("password", "POST", { current: $("cold").value, password: $("cnew").value });
  if (r.ok) return location.reload(); $("dmsg").textContent = r.json?.error || "Couldn’t change it."
};
$("rn").onclick = async () => {
  if (readOnly) return; const v = await ask("Name this bill", "Save", s.title || ""); if (v === null) return;
  s.title = v.trim().slice(0, 40); const o = $("mine").selectedOptions[0];
  if (o) o.textContent = o.dataset.date + " · " + (s.title || s.bills.map(b => b.name).join(", ").slice(0, 40)); update()
};
$("lf").onsubmit = async e => {
  e.preventDefault();
  try {
    const r = await api("login", "POST", { username: $("lu").value, password: $("lpw").value });
    if (r.ok) return location.reload(); $("amsg").textContent = r.json?.error || "Sign in failed."
  }
  catch (e) { $("amsg").textContent = "Can’t reach the server." }
};
$("logout").onclick = async () => { await api("logout", "POST"); history.replaceState(null, "", location.pathname); location.reload() };
$("mine").onchange = e => { location.hash = e.target.value };
$("dg").onclick = async e => { if (readOnly || !await ask("Delete this bill? This can’t be undone.", "Delete")) return; clearTimeout(timer); await api("groups/" + gid, "DELETE"); history.replaceState(null, "", location.pathname); location.reload() };
$("pf").onsubmit = e => { e.preventDefault(); const n = $("pn").value.trim(); if (!n) return; const id = s.next++; s.people.push({ id, name: n }); e.target.reset(); render() };
$("if").onsubmit = e => {
  e.preventDefault(); const n = $("in").value.trim(), price = parse($("ip").value);
  if (!n || !(price > 0)) { $("ip").setCustomValidity("Enter a price above 0"); $("ip").reportValidity(); return }
  if (editing) { editing.name = n; editing.price = price } else bill().items.push({ name: n, price, who: s.people.map(p => p.id) });
  stopEdit(); render(); $("in").focus()
};
$("ec").onclick = stopEdit;
$("ip").oninput = () => $("ip").setCustomValidity("");
const isMoney = (b, k) => k === "fee" || k === "flat" || k === "paid" || b[k + "M"] === "amt";
const show = (b, k) => !b[k] ? "" : isMoney(b, k) ? String(b[k] / 10 ** dec()) : String(b[k]);
["svc", "tax", "disc", "fee", "flat", "paid"].forEach(k => $(k).oninput = e => {
  const b = bill(), t = e.target.value;
  b[k] = Math.max(0, (isMoney(b, k) ? parse(t) : Number(t.replace(",", "."))) || 0); update()
});
// switching between % and total keeps the same value
["svc", "tax", "disc"].forEach(k => $(k + "M").onchange = e => {
  const b = bill(), c = calc(b), base = k === "tax" ? c.sub + c.svc : c.sub;
  b[k] = e.target.value === "amt" ? Math.round(c[k]) : base ? +(c[k] / base * 100).toFixed(2) : 0; b[k + "M"] = e.target.value; render()
});
$("bn").oninput = e => { bill().name = e.target.value.trim() || "Shop"; const t = document.querySelector('#tabs [aria-pressed="true"]'); t.textContent = bill().name; t.nextElementSibling?.setAttribute("aria-label", "Delete " + bill().name); update() };
$("payer").onchange = e => { bill().payer = Number(e.target.value); update() };
$("cur").onchange = e => { stopEdit(); const old = 10 ** dec(); s.cur = e.target.value; const now = 10 ** dec(); s.bills.forEach(b => { b.items.forEach(i => i.price = Math.round(i.price / old * now));["svc", "tax", "disc", "fee", "flat", "paid"].forEach(k => { if (isMoney(b, k)) b[k] = Math.round((b[k] || 0) / old * now) }) }); render() };
$("m1").onclick = () => { s.mode = "min"; update() };
$("m2").onclick = () => { s.mode = "pair"; update() };
$("reset").onclick = async () => { if (!remote && !await ask("Start a new bill? This clears the current one.", "Start new")) return; clearTimeout(timer); s = blank(); if (remote) { gid = newId(); history.pushState(null, "", "#" + gid); $("mine").prepend(option({ id: gid, label: today() + " · New bill" })); $("mine").value = gid } render(); $("pn").focus() };
$("copy").onclick = async () => { try { await navigator.clipboard.writeText(summary); $("msg").textContent = "Summary copied." } catch (e) { $("msg").textContent = summary } };
addEventListener("hashchange", () => location.reload());
addEventListener("popstate", () => location.reload());
start();

// phone menu
function showMenu(on) { $("menu").classList.toggle("open", on); $("burger").setAttribute("aria-expanded", on) }
$("burger").onclick = () => showMenu(!$("menu").classList.contains("open"));
document.addEventListener("click", e => { const path = e.composedPath(); if (!path.includes($("menu")) && !path.includes($("burger"))) showMenu(false) });
document.addEventListener("keydown", e => { if (e.key === "Escape") showMenu(false) });
