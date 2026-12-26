const express = require("express");
const { DatabaseSync } = require("node:sqlite");
const crypto = require("crypto");
const { Client } = require("ldapts");

const env = process.env;
const ADMIN = (env.ADMIN_USER || "admin").toLowerCase();
// one line per event; values are quoted so typed text can't fake log lines
const DEBUG = env.LOG_LEVEL === "debug";
function log(level, event, info = {}) {
  const extra = Object.entries(info).map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join("");
  console.log(`${new Date().toLocaleString("sv-SE")} ${level.padEnd(5)} ${event}${extra}`);
}
if (env.LDAP_URL) {
  for (const k of ["LDAP_BASE_DN", "LDAP_BIND_DN", "LDAP_BIND_PASSWORD"]) if (!env[k]) throw new Error("Set " + k);
  if (!env.LDAP_GROUP) console.warn("LDAP_GROUP is empty: every LLDAP user can sign in");
} else if (env.ADMIN_PASSWORD_HASH) {
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(env.ADMIN_PASSWORD_HASH)) throw new Error("ADMIN_PASSWORD_HASH is not valid, make it with hash.js");
} else if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD === "change-me" || env.ADMIN_PASSWORD.length < 10) {
  throw new Error("Set ADMIN_PASSWORD (10+ characters)");
}

// one SQLite file; tables are created on first start
const sqlite = new DatabaseSync(env.DB_PATH || "/data/splitbill.db");
sqlite.exec(require("fs").readFileSync(__dirname + "/schema.sql", "utf8"));
const db = {
  async execute(sql, args = []) {
    const q = sqlite.prepare(sql);
    if (/^SELECT/i.test(sql)) return [q.all(...args)];
    q.run(...args);
    return [[]];
  },
};
const trimmed = (env.BASE_PATH || "").replace(/^\/+|\/+$/g, "");
const BASE = trimmed ? "/" + trimmed : "";
const app = express();
app.set("trust proxy", "loopback, uniquelocal");
app.disable("x-powered-by");
app.use((req, res, next) => {
  const started = Date.now(), url = req.originalUrl;
  res.on("finish", () => {
    if (DEBUG || res.statusCode >= 400)
      log(res.statusCode >= 500 ? "ERROR" : DEBUG ? "DEBUG" : "WARN", "request",
        { method: req.method, url, status: res.statusCode, ms: Date.now() - started, ip: req.ip });
  });
  res.set({
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    "X-Content-Type-Options": "nosniff", "Cross-Origin-Opener-Policy": "same-origin", "Referrer-Policy": "no-referrer",
  });
  if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
  // block changes sent from other sites, including other subdomains
  const from = req.get("sec-fetch-site");
  if (req.method !== "GET" && from && from !== "same-origin") return res.status(403).json({ error: "blocked" });
  next();
});
app.use(express.json({ limit: "200kb" }));
// files in data/custom replace the built-in ones, so the UI can change without a rebuild
app.use(express.static(env.CUSTOM_DIR || "/data/custom"));
app.use(express.static(__dirname + "/public"));

// ---- login ----
const WEEK = 7 * 24 * 3600 * 1000;
const NAME = /^[a-z0-9._-]{1,64}$/; // also blocks LDAP filter injection
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const adminHash = env.ADMIN_PASSWORD_HASH || (env.ADMIN_PASSWORD && (() => {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + crypto.scryptSync(env.ADMIN_PASSWORD, salt, 64).toString("hex");
})());
delete env.ADMIN_PASSWORD;
const scrypt = (pw, salt) => new Promise((ok, no) =>
  crypto.scrypt(pw, salt, 64, (e, k) => (e ? no(e) : ok(k.toString("hex")))));
const makeHash = async (pw) => { const salt = crypto.randomBytes(16).toString("hex"); return salt + ":" + (await scrypt(pw, salt)); };
const goodPassword = (p) => typeof p === "string" && p.length >= 10 && p.length <= 200;
const one = async (sql, args) => (await db.execute(sql, args))[0][0];

async function ldap(dn, password, fn) {
  const client = new Client({ url: env.LDAP_URL, connectTimeout: 5000, timeout: 5000 });
  try { await client.bind(dn, password); return fn ? await fn(client) : true; }
  finally { await client.unbind().catch(() => {}); }
}
// the service account looks the user up, limited to LDAP_GROUP
const findLdap = (name) => ldap(env.LDAP_BIND_DN, env.LDAP_BIND_PASSWORD, async (c) => {
  const group = env.LDAP_GROUP ? `(memberOf=cn=${env.LDAP_GROUP},ou=groups,${env.LDAP_BASE_DN})` : "";
  const r = await c.search("ou=people," + env.LDAP_BASE_DN, { scope: "one", filter: `(&(uid=${name})${group})`, attributes: ["uid"] });
  return r.searchEntries[0]?.dn;
});

async function checkPassword(name, password) {
  if (env.LDAP_URL) {
    try {
      const dn = await findLdap(name);
      if (!dn) { log("WARN", "ldap user not found or not in group", { user: name, group: env.LDAP_GROUP }); return null; }
      await ldap(dn, password);
      return "ldap:" + name;
    } catch (e) {
      log(e.code === 49 ? "WARN" : "ERROR", "ldap bind failed", { user: name, code: e.code, reason: e.message });
      return null;
    }
  }
  if (name === ADMIN) {
    const [salt, key] = adminHash.split(":");
    const ok = same(await scrypt(password, salt), key);
    return ok ? "local:" + name : null;
  }
  const row = await one("SELECT pass FROM users WHERE name = ?", [name]);
  const [salt, key] = (row?.pass || "00:00").split(":");
  const tried = await scrypt(password, salt); // same work for unknown names
  return row && same(tried, key) ? "local:" + name : null;
}

const token = (req) => /(?:^|;\s*)sb=([a-f0-9]{64})/.exec(req.headers.cookie || "")?.[1];
const cookie = (res, value, maxAge) => res.cookie("sb", value, {
  httpOnly: true, sameSite: "strict", secure: env.COOKIE_SECURE !== "false", maxAge,
  path: BASE + "/",
});
const checked = new Map(); // LDAP membership, re-checked every minute
async function currentUser(req) {
  const t = token(req);
  if (!t) return null;
  const row = await one("SELECT user FROM sessions WHERE token = ? AND expires > ?", [sha(t), Date.now()]);
  if (!row || !row.user.startsWith(env.LDAP_URL ? "ldap:" : "local:")) return null;
  if (env.LDAP_URL) {
    let c = checked.get(row.user);
    if (!c || c.until < Date.now()) {
      const ok = !!(await findLdap(row.user.slice(5)).catch((e) => log("ERROR", "ldap recheck failed", { reason: e.message })));
      c = { ok, until: Date.now() + 60000 };
      checked.set(row.user, c);
    }
    if (!c.ok) return null;
  }
  return row.user;
}

const tries = new Map(); // slows down password guessing
function limited(key, max) {
  let f = tries.get(key);
  if (!f || f.until < Date.now()) tries.set(key, (f = { n: 0, until: Date.now() + 15 * 60 * 1000 }));
  return ++f.n > max;
}
setInterval(() => { for (const [k, f] of tries) if (f.until < Date.now()) tries.delete(k); }, 60000).unref();
const knownAddress = new Set(); // addresses that signed in successfully before
app.post("/api/login", async (req, res) => {
  const name = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (limited(req.ip, 30) || limited(req.ip + "|" + name, 10) || (!knownAddress.has(req.ip + "|" + name) && limited("name|" + name.slice(0, 64), 30)))
    return log("WARN", "login blocked, too many tries", { user: name.slice(0, 64), ip: req.ip }), res.status(429).json({ error: "Too many tries. Wait 15 minutes." });
  // an empty password must never reach LDAP
  const user = NAME.test(name) && password && password.length <= 200 ? await checkPassword(name, password) : null;
  if (!user) log("WARN", "login failed", { user: name.slice(0, 64), ip: req.ip });
  if (!user) return res.status(401).json({ error: "Wrong username or password" });
  tries.delete(req.ip + "|" + name);
  tries.delete("name|" + name);
  knownAddress.add(req.ip + "|" + name);
  const t = crypto.randomBytes(32).toString("hex");
  await db.execute("DELETE FROM sessions WHERE expires < ?", [Date.now()]);
  await db.execute("INSERT INTO sessions (token, user, expires) VALUES (?, ?, ?)", [sha(t), user, Date.now() + WEEK]);
  cookie(res, t, WEEK);
  log("INFO", "login ok", { user, ip: req.ip });
  res.json({ ok: true });
});
app.post("/api/logout", async (req, res) => {
  log("INFO", "logout", { user: await currentUser(req) });
  if (token(req)) await db.execute("DELETE FROM sessions WHERE token = ?", [sha(token(req))]);
  cookie(res, "", 0);
  res.json({ ok: true });
});
app.get("/api/me", async (req, res) => {
  const u = await currentUser(req);
  const name = u && u.slice(u.indexOf(":") + 1);
  res.json({ user: name, local: !env.LDAP_URL, admin: u === "local:" + ADMIN && !env.LDAP_URL });
});

const mustLogin = async (req, res, next) => {
  req.user = await currentUser(req);
  req.user ? next() : res.status(401).json({ error: "Sign in first" });
};
const mustAdmin = (req, res, next) =>
  !env.LDAP_URL && req.user === "local:" + ADMIN ? next() : res.status(403).json({ error: "Admin only" });
const signOut = (name) => db.execute("DELETE FROM sessions WHERE user = ?", ["local:" + name]);

// ---- local users (admin) ----
app.get("/api/users", mustLogin, mustAdmin, async (req, res) => {
  const [rows] = await db.execute("SELECT name FROM users ORDER BY name");
  res.json(rows.map((r) => r.name));
});
app.post("/api/users", mustLogin, mustAdmin, async (req, res) => {
  const name = String(req.body?.username || "").trim().toLowerCase(), pw = req.body?.password;
  if (!NAME.test(name) || name === ADMIN || !goodPassword(pw))
    return res.status(400).json({ error: "Use a new name (a-z, 0-9) and a password of 10+ characters" });
  const h = await makeHash(pw);
  await db.execute("INSERT INTO users (name, pass) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET pass = excluded.pass", [name, h]);
  await signOut(name);
  log("INFO", "user added or password reset", { user: name, by: req.user });
  res.json({ ok: true });
});
app.delete("/api/users/:name", mustLogin, mustAdmin, async (req, res) => {
  const name = req.params.name;
  if (!NAME.test(name) || name === ADMIN) return res.status(400).json({ error: "bad name" });
  await signOut(name);
  // remove bills too, so a later user with this name can't see them
  await db.execute("DELETE FROM bill_groups WHERE owner = ?", ["local:" + name]);
  await db.execute("DELETE FROM users WHERE name = ?", [name]);
  log("INFO", "user deleted", { user: name, by: req.user });
  res.json({ ok: true });
});
app.post("/api/password", mustLogin, async (req, res) => {
  const name = req.user.slice(6), { current, password } = req.body || {};
  if (env.LDAP_URL || name === ADMIN) return res.status(400).json({ error: "Change this password outside the app" });
  if (limited("pw|" + name, 10)) return res.status(429).json({ error: "Too many tries. Wait 15 minutes." });
  if (!goodPassword(password) || !(await checkPassword(name, String(current || ""))))
    return res.status(400).json({ error: "Check your current password. New one needs 10+ characters." });
  await db.execute("UPDATE users SET pass = ? WHERE name = ?", [await makeHash(password), name]);
  log("INFO", "password changed", { user: name });
  await signOut(name);
  res.json({ ok: true });
});

// ---- bills ----
const ID = /^g-[0-9a-f]{24}$/;
const parse = (d) => (typeof d === "string" ? JSON.parse(d) : d); // stored as text
const owner = async (id) => (await db.execute("SELECT owner, data FROM bill_groups WHERE id = ?", [id]))[0][0];
app.get("/api/groups", mustLogin, async (req, res) => {
  const [rows] = await db.execute(
    "SELECT id, data, updated_at FROM bill_groups WHERE owner = ? ORDER BY updated_at DESC LIMIT 100", [req.user]);
  res.json(rows.map((r) => {
    const d = parse(r.data);
    return {
      id: r.id,
      name: d.title || d.bills.map((b) => b.name).join(", ").slice(0, 40),
      date: new Date(r.updated_at * 1000).toLocaleDateString("sv-SE"),
    };
  }));
});

