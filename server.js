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
  players: ["id", "sr", "name", "photo", "role", "category", "available", "status", "team", "price"],
  teams: ["id", "name", "logo", "captain", "owner", "owner_photo"],
  events: ["id", "name", "logo", "date", "time", "status", "step", "steps", "cap", "base"],
};
const pick = (t, b) => Object.fromEntries(TABLES[t].filter(k => b[k] !== undefined).map(k => [k, b[k]]));

/* signed tokens for the admin/user login */
const sign = d => crypto.createHmac("sha256", TOKEN_SECRET).update(d).digest("base64url");
const mkToken = role => { const p = Buffer.from(JSON.stringify({ role, exp: Date.now() + 12 * 36e5 })).toString("base64url"); return p + "." + sign(p); };
const readToken = h => {
  const t = (h || "").replace(/^Bearer /, ""), [p, s] = t.split(".");
  if (!p || !s || sign(p) !== s) return null;
  try { const d = JSON.parse(Buffer.from(p, "base64url")); return d.exp > Date.now() ? d : null; } catch { return null; }
};
const admin = (req, res, next) => readToken(req.headers.authorization)?.role === "admin" ? next() : res.status(401).json({ error: "Admin login required" });
const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error("API error:", e.message || e, e.hint || ""); res.status(500).json({ error: e.message || "Server error" }); });
const ok = (r, v) => { if (r.error) throw r.error; return v ?? r.data; };

let rev = Date.now();           /* bumped on every write so clients know when to refresh */
const bump = () => { rev = Date.now(); };

const app = express();
app.use(cors());
app.use(express.json({ limit: "15mb" }));
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), "public")));

app.get("/api/health", (_, res) => res.json({ ok: true }));
app.get("/api/rev", (_, res) => res.json({ rev }));

app.post("/api/login", (req, res) => {
  const { username, password } = req.body || {};
  const role = username === ADMIN_USER && password === ADMIN_PASS ? "admin" : username === USER_USER && password === USER_PASS ? "user" : null;
  role ? res.json({ role, token: mkToken(role) }) : res.status(401).json({ error: "Invalid credentials" });
});

app.get("/api/state", wrap(async (_, res) => {
  const [p, t, e, l] = await Promise.all([db.from("players").select("*").order("updated_at"), db.from("teams").select("*").order("updated_at"), db.from("events").select("*").order("updated_at"), db.from("live_state").select("data").eq("id", 1).single()]);
  for (const r of [p, t, e, l]) if (r.error) throw r.error;   /* surface the real Supabase error first */
  const rows = r => r.data.map(({ updated_at, ...x }) => x);
  res.json({ players: rows(p), teams: rows(t), events: rows(e), live: l.data?.data || {} });
}));

/* live auction state (single row) */
app.get("/api/live", wrap(async (_, res) => { const r = await db.from("live_state").select("data").eq("id", 1).single(); res.json(ok(r, r.data.data)); }));
app.put("/api/live", admin, wrap(async (req, res) => { ok(await db.from("live_state").upsert({ id: 1, data: req.body, updated_at: new Date() })); bump(); res.json({ ok: true }); }));

/* CRUD for players, teams, events */
const known = (req, res, next) => TABLES[req.params.table] ? next() : res.status(404).json({ error: "Unknown resource" });
app.get("/api/:table", known, wrap(async (req, res) => res.json(ok(await db.from(req.params.table).select("*").order("updated_at")))));
app.get("/api/:table/:id", known, wrap(async (req, res) => { const r = await db.from(req.params.table).select("*").eq("id", req.params.id).maybeSingle(); r.data ? res.json(r.data) : res.status(404).json({ error: "Not found" }); }));
app.post("/api/:table", known, admin, wrap(async (req, res) => { const t = req.params.table, row = pick(t, req.body || {}); if (!row.id) return res.status(400).json({ error: "id required" }); res.status(201).json(ok(await db.from(t).upsert({ ...row, updated_at: new Date() }).select().single())); bump(); }));
app.put("/api/:table/:id", known, admin, wrap(async (req, res) => { const t = req.params.table; res.json(ok(await db.from(t).upsert({ ...pick(t, req.body || {}), id: req.params.id, updated_at: new Date() }).select().single())); bump(); }));
app.delete("/api/:table/:id", known, admin, wrap(async (req, res) => { ok(await db.from(req.params.table).delete().eq("id", req.params.id)); bump(); res.status(204).end(); }));

app.listen(PORT, () => console.log("Live Auction App running on port " + PORT));