import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import initSqlJs from "sql.js";
import fs from "node:fs";
import path from "node:path";

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("."));

const PORT = process.env.PORT || 5000;
const SECRET = process.env.JWT_SECRET || "change-this-secret-before-deployment";
const SQL = await initSqlJs();
const DB_DIR = path.join(process.cwd(), "data");
const DB_FILE = path.join(DB_DIR, "events.sqlite");
fs.mkdirSync(DB_DIR, { recursive: true });
const db = fs.existsSync(DB_FILE)
  ? new SQL.Database(new Uint8Array(fs.readFileSync(DB_FILE)))
  : new SQL.Database();

function save() {
  fs.writeFileSync(DB_FILE, Buffer.from(db.export()));
}
function query(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}
function one(sql, params = []) { return query(sql, params)[0] || null; }
function execute(sql, params = []) { db.run(sql, params); save(); }

db.run(`
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'user'
);
CREATE TABLE IF NOT EXISTS events(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 code TEXT UNIQUE NOT NULL,
 title TEXT NOT NULL,
 description TEXT DEFAULT '',
 venue TEXT NOT NULL,
 event_date TEXT NOT NULL,
 total_seats INTEGER NOT NULL,
 available_seats INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bookings(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL,
 event_id INTEGER NOT NULL,
 quantity INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'active',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);
if (!one("SELECT id FROM users WHERE email=?", ["admin@eventapp.com"])) {
  execute("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)",
    ["Demo Admin", "admin@eventapp.com", bcrypt.hashSync("Admin123!", 10), "admin"]);
}
if (!one("SELECT id FROM users WHERE email=?", ["user@eventapp.com"])) {
  execute("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)",
    ["Demo User", "user@eventapp.com", bcrypt.hashSync("User123!", 10), "user"]);
}
if (!one("SELECT id FROM events")) {
  const samples = [
    ["EVT1001","Tech Innovation Summit","A day of technology talks and networking.","Chennai Trade Centre","2027-02-15T10:00:00",120,120],
    ["EVT1002","Web Development Workshop","Hands-on full-stack development workshop.","Coimbatore","2027-03-10T09:30:00",60,60],
    ["EVT1003","Startup Connect","Meet founders, builders, and investors.","Madurai Convention Hall","2027-04-05T11:00:00",80,80]
  ];
  for (const e of samples) execute(
    "INSERT INTO events(code,title,description,venue,event_date,total_seats,available_seats) VALUES(?,?,?,?,?,?,?)", e);
}

function auth(req,res,next) {
  const token = (req.headers.authorization || "").replace(/^Bearer /, "");
  if (!token) return res.status(401).json({message:"Login required"});
  try { req.user = jwt.verify(token, SECRET); next(); }
  catch { return res.status(401).json({message:"Invalid or expired login"}); }
}
function admin(req,res,next) {
  if (req.user.role !== "admin") return res.status(403).json({message:"Admin access required"});
  next();
}

app.get("/api/health", (_req,res) => res.json({status:"ok"}));
app.post("/api/auth/register", (req,res) => {
  const {name,email,password} = req.body || {};
  if (!name?.trim() || !email?.trim() || !password || password.length < 6)
    return res.status(400).json({message:"Enter name, email and password (minimum 6 characters)"});
  const normalized = email.trim().toLowerCase();
  if (one("SELECT id FROM users WHERE email=?", [normalized]))
    return res.status(409).json({message:"Email already registered"});
  execute("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)",
    [name.trim(),normalized,bcrypt.hashSync(password,10),"user"]);
  const user = one("SELECT id,name,email,role FROM users WHERE email=?", [normalized]);
  res.status(201).json({token:jwt.sign(user,SECRET,{expiresIn:"1d"}),user});
});
app.post("/api/auth/login", (req,res) => {
  const {email,password} = req.body || {};
  const found = one("SELECT * FROM users WHERE email=?", [(email || "").trim().toLowerCase()]);
  if (!found || !bcrypt.compareSync(password || "",found.password_hash))
    return res.status(401).json({message:"Invalid email or password"});
  const user = {id:found.id,name:found.name,email:found.email,role:found.role};
  res.json({token:jwt.sign(user,SECRET,{expiresIn:"1d"}),user});
});
app.get("/api/events", (req,res) => {
  const q = (req.query.q || "").trim();
  res.json(q
    ? query("SELECT * FROM events WHERE title LIKE ? OR venue LIKE ? OR code LIKE ? ORDER BY event_date",[`%${q}%`,`%${q}%`,`%${q}%`])
    : query("SELECT * FROM events ORDER BY event_date"));
});
app.get("/api/events/:id", (req,res) => {
  const event = one("SELECT * FROM events WHERE id=?", [Number(req.params.id)]);
  if (!event) return res.status(404).json({message:"Event not found"});
  res.json(event);
});
app.post("/api/events", auth, admin, (req,res) => {
  const {code,title,description="",venue,event_date,total_seats} = req.body || {};
  const seats = Number(total_seats);
  if (!code?.trim() || !title?.trim() || !venue?.trim() || !event_date || !Number.isInteger(seats) || seats < 1)
    return res.status(400).json({message:"Enter event code, title, venue, date and positive seat count"});
  if (one("SELECT id FROM events WHERE code=?", [code.trim()]))
    return res.status(409).json({message:"Event code already exists"});
  execute("INSERT INTO events(code,title,description,venue,event_date,total_seats,available_seats) VALUES(?,?,?,?,?,?,?)",
    [code.trim(),title.trim(),description,venue.trim(),event_date,seats,seats]);
  res.status(201).json(one("SELECT * FROM events WHERE code=?", [code.trim()]));
});
app.delete("/api/events/:id", auth, admin, (req,res) => {
  const id = Number(req.params.id);
  if (!one("SELECT id FROM events WHERE id=?", [id])) return res.status(404).json({message:"Event not found"});
  if (one("SELECT id FROM bookings WHERE event_id=? AND status='active'", [id]))
    return res.status(409).json({message:"Event has active bookings"});
  execute("DELETE FROM bookings WHERE event_id=?", [id]);
  execute("DELETE FROM events WHERE id=?", [id]);
  res.json({message:"Event deleted"});
});
app.post("/api/bookings", auth, (req,res) => {
  const eventId = Number(req.body?.event_id), quantity = Number(req.body?.quantity);
  if (!Number.isInteger(eventId) || !Number.isInteger(quantity) || quantity < 1)
    return res.status(400).json({message:"Enter valid event and ticket quantity"});
  const event = one("SELECT * FROM events WHERE id=?", [eventId]);
  if (!event) return res.status(404).json({message:"Event not found"});
  if (Date.parse(event.event_date) < Date.now()) return res.status(400).json({message:"Cannot book a past event"});
  if (quantity > event.available_seats) return res.status(400).json({message:"Not enough seats"});
  execute("UPDATE events SET available_seats=available_seats-? WHERE id=?", [quantity,eventId]);
  execute("INSERT INTO bookings(user_id,event_id,quantity,status) VALUES(?,?,?,'active')", [req.user.id,eventId,quantity]);
  res.status(201).json({message:"Booking successful"});
});
app.get("/api/bookings/my", auth, (req,res) => res.json(query(
  "SELECT b.*,e.title AS event_title,e.event_date,e.venue FROM bookings b JOIN events e ON e.id=b.event_id WHERE b.user_id=? ORDER BY b.id DESC",
  [req.user.id])));
app.patch("/api/bookings/:id/cancel", auth, (req,res) => {
  const b = one("SELECT * FROM bookings WHERE id=?", [Number(req.params.id)]);
  if (!b) return res.status(404).json({message:"Booking not found"});
  if (b.user_id !== req.user.id && req.user.role !== "admin") return res.status(403).json({message:"Not your booking"});
  if (b.status !== "active") return res.status(409).json({message:"Already cancelled"});
  execute("UPDATE bookings SET status='cancelled' WHERE id=?", [b.id]);
  execute("UPDATE events SET available_seats=available_seats+? WHERE id=?", [b.quantity,b.event_id]);
  res.json({message:"Booking cancelled; seats restored"});
});
app.get("/api/bookings", auth, admin, (_req,res) => res.json(query(
  "SELECT b.*,u.name AS user_name,u.email,e.title AS event_title FROM bookings b JOIN users u ON u.id=b.user_id JOIN events e ON e.id=b.event_id ORDER BY b.id DESC")));
app.get("/", (_req,res) => res.sendFile(path.join(process.cwd(),"frontend.html")));

app.listen(PORT, () => console.log(`Server running: http://localhost:${PORT}`));