// only the owner can see or change a bill, the admin included
app.get("/api/groups/:id", mustLogin, async (req, res) => {
  const row = ID.test(req.params.id) && (await owner(req.params.id));
  if (!row || row.owner !== req.user) return res.status(404).json({ error: "not found" });
  res.json({ data: parse(row.data) });
});

const str = (v, n) => typeof v === "string" && v.length <= n;
const num = (v) => v === undefined || (Number.isFinite(v) && v >= 0 && v <= 1e15);
const list = (v, n, ok) => Array.isArray(v) && v.length <= n && v.every(ok);
const validBill = (d) =>
  ["IDR", "USD", "JPY", "SGD", "MYR", "EUR"].includes(d?.cur) && (d.title === undefined || str(d.title, 40)) &&
  list(d.people, 100, (p) => Number.isInteger(p?.id) && str(p.name, 30)) &&
  list(d.bills, 100, (b) => Number.isInteger(b?.id) && str(b.name, 40) && (b.payer == null || Number.isInteger(b.payer)) &&
    ["svc", "tax", "disc", "fee", "flat", "paid"].every((k) => num(b[k])) &&
    list(b.items, 300, (i) => str(i?.name, 60) && num(i.price) && list(i.who, 100, Number.isInteger))) &&
  d.bills.length > 0;
app.put("/api/groups/:id", mustLogin, async (req, res) => {
  const d = req.body, id = req.params.id;
  if (!ID.test(id) || !validBill(d))
    return res.status(400).json({ error: "bad data" });
  const row = await owner(id);
  if (row && row.owner !== req.user) return res.status(403).json({ error: "not yours" });
  const json = JSON.stringify(d);
  // stops one account from filling the disk
  if (!row && (await one("SELECT COUNT(*) AS n FROM bill_groups WHERE owner = ?", [req.user]))?.n >= 500)
    return res.status(400).json({ error: "Too many bills, delete some first" });
  await db.execute(
    "INSERT INTO bill_groups (id, owner, data, updated_at) VALUES (?, ?, ?, unixepoch()) " +
    "ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = unixepoch() WHERE bill_groups.owner = excluded.owner",
    [id, req.user, json]);
  if (!row) log("INFO", "bill created", { id, user: req.user });
  res.json({ ok: true });
});

app.delete("/api/groups/:id", mustLogin, async (req, res) => {
  await db.execute("DELETE FROM bill_groups WHERE id = ? AND owner = ?", [req.params.id, req.user]);
  log("INFO", "bill deleted", { id: req.params.id, user: req.user });
  res.json({ ok: true });
});

// an admin password change in .env ends old admin sessions on restart
app.use((err, req, res, next) => {
  log("ERROR", "server error", { method: req.method, url: req.originalUrl, reason: err.message });
  console.log(err.stack);
  res.status(err.status || 500).json({ error: "Request failed" });
});

// an ADMIN_USER equal to an existing local user would hand over that user's bills
if (!env.LDAP_URL && sqlite.prepare("SELECT name FROM users WHERE name = ?").get(ADMIN))
  throw new Error("ADMIN_USER is already a local user, pick another name");

// stop quickly when Docker asks
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { log("INFO", "stopping", { signal: sig }); process.exit(0); });

// an admin password change in the settings ends old admin sessions on restart
db.execute("DELETE FROM sessions WHERE user = ?", ["local:" + ADMIN])
  .then(() => (BASE ? express().use(BASE, app) : app).listen(env.PORT || 3000, env.HOST || "0.0.0.0", () =>
    log("INFO", "started", { port: Number(env.PORT || 3000), path: BASE || "/", login: env.LDAP_URL ? "lldap " + env.LDAP_URL : "local, admin " + ADMIN, secureCookie: env.COOKIE_SECURE !== "false", db: env.DB_PATH || "/data/splitbill.db" })));
