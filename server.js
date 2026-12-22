import express from "express";
import cors from "cors";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

const { SUPABASE_URL, SUPABASE_SERVICE_KEY, TOKEN_SECRET = "dev-secret-change-me", PORT = 3000,
  ADMIN_USER = "Admin", ADMIN_PASS = "a1", USER_USER = "User", USER_PASS = "123" } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) { console.error("Set SUPABASE_URL and SUPABASE_SERVICE_KEY"); process.exit(1); }
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });

/* table -> allowed columns (anything else sent by a client is dropped) */
const TABLES = {
  players: ["id", "event", "sr", "name", "photo", "role", "category", "available", "status", "team", "price"],
  teams: ["id", "event", "name", "logo", "captain", "owner", "owner_photo"],
  events: ["id", "name", "logo", "date", "time", "status", "step", "steps", "purse", "retained", "captains", "archive", "cap", "base"],
};
const IMG = { players: ["photo"], teams: ["logo", "owner_photo"], events: ["logo"] };
const isUrl = v => typeof v === "string" && v.startsWith("/api/img/");
const pick = (t, b) => Object.fromEntries(TABLES[t].filter(k => b[k] !== undefined && !(IMG[t].includes(k) && isUrl(b[k]))).map(k => [k, b[k]]));

/* ---------- in-memory mirror: every read is served from memory, Supabase is the durable store ---------- */
const mem = { players: new Map(), teams: new Map(), events: new Map() };
let live = {}, stateJson = null, rev = Date.now();
async function loadAll() {
  for (const t of Object.keys(TABLES)) {
    const r = await db.from(t).select("*").order("updated_at");
    if (r.error) throw r.error;
    mem[t] = new Map(r.data.map(x => [x.id, x]));
  }
  const l = await db.from("live_state").select("data").eq("id", 1).single();
  if (l.error) throw l.error;
  live = l.data.data || {};
}
const ver = r => new Date(r.updated_at || 0).getTime();
const view = (t, r) => { const { updated_at, ...x } = r; for (const f of IMG[t]) if (x[f]) x[f] = `/api/img/${t}/${r.id}/${f}?v=${ver(r)}`; return x; };
const stateStr = () => stateJson ??= JSON.stringify({
  players: [...mem.players.values()].map(r => view("players", r)),
  teams: [...mem.teams.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base", numeric: true })).map(r => view("teams", r)),
  events: [...mem.events.values()].map(r => view("events", r)),
  live,
});

/* ---------- realtime push to browsers (Server-Sent Events) ---------- */
const clients = new Set();
const emit = (ev, data) => { const m = `event: ${ev}\ndata: ${data}\n\n`; clients.forEach(c => c.write(m)); };
setInterval(() => clients.forEach(c => c.write(": ping\n\n")), 20000);
let dataTimer = null;
const dataChanged = () => { stateJson = null; rev = Date.now(); clearTimeout(dataTimer); dataTimer = setTimeout(() => emit("data", JSON.stringify({ rev })), 80); };
let liveTimer = null;
const saveLive = () => { clearTimeout(liveTimer); liveTimer = setTimeout(async () => {
  const r = await db.from("live_state").upsert({ id: 1, data: live, updated_at: new Date() });
  if (r.error) console.error("Saving live state failed:", r.error.message);
}, 300); };

/* ---------- auth ---------- */
const sign = d => crypto.createHmac("sha256", TOKEN_SECRET).update(d).digest("base64url");
const mkToken = role => { const p = Buffer.from(JSON.stringify({ role, exp: Date.now() + 12 * 36e5 })).toString("base64url"); return p + "." + sign(p); };
const readToken = h => {
  const t = (h || "").replace(/^Bearer /, ""), [p, s] = t.split(".");
  if (!p || !s || sign(p) !== s) return null;
  try { const d = JSON.parse(Buffer.from(p, "base64url")); return d.exp > Date.now() ? d : null; } catch { return null; }
};
const admin = (req, res, next) => readToken(req.headers.authorization)?.role === "admin" ? next() : res.status(401).json({ error: "Admin login required" });
const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error("API error:", e.message || e, e.hint || ""); res.status(500).json({ error: e.message || "Server error" }); });

const app = express();
app.use(cors());
app.use(express.json({ limit: "15mb" }));
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), "public"), { setHeaders: res => res.setHeader("Cache-Control", "no-cache") }));

app.get("/api/health", (_, res) => res.json({ ok: true }));
app.get("/api/rev", (_, res) => res.json({ rev }));
app.get("/api/stream", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders(); res.write("retry: 2000\n\n");
  clients.add(res); req.on("close", () => clients.delete(res));
});

app.post("/api/login", (req, res) => {
  const { username, password } = req.body || {};
  const role = username === ADMIN_USER && password === ADMIN_PASS ? "admin" : username === USER_USER && password === USER_PASS ? "user" : null;
  role ? res.json({ role, token: mkToken(role) }) : res.status(401).json({ error: "Invalid credentials" });
});

app.get("/api/state", (_, res) => res.type("json").send(stateStr()));

/* photos and logos are served as cached image files instead of base64 inside the JSON */
app.get("/api/img/:table/:id/:field", (req, res) => {
  const { table, id, field } = req.params, row = IMG[table]?.includes(field) && mem[table].get(id), v = row && row[field];
  const m = typeof v === "string" && /^data:([^;]+);base64,(.*)$/s.exec(v);
  if (!m) return res.status(404).end();
  res.set({ "Content-Type": m[1], "Cache-Control": "public, max-age=31536000, immutable" }).send(Buffer.from(m[2], "base64"));
});

/* live auction state: memory first, broadcast instantly, saved to Supabase a moment later */
app.get("/api/live", (_, res) => res.json(live));
app.put("/api/live", admin, (req, res) => {
  live = req.body || {}; stateJson = null; rev = Date.now();
  emit("live", JSON.stringify(live)); saveLive(); res.json({ ok: true });
});

/* one request carries every change from an admin action (fast even for 100s of players) */
app.post("/api/batch", admin, wrap(async (req, res) => {
  const { up = {}, del = {}, live: lv } = req.body || {}, now = new Date().toISOString(), jobs = [];
  if (lv) { live = lv; stateJson = null; rev = Date.now(); emit("live", JSON.stringify(live)); saveLive(); }
  let changed = false;
  for (const t of Object.keys(TABLES)) {
    const rows = (up[t] || []).filter(b => b && b.id).map(b => ({ ...pick(t, b), id: b.id, updated_at: now }));
    const ids = (del[t] || []).filter(Boolean);
    rows.forEach(r => mem[t].set(r.id, { ...(mem[t].get(r.id) || {}), ...r }));
    ids.forEach(id => mem[t].delete(id));
    /* rows with the same set of columns are sent together, so unchanged photos are never overwritten */
    const groups = new Map();
    rows.forEach(r => { const k = Object.keys(r).sort().join(","); (groups.get(k) || groups.set(k, []).get(k)).push(r); });
    groups.forEach(g => jobs.push(db.from(t).upsert(g)));
    if (ids.length) jobs.push(db.from(t).delete().in("id", ids));
    if (rows.length || ids.length) changed = true;
  }
  if (changed) dataChanged();
  const bad = (await Promise.all(jobs)).find(r => r.error);
  if (bad) throw bad.error;
  res.json({ ok: true });
}));

/* CRUD for players, teams, events */
const known = (req, res, next) => TABLES[req.params.table] ? next() : res.status(404).json({ error: "Unknown resource" });
async function writeRow(t, id, body) {
  const row = { ...pick(t, body), id, updated_at: new Date().toISOString() };
  mem[t].set(id, { ...(mem[t].get(id) || {}), ...row }); dataChanged();
  const r = await db.from(t).upsert(row);
  if (r.error) throw r.error;
  return view(t, mem[t].get(id));
}
app.get("/api/:table", known, (req, res) => res.json([...mem[req.params.table].values()]));
app.get("/api/:table/:id", known, (req, res) => { const r = mem[req.params.table].get(req.params.id); r ? res.json(r) : res.status(404).json({ error: "Not found" }); });
app.post("/api/:table", known, admin, wrap(async (req, res) => { const id = req.body?.id; if (!id) return res.status(400).json({ error: "id required" }); res.status(201).json(await writeRow(req.params.table, id, req.body)); }));
app.put("/api/:table/:id", known, admin, wrap(async (req, res) => res.json(await writeRow(req.params.table, req.params.id, req.body || {}))));
app.delete("/api/:table/:id", known, admin, wrap(async (req, res) => {
  const t = req.params.table; mem[t].delete(req.params.id); dataChanged();
  const r = await db.from(t).delete().eq("id", req.params.id); if (r.error) throw r.error; res.status(204).end();
}));

try { await loadAll(); } catch (e) { console.error("Could not load data from Supabase:", e.message || e); process.exit(1); }
app.listen(PORT, () => console.log("Live Auction App running on port " + PORT));