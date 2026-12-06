require("dotenv").config();
const express = require("express");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const Razorpay = require("razorpay");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const PROD = process.env.NODE_ENV === "production";
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret";
if (PROD && (JWT_SECRET.length < 32 || (process.env.ADMIN_PASSWORD || "").length < 10)) {
  console.error("Refusing to start: in production set JWT_SECRET (32+ characters) and ADMIN_PASSWORD (10+ characters) in .env");
  process.exit(1);
}
const { RAZORPAY_KEY_ID: KEY_ID, RAZORPAY_KEY_SECRET: KEY_SECRET } = process.env;
const razorpay = KEY_ID && KEY_SECRET ? new Razorpay({ key_id: KEY_ID, key_secret: KEY_SECRET }) : null;
const TAX = 0.12, COMMISSION = 0.10, FREE_CANCEL_DAYS = 2;
const INCLUDED_GUESTS = 2, MAX_PER_ROOM = 3; // 2 guests per room are included, a 3rd pays the extra guest charge, 4 guests need 2 rooms
let DATA_DIR = process.env.DATA_DIR || __dirname; // on Render set DATA_DIR to the disk path (e.g. /var/data) so data survives restarts
try { fs.mkdirSync(path.join(DATA_DIR, "uploads"), { recursive: true }); }
catch { // the folder cannot be used (for example no Render Disk is attached yet): keep running, but warn loudly
  console.error(`WARNING: cannot write to DATA_DIR "${DATA_DIR}". Using the app folder instead, so bookings and photos will be LOST when the server restarts. Attach a Render Disk at that path, or remove DATA_DIR.`);
  DATA_DIR = __dirname;
}
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------- Security ----------
const app = express();
app.set("trust proxy", 1);
const ORIGINS = (process.env.ALLOWED_ORIGIN || "").split(",").map(x => x.trim()).filter(Boolean);
app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'", "https://checkout.razorpay.com"], scriptSrcAttr: ["'unsafe-inline'"],
  styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"], fontSrc: ["https://fonts.gstatic.com"],
  imgSrc: ["'self'", "data:", "blob:"], frameSrc: ["https://api.razorpay.com", "https://checkout.razorpay.com"],
  connectSrc: ["'self'", "https://api.razorpay.com", "https://lumberjack.razorpay.com"], frameAncestors: ["'self'", ...ORIGINS],
}}, frameguard: false, crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use((req, res, next) => {
  const o = req.headers.origin;
  if (o && ORIGINS.includes(o)) { res.set("Access-Control-Allow-Origin", o); res.set("Vary", "Origin"); }
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "10kb" }));
const PUBLIC = path.join(__dirname, "public"); // always relative to server.js, so it works from any start folder
if (!fs.existsSync(path.join(PUBLIC, "index.html"))) console.error("WARNING: public/index.html was not found next to server.js. Upload the whole 'public' folder (index.html, app.js, dashboard.html, dashboard.js).");
app.use(express.static(PUBLIC));
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "7d" }));
const limit = (max, minutes, message) => rateLimit({ windowMs: minutes * 60000, max, standardHeaders: true, legacyHeaders: false, message: { error: message } });
app.use("/api/", limit(400, 15, "Too many requests. Please wait a few minutes."));
app.use(["/api/login", "/api/register", "/api/phone"], limit(60, 15, "Too many attempts from this network. Try again in a few minutes."));
app.use("/api/otp", limit(40, 15, "Too many OTP requests from this network. Try again in a few minutes."));
app.use("/api/bookings", limit(40, 60, "Too many booking attempts. Try again later."));
const uploadLimit = limit(60, 60, "Too many uploads. Try again later.");

// ---------- Database ----------
const db = new Database(path.join(DATA_DIR, "yatra-v3.db"));
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT, email TEXT UNIQUE, password TEXT, role TEXT DEFAULT 'traveller');
CREATE TABLE IF NOT EXISTS hotels(id INTEGER PRIMARY KEY, name TEXT, city TEXT, description TEXT DEFAULT '', rating REAL DEFAULT 4, tags TEXT DEFAULT '', photo TEXT, owner_id INTEGER, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS room_types(id INTEGER PRIMARY KEY, hotel_id INTEGER, name TEXT, price INTEGER, rooms INTEGER, photo TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS coupons(id INTEGER PRIMARY KEY, code TEXT UNIQUE, percent INTEGER, max_discount INTEGER DEFAULT 0, min_amount INTEGER DEFAULT 0,
  expires TEXT, max_uses INTEGER DEFAULT 0, used INTEGER DEFAULT 0, hotel_id INTEGER, owner_id INTEGER, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY, user_id INTEGER, hotel_id INTEGER, room_type_id INTEGER, check_in TEXT, check_out TEXT, guests INTEGER,
  subtotal INTEGER, discount INTEGER DEFAULT 0, coupon TEXT, total INTEGER, status TEXT DEFAULT 'pending', order_id TEXT, payment_id TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, booking_id INTEGER UNIQUE, hotel_id INTEGER, stars INTEGER);
`);
const addCol = (t, c, d) => { try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`); } catch {} };
addCol("users", "phone", "TEXT"); addCol("hotels", "address", "TEXT DEFAULT ''"); addCol("hotels", "phone", "TEXT DEFAULT ''");
addCol("hotels", "checkin_time", "TEXT DEFAULT '12:00'"); addCol("hotels", "checkout_time", "TEXT DEFAULT '11:00'"); addCol("hotels", "policy", "TEXT DEFAULT ''");
addCol("hotels", "extra_fee", "INTEGER DEFAULT 500"); addCol("bookings", "rooms", "INTEGER DEFAULT 1"); addCol("bookings", "extra_charge", "INTEGER DEFAULT 0");
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS users_phone ON users(phone);
CREATE TABLE IF NOT EXISTS otps(phone TEXT PRIMARY KEY, hash TEXT, expires INTEGER, attempts INTEGER DEFAULT 0, sent_at INTEGER);`);
const createUser = (name, email, pass, role, phone = null) =>
  db.prepare("INSERT INTO users(name,email,password,role,phone) VALUES(?,?,?,?,?)").run(name, email.toLowerCase(), bcrypt.hashSync(pass, 10), role, phone).lastInsertRowid;

if (!db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin'").get().n)
  createUser("App Owner", process.env.ADMIN_EMAIL || "admin@yatra.com", process.env.ADMIN_PASSWORD || "admin123", "admin");
if (!PROD && !db.prepare("SELECT COUNT(*) n FROM hotels").get().n) { // demo data, never created in production
  [["Lake Pichola Haveli","Udaipur",4200,4.7,"Lake view,Breakfast,Rooftop",8],["Blue Lane Hostel","Jodhpur",900,4.4,"Dorm beds,Wi-Fi,Fort view",20],
   ["Palm Shore Resort","Goa",5600,4.5,"Beachfront,Pool,Spa",15],["Baga Backpackers","Goa",1100,4.2,"Near beach,Bike rental",12],
   ["Ridge Pine Cottage","Manali",2800,4.6,"Mountain view,Heater,Parking",6],["Ghat Side Inn","Varanasi",1800,4.3,"Ganga view,Aarti walk",10],
   ["Marine Drive Suites","Mumbai",7400,4.6,"Sea view,Gym,Airport pickup",20],["Pink City Courtyard","Jaipur",2400,4.5,"Heritage,Breakfast,Wi-Fi",10],
   ["Backwater Houseboat","Alleppey",6200,4.8,"All meals,Cruise",3]].forEach((h, i) => {
    const owner = createUser(h[0] + " Manager", `hotel${i + 1}@yatra.com`, "hotel123", "hotel"); // demo logins hotel1..hotel9@yatra.com
    const id = db.prepare("INSERT INTO hotels(name,city,rating,tags,owner_id,address,phone) VALUES(?,?,?,?,?,?,?)").run(h[0], h[1], h[3], h[4], owner, `Main Road, ${h[1]} (demo address)`, "+9198765000" + String(i + 10)).lastInsertRowid;
    db.prepare("INSERT INTO room_types(hotel_id,name,price,rooms) VALUES(?,?,?,?)").run(id, "Standard", h[2], h[5]);
    db.prepare("INSERT INTO room_types(hotel_id,name,price,rooms) VALUES(?,?,?,?)").run(id, "Deluxe", Math.round(h[2] * 1.5), Math.ceil(h[5] / 3));
  });
  db.prepare("INSERT INTO coupons(code,percent,max_discount,min_amount) VALUES('WELCOME10',10,500,1000)").run(); // demo coupon valid at every hotel
}

// ---------- Helpers ----------
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const S = (v, max, min = 1) => typeof v === "string" && v.trim().length >= min && v.trim().length <= max ? v.trim() : null;
const O = (v, max) => v == null || v === "" ? "" : typeof v === "string" && v.length <= max ? v.trim() : null; // optional text
const I = (v, min, max) => Number.isInteger(v) && v >= min && v <= max ? v : null;
function normPhone(p) { // accepts 10-digit Indian numbers or +country-code numbers
  if (typeof p !== "string") return null; const d = p.replace(/[\s()-]/g, "");
  if (/^[6-9]\d{9}$/.test(d)) return "+91" + d; if (/^0[6-9]\d{9}$/.test(d)) return "+91" + d.slice(1);
  if (/^91[6-9]\d{9}$/.test(d)) return "+" + d; return /^\+\d{8,15}$/.test(d) ? d : null;
}
const normHotelPhone = p => normPhone(p) || (typeof p === "string" && /^[+\d][\d\s()-]{7,17}$/.test(p.trim()) ? p.trim() : null); // hotels may also use landlines
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_POLICY = `• A valid photo ID (Aadhaar, passport or driving licence) is required for every guest at check-in.
• Each room includes 2 guests. A 3rd guest pays the extra guest charge. For 4 or more guests, more rooms are needed.
• Free cancellation up to ${FREE_CANCEL_DAYS} days before check-in. After that, please contact the hotel.
• Smoking and illegal items are not allowed inside rooms.
• Guests are responsible for any damage to hotel property.`;
function hotelInfo(b) {
  const address = S(b.address, 200, 5), phone = normHotelPhone(b.phone), policy = O(b.policy, 1500), extra = I(b.extra_fee ?? 500, 0, 100000);
  const cin = b.checkin_time || "12:00", cout = b.checkout_time || "11:00";
  if (!address || !phone || policy === null || extra === null || !TIME.test(cin) || !TIME.test(cout))
    return { error: "Enter the hotel address, a valid phone number, check-in and check-out times, and the extra guest charge." };
  return { address, phone, policy, extra, cin, cout };
}
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") && !isNaN(new Date(v));
const inr = v => "₹" + v.toLocaleString("en-IN");
const dayStr = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s); d.setUTCDate(d.getUTCDate() + n); return dayStr(d); };
const TZ = process.env.HOTEL_TZ || "Asia/Kolkata"; // the hotels' local time zone (India by default)
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date()); // "today" in India, not in UTC
const iso = t => t && !String(t).endsWith("Z") ? String(t).replace(" ", "T") + "Z" : t; // the database stores UTC; mark it as UTC so every device shows the right local time
const localTime = t => new Date(iso(t)).toLocaleString("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
const nightsBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const token = u => jwt.sign({ id: u.id, name: u.name, role: u.role }, JWT_SECRET, { algorithm: "HS256", expiresIn: u.role === "traveller" ? "7d" : "8h" });
const auth = (req, res, next) => {
  try { req.user = jwt.verify((req.headers.authorization || "").replace("Bearer ", ""), JWT_SECRET, { algorithms: ["HS256"] }); next(); }
  catch { res.status(401).json({ error: "Please log in again." }); }
};
const only = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: "Not allowed." });
const staff = only("hotel", "admin");
const ownHotel = (user, id) => { const h = db.prepare("SELECT * FROM hotels WHERE id=?").get(id); return h && (user.role === "admin" || h.owner_id === user.id) ? h : null; };
const ownRoom = (user, id) => { const r = db.prepare("SELECT * FROM room_types WHERE id=?").get(id); return r && ownHotel(user, r.hotel_id) ? r : null; };

// Rooms held = paid bookings + unpaid ones from the last 15 minutes
const HOLD = "(b.status='paid' OR (b.status='pending' AND b.created_at > datetime('now','-15 minutes')))";
function peak(roomId, ci, co) { // most rooms booked on any single night between ci and co
  const bs = db.prepare(`SELECT check_in, check_out, rooms FROM bookings b WHERE b.room_type_id=? AND ${HOLD} AND b.check_in<? AND b.check_out>?`).all(roomId, co, ci);
  let max = 0;
  for (let s = ci; s < co; s = addDays(s, 1)) max = Math.max(max, bs.filter(b => b.check_in <= s && b.check_out > s).reduce((a, b) => a + (b.rooms || 1), 0));
  return max;
}
const roomsLeft = (r, ci, co) => Math.max(0, r.rooms - peak(r.id, ci, co));
const hotelRating = h => {
  const v = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(stars),0) s FROM reviews WHERE hotel_id=?").get(h.id);
  return { rating: Math.round((h.rating * 3 + v.s) / (3 + v.n) * 10) / 10, reviews: v.n };
};

// ---------- Live updates (Server-Sent Events) ----------
const clients = new Set(), tickets = new Map();
function emit(event, data, ownerId) {
  for (const c of clients) if (c.user.role === "admin" || c.user.id === ownerId) c.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
app.post("/api/stream-ticket", auth, staff, (req, res) => {
  const t = crypto.randomBytes(24).toString("hex");
  tickets.set(t, { user: req.user, exp: Date.now() + 60000 });
  res.json({ ticket: t });
});
app.get("/api/stream", (req, res) => {
  const tk = tickets.get(req.query.ticket); tickets.delete(req.query.ticket);
  if (!tk || tk.exp < Date.now()) return res.sendStatus(401);
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.flushHeaders();
  res.write("event: hello\ndata: {}\n\n");
  const c = { res, user: tk.user }; clients.add(c);
  const ping = setInterval(() => res.write(": ping\n\n"), 25000);
  req.on("close", () => { clearInterval(ping); clients.delete(c); });
});

const invClients = new Set(); // every traveller browser that is looking at availability
function inv(hotelId) { // tells all open browsers "inventory changed" so they re-read the real numbers
  const msg = `event: inventory\ndata: ${JSON.stringify({ hotel_id: hotelId })}\n\n`;
  for (const r of invClients) r.write(msg);
}
app.get("/api/inventory/stream", (req, res) => {
  if (invClients.size >= 3000) return res.sendStatus(503);
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.flushHeaders(); res.write("event: hello\ndata: {}\n\n"); invClients.add(res);
  const ping = setInterval(() => res.write(": ping\n\n"), 25000);
  req.on("close", () => { clearInterval(ping); invClients.delete(res); });
});
const BOOKING_ROW = `SELECT b.id, b.check_in, b.check_out, b.guests, b.total, b.discount, b.coupon, b.status, b.created_at, h.name hotel, h.city, h.owner_id, rt.name room, b.rooms, b.extra_charge, u.name guest, u.phone guest_phone
  FROM bookings b JOIN hotels h ON h.id=b.hotel_id JOIN room_types rt ON rt.id=b.room_type_id JOIN users u ON u.id=b.user_id`;
const publicRow = ({ owner_id, ...b }) => ({ ...b, created_at: iso(b.created_at), num: b.id, id: "YS-" + b.id });
function announce(bookingId, event) {
  const row = db.prepare(BOOKING_ROW + " WHERE b.id=?").get(bookingId);
  emit(event, publicRow(row), row.owner_id);
  inv(db.prepare("SELECT hotel_id FROM bookings WHERE id=?").get(bookingId).hotel_id); // paid or cancelled: rooms left changed
}
function markPaid(id, paymentId) {
  const b = db.prepare("SELECT * FROM bookings WHERE id=?").get(id);
  db.prepare("UPDATE bookings SET status='paid', payment_id=? WHERE id=?").run(paymentId, id);
  if (b.coupon) db.prepare("UPDATE coupons SET used=used+1 WHERE code=?").run(b.coupon);
  announce(id, "booking");
  const hp = db.prepare("SELECT h.phone FROM hotels h WHERE h.id=?").get(b.hotel_id);
  if (SMS_ON && hp && hp.phone) sendSms(hp.phone, `Yatra Stays: new booking YS-${id}, ${b.guests} guest(s), ${b.rooms} room(s), ${b.check_in} to ${b.check_out}.`).catch(() => {});
}
async function cancelBooking(b) { // refunds through Razorpay when the booking was paid online
  if (razorpay && b.payment_id && b.payment_id !== "DEMO") await razorpay.payments.refund(b.payment_id, { amount: b.total * 100 });
  db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(b.id);
  if (b.coupon) db.prepare("UPDATE coupons SET used=MAX(0,used-1) WHERE code=?").run(b.coupon);
  announce(b.id, "cancel");
}

// ---------- Pricing and coupons ----------
function quote(roomId, ci, co, code, guests = 2) {
  const rt = db.prepare("SELECT * FROM room_types WHERE id=? AND active=1").get(roomId);
  const hotel = rt && db.prepare("SELECT * FROM hotels WHERE id=? AND active=1").get(rt.hotel_id);
  const n = isDate(ci) && isDate(co) ? nightsBetween(ci, co) : 0;
  if (!hotel) return { error: "This room is not available." };
  if (n < 1 || n > 60) return { error: "Choose dates between 1 and 60 nights, with check-out after check-in." };
  if (!Number.isInteger(guests) || guests < 1 || guests > 10) return { error: "Guests must be between 1 and 10." };
  const rooms = Math.ceil(guests / MAX_PER_ROOM), extraGuests = Math.max(0, guests - INCLUDED_GUESTS * rooms); // 3 guests: 1 room + 1 extra guest; 4 guests: 2 rooms
  const subtotal = rt.price * n * rooms;
  let discount = 0, applied = null;
  if (code) {
    const c = db.prepare("SELECT * FROM coupons WHERE code=? AND active=1").get(String(code).trim().toUpperCase());
    const bad = m => ({ error: m });
    if (!c) return bad("Coupon code is not valid.");
    if (c.expires && c.expires < today()) return bad("This coupon has expired.");
    if (c.max_uses && c.used >= c.max_uses) return bad("This coupon has been fully used.");
    if ((c.hotel_id && c.hotel_id !== hotel.id) || (c.owner_id && c.owner_id !== hotel.owner_id)) return bad("This coupon is not valid for this hotel.");
    if (subtotal < c.min_amount) return bad(`Minimum booking of ${inr(c.min_amount)} is needed for this coupon.`);
    discount = Math.round(subtotal * c.percent / 100);
    if (c.max_discount) discount = Math.min(discount, c.max_discount);
    applied = c.code;
  }
  const extra = extraGuests * (hotel.extra_fee ?? 500) * n;
  const tax = Math.round((subtotal - discount + extra) * TAX);
  return { rt, hotel, n, guests, rooms, left: roomsLeft(rt, ci, co), extraGuests, extra, subtotal, discount, coupon: applied, tax, total: subtotal - discount + extra + tax };
}
const brief = q => q.error ? q : { room: q.rt.name, price: q.rt.price, nights: q.n, left: q.left, guests: q.guests, rooms: q.rooms, extra_guests: q.extraGuests, extra_fee: q.hotel.extra_fee ?? 500, extra: q.extra, subtotal: q.subtotal, discount: q.discount, coupon: q.coupon, tax: q.tax, total: q.total };

// ---------- Auth ----------
// ---------- Mobile number OTP ----------
const SMS_ON = !!(process.env.TWILIO_SID && process.env.TWILIO_TOKEN && process.env.TWILIO_FROM);
async function sendSms(to, text) {
  if (!SMS_ON) { console.log(`[demo SMS to ${to}] ${text}`); return; }
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_SID}/Messages.json`, { method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(process.env.TWILIO_SID + ":" + process.env.TWILIO_TOKEN).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ To: to, From: process.env.TWILIO_FROM, Body: text }) });
  if (!r.ok) throw new Error("SMS failed");
}
// OTP_MODE: "sms" = real SMS OTP, "demo" = OTP shown on screen (testing only), "off" = no OTP, "auto" (default) = sms if an SMS provider is set, otherwise off in production and demo while testing
const OTP_MODE = (process.env.OTP_MODE || "auto").toLowerCase();
const otpMode = () => OTP_MODE !== "auto" ? OTP_MODE : SMS_ON ? "sms" : PROD ? "off" : "demo";
const otpOk = (phone, otp) => otpMode() === "off" || checkOtp(phone, otp);
const otpSends = new Map(), loginFails = new Map(); // small in-memory counters (per phone / per email)
app.get("/api/config", (req, res) => res.json({ otp: otpMode() }));
const otpHash = (phone, otp) => crypto.createHmac("sha256", JWT_SECRET).update(phone + ":" + otp).digest("hex");
app.post("/api/otp/send", async (req, res) => {
  const phone = normPhone(req.body.phone);
  if (!phone) return res.status(400).json({ error: "Enter a valid mobile number." });
  const mode = otpMode();
  if (mode === "off") return res.json({ ok: true, off: true }); // no OTP needed in this mode
  if (mode === "sms" && !SMS_ON) return res.status(503).json({ error: "The SMS service is not set up yet. Please contact support." });
  const old = db.prepare("SELECT sent_at FROM otps WHERE phone=?").get(phone);
  if (old && Date.now() - old.sent_at < 30000) return res.status(429).json({ error: "Please wait 30 seconds before asking for a new OTP." });
  const hist = (otpSends.get(phone) || []).filter(t => Date.now() - t < 3600e3); // max 5 OTPs per number per hour (protects your SMS bill)
  if (hist.length >= 5) return res.status(429).json({ error: "Too many OTP requests for this number. Please try again after an hour." });
  hist.push(Date.now()); otpSends.set(phone, hist);
  const otp = String(crypto.randomInt(100000, 1000000));
  db.prepare("INSERT OR REPLACE INTO otps(phone,hash,expires,attempts,sent_at) VALUES(?,?,?,0,?)").run(phone, otpHash(phone, otp), Date.now() + 5 * 60000, Date.now());
  try { await sendSms(phone, `Your Yatra Stays OTP is ${otp}. It is valid for 5 minutes. Do not share it with anyone.`); }
  catch { return res.status(502).json({ error: "Could not send the SMS. Please try again." }); }
  res.json({ ok: true, phone, ...(mode === "demo" ? { demo_otp: otp } : {}) }); // demo_otp appears only when no SMS provider is set up (never in production)
});
function checkOtp(phone, otp) { // correct code within 5 minutes, max 5 wrong tries
  const r = db.prepare("SELECT * FROM otps WHERE phone=?").get(phone);
  if (!r || r.expires < Date.now() || r.attempts >= 5 || !/^\d{6}$/.test(otp)) { if (r) db.prepare("UPDATE otps SET attempts=attempts+1 WHERE phone=?").run(phone); return false; }
  const ok = crypto.timingSafeEqual(Buffer.from(otpHash(phone, otp)), Buffer.from(r.hash));
  if (ok) db.prepare("DELETE FROM otps WHERE phone=?").run(phone); else db.prepare("UPDATE otps SET attempts=attempts+1 WHERE phone=?").run(phone);
  return ok;
}

// ---------- Auth: login needs only email + password; the name and mobile are asked when creating the account ----------
app.post("/api/register", (req, res) => {
  const { name, email, password } = req.body, phone = normPhone(req.body.phone);
  if (!S(name, 80) || !S(email, 120) || !EMAIL.test(email) || !S(password, 100, 8) || !phone)
    return res.status(400).json({ error: "Enter your name, a valid email, your mobile number and a password of 8 to 100 characters." });
  if (db.prepare("SELECT 1 FROM users WHERE email=?").get(email.toLowerCase())) return res.status(409).json({ error: "This email is already registered. Log in instead." });
  if (db.prepare("SELECT 1 FROM users WHERE phone=?").get(phone)) return res.status(409).json({ error: "This mobile number is already registered. Log in instead." });
  if (!otpOk(phone, String(req.body.otp || ""))) return res.status(400).json({ error: "The OTP is wrong or expired. Ask for a new one." });
  try { const id = createUser(name.trim(), email, password, "traveller", phone); res.json({ token: token({ id, name: name.trim(), role: "traveller" }), name: name.trim(), role: "traveller", phone_ok: true }); }
  catch { res.status(409).json({ error: "This email or mobile number is already registered." }); }
});
app.post("/api/login", (req, res) => {
  const email = String(req.body.email || "").toLowerCase(), f = loginFails.get(email);
  if (f && f.until > Date.now()) return res.status(429).json({ error: "Too many wrong passwords for this account. Please try again in 10 minutes." });
  const u = db.prepare("SELECT * FROM users WHERE email=?").get(email);
  if (!u || !bcrypt.compareSync(String(req.body.password || ""), u.password)) {
    const n = (f ? (f.until && f.until <= Date.now() ? 0 : f.n) : 0) + 1; if (loginFails.size > 5000) loginFails.clear();
    loginFails.set(email, { n: n >= 8 ? 0 : n, until: n >= 8 ? Date.now() + 600000 : 0 });
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  loginFails.delete(email);
  res.json({ token: token(u), name: u.name, role: u.role, phone_ok: !!u.phone });
});
app.post("/api/phone/verify", auth, only("traveller"), (req, res) => { // for older accounts that have no verified mobile number yet
  const phone = normPhone(req.body.phone);
  if (!phone) return res.status(400).json({ error: "Enter a valid mobile number." });
  if (db.prepare("SELECT 1 FROM users WHERE phone=? AND id<>?").get(phone, req.user.id)) return res.status(409).json({ error: "This mobile number belongs to another account." });
  if (!otpOk(phone, String(req.body.otp || ""))) return res.status(400).json({ error: "The OTP is wrong or expired. Ask for a new one." });
  db.prepare("UPDATE users SET phone=? WHERE id=?").run(phone, req.user.id); res.json({ ok: true, phone });
});

// ---------- Travellers: search, price quote, book, cancel, review ----------
app.get("/api/hotels", (req, res) => {
  const { city, check_in, check_out } = req.query;
  const dated = isDate(check_in) && isDate(check_out) && nightsBetween(check_in, check_out) >= 1 && nightsBetween(check_in, check_out) <= 60;
  const hs = city ? db.prepare("SELECT * FROM hotels WHERE active=1 AND city=?").all(city) : db.prepare("SELECT * FROM hotels WHERE active=1").all();
  const hotels = hs.map(h => {
    const rooms = db.prepare("SELECT * FROM room_types WHERE hotel_id=? AND active=1 ORDER BY price").all(h.id)
      .map(r => ({ id: r.id, name: r.name, price: r.price, photo: r.photo, left: dated ? roomsLeft(r, check_in, check_out) : r.rooms }));
    return { id: h.id, name: h.name, city: h.city, description: h.description, photo: h.photo, address: h.address, phone: h.phone,
      checkin_time: h.checkin_time, checkout_time: h.checkout_time, extra_fee: h.extra_fee ?? 500, policy: h.policy || DEFAULT_POLICY, tags: h.tags ? h.tags.split(",").map(t => t.trim()) : [],
      ...hotelRating(h), rooms, from: rooms[0] ? rooms[0].price : 0, left: rooms.reduce((a, r) => a + r.left, 0) };
  }).filter(h => h.rooms.length);
  res.json({ hotels, cities: db.prepare("SELECT DISTINCT city FROM hotels WHERE active=1 ORDER BY city").all().map(r => r.city) });
});

app.get("/api/rooms/:id/availability", (req, res) => { // rooms left for each night, straight from the booking records
  const rt = db.prepare("SELECT * FROM room_types WHERE id=? AND active=1").get(+req.params.id);
  if (!rt || !db.prepare("SELECT 1 FROM hotels WHERE id=? AND active=1").get(rt.hotel_id)) return res.status(404).json({ error: "Room not found." });
  const from = isDate(req.query.from) && req.query.from >= today() ? req.query.from : today(), days = Math.min(60, Math.max(1, +req.query.days || 30));
  res.json({ room: rt.name, total: rt.rooms, days: Array.from({ length: days }, (_, i) => { const d = addDays(from, i); return { date: d, left: Math.max(0, rt.rooms - peak(rt.id, d, addDays(d, 1))) }; }) });
});
app.post("/api/quote", auth, (req, res) => {
  const q = quote(req.body.room_type_id, req.body.check_in, req.body.check_out, req.body.coupon, req.body.guests);
  res.status(q.error ? 400 : 200).json(brief(q));
});

app.post("/api/bookings", auth, only("traveller"), async (req, res) => {
  const { room_type_id, check_in, check_out, guests, coupon } = req.body;
  if (I(guests, 1, 10) === null) return res.status(400).json({ error: "Guests must be between 1 and 10." });
  if (!db.prepare("SELECT phone FROM users WHERE id=?").get(req.user.id).phone) return res.status(403).json({ error: "Please verify your mobile number with an OTP before booking.", need_phone: true });
  if (!isDate(check_in) || check_in < today()) return res.status(400).json({ error: "Check-in can't be in the past." });
  const q = quote(room_type_id, check_in, check_out, coupon, guests);
  if (q.error) return res.status(400).json({ error: q.error });
  let b;
  db.exec("BEGIN IMMEDIATE"); // check the rooms and reserve them in one locked step, so two guests can never take the same last room
  try {
    const left = roomsLeft(q.rt, check_in, check_out);
    if (left < q.rooms) { db.exec("ROLLBACK"); return res.status(409).json({ error: left ? `Only ${left} room(s) left, but ${q.rooms} are needed for ${guests} guests. Try other dates.` : "Sorry, these rooms were just sold out for your dates." }); }
    b = db.prepare("INSERT INTO bookings(user_id,hotel_id,room_type_id,check_in,check_out,guests,rooms,extra_charge,subtotal,discount,coupon,total) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(req.user.id, q.hotel.id, q.rt.id, check_in, check_out, guests, q.rooms, q.extra, q.subtotal, q.discount, q.coupon, q.total);
    db.exec("COMMIT");
  } catch (e) { try { db.exec("ROLLBACK"); } catch {} return res.status(500).json({ error: "Could not reserve the rooms. Please try again." }); }
  inv(q.hotel.id); // the rooms are held for 15 minutes, so everyone else sees the new count immediately
  if (!razorpay) { markPaid(b.lastInsertRowid, "DEMO"); return res.json({ demo: true, booking_id: b.lastInsertRowid, total: q.total }); }
  const order = await razorpay.orders.create({ amount: q.total * 100, currency: "INR", receipt: "bk_" + b.lastInsertRowid });
  db.prepare("UPDATE bookings SET order_id=? WHERE id=?").run(order.id, b.lastInsertRowid);
  res.json({ booking_id: b.lastInsertRowid, total: q.total, order_id: order.id, key: KEY_ID, hotel: q.hotel.name });
});

app.post("/api/payments/verify", auth, async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
  const expected = crypto.createHmac("sha256", KEY_SECRET || "").update(razorpay_order_id + "|" + razorpay_payment_id).digest("hex");
  const okSig = typeof razorpay_signature === "string" && expected.length === razorpay_signature.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(razorpay_signature));
  if (!okSig) return res.status(400).json({ error: "Payment could not be verified." });
  const b = db.prepare("SELECT * FROM bookings WHERE order_id=? AND user_id=? AND status IN ('pending','expired')").get(razorpay_order_id, req.user.id);
  if (!b) return res.json({ ok: false });
  const lapsed = !!db.prepare("SELECT 1 FROM bookings WHERE id=? AND created_at <= datetime('now','-15 minutes')").get(b.id);
  if (lapsed && roomsLeft(db.prepare("SELECT * FROM room_types WHERE id=?").get(b.room_type_id), b.check_in, b.check_out) < b.rooms) { // paid after the hold ended and the rooms are gone
    try { await razorpay.payments.refund(razorpay_payment_id, { amount: b.total * 100 }); } catch {}
    db.prepare("UPDATE bookings SET status='cancelled', payment_id=? WHERE id=?").run(razorpay_payment_id, b.id);
    return res.status(409).json({ error: "Sorry, the rooms were sold while your payment was processing. Your money is being refunded automatically." });
  }
  markPaid(b.id, razorpay_payment_id); res.json({ ok: true });
});

app.get("/api/bookings/me", auth, (req, res) => {
  const rows = db.prepare(`SELECT b.*, h.name hotel, h.city, h.address hotel_address, h.phone hotel_phone, h.checkin_time, h.checkout_time, rt.name room, rv.stars FROM bookings b JOIN hotels h ON h.id=b.hotel_id
    JOIN room_types rt ON rt.id=b.room_type_id LEFT JOIN reviews rv ON rv.booking_id=b.id
    WHERE b.user_id=? AND b.status IN ('paid','cancelled') ORDER BY b.id DESC`).all(req.user.id);
  res.json(rows.map(b => ({ ...b, created_at: iso(b.created_at), can_cancel: b.status === "paid" && b.check_in >= addDays(today(), FREE_CANCEL_DAYS),
    can_review: b.status === "paid" && b.check_out <= today() && !b.stars })));
});
app.post("/api/bookings/:id/cancel", auth, only("traveller"), async (req, res) => {
  const b = db.prepare("SELECT * FROM bookings WHERE id=? AND user_id=? AND status='paid'").get(req.params.id, req.user.id);
  if (!b) return res.status(404).json({ error: "Booking not found." });
  if (b.check_in < addDays(today(), FREE_CANCEL_DAYS)) return res.status(400).json({ error: `Free cancellation ends ${FREE_CANCEL_DAYS} days before check-in. Please contact the hotel.` });
  try { await cancelBooking(b); res.json({ ok: true }); } catch { res.status(502).json({ error: "Refund failed. Please try again or contact support." }); }
});
app.post("/api/bookings/:id/review", auth, only("traveller"), (req, res) => {
  const stars = I(req.body.stars, 1, 5);
  const b = db.prepare("SELECT * FROM bookings WHERE id=? AND user_id=? AND status='paid' AND check_out<=?").get(req.params.id, req.user.id, today());
  if (stars === null || !b) return res.status(400).json({ error: "You can rate a stay after check-out." });
  try { db.prepare("INSERT INTO reviews(booking_id,hotel_id,stars) VALUES(?,?,?)").run(b.id, b.hotel_id, stars); res.json({ ok: true }); }
  catch { res.status(409).json({ error: "You already rated this stay." }); }
});

// ---------- Photos (raw image upload, checked by file signature) ----------
const rawImg = express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "3mb" });
function savePhoto(buf, old) {
  let ext = null;
  if (Buffer.isBuffer(buf) && buf.length > 12) {
    if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) ext = "jpg";
    else if (buf.slice(0, 4).toString("hex") === "89504e47") ext = "png";
    else if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") ext = "webp";
  }
  if (!ext) return null;
  const name = crypto.randomBytes(12).toString("hex") + "." + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  if (old && old.startsWith("/uploads/")) fs.unlink(path.join(UPLOAD_DIR, path.basename(old)), () => {});
  return "/uploads/" + name;
}
app.post("/api/hotels/:id/photo", uploadLimit, auth, staff, rawImg, (req, res) => {
  const h = ownHotel(req.user, req.params.id); if (!h) return res.status(404).json({ error: "Hotel not found." });
  const url = savePhoto(req.body, h.photo); if (!url) return res.status(400).json({ error: "Upload a JPG, PNG or WebP image under 3 MB." });
  db.prepare("UPDATE hotels SET photo=? WHERE id=?").run(url, h.id); res.json({ url });
});
app.post("/api/rooms/:id/photo", uploadLimit, auth, staff, rawImg, (req, res) => {
  const r = ownRoom(req.user, req.params.id); if (!r) return res.status(404).json({ error: "Room type not found." });
  const url = savePhoto(req.body, r.photo); if (!url) return res.status(400).json({ error: "Upload a JPG, PNG or WebP image under 3 MB." });
  db.prepare("UPDATE room_types SET photo=? WHERE id=?").run(url, r.id); res.json({ url });
});

// ---------- Hotel managers and app owner: manage hotels, rooms, rates, coupons ----------
app.post("/api/hotels", auth, staff, (req, res) => {
  const b = req.body, name = S(b.name, 80), city = S(b.city, 60), desc = O(b.description, 600), tags = O(b.tags, 200);
  const info = hotelInfo(b); if (info.error) return res.status(400).json(info);
  const r = b.room || {}, rn = S(r.name, 50), price = I(r.price, 1, 1000000), rooms = I(r.rooms, 1, 1000);
  if (!name || !city || desc === null || tags === null || !rn || price === null || rooms === null)
    return res.status(400).json({ error: "Fill in hotel name, city and the first room type (name, price, number of rooms)." });
  let ownerId = req.user.id;
  if (req.user.role === "admin") { // the app owner adds a hotel for a manager (new managers get a login)
    const email = S(b.owner_email, 120); if (!email || !EMAIL.test(email)) return res.status(400).json({ error: "Enter the manager's email." });
    const ex = db.prepare("SELECT id FROM users WHERE email=? AND role='hotel'").get(email.toLowerCase());
    if (ex) ownerId = ex.id;
    else {
      const pw = S(b.owner_password, 100, 8); if (!pw) return res.status(400).json({ error: "Set a password of 8+ characters for the new manager." });
      try { ownerId = createUser(S(b.owner_name, 80) || name + " Manager", email, pw, "hotel"); }
      catch { return res.status(409).json({ error: "That email already belongs to a non-hotel account." }); }
    }
  }
  const h = db.prepare("INSERT INTO hotels(name,city,description,tags,owner_id,address,phone,checkin_time,checkout_time,policy,extra_fee) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run(name, city, desc, tags, ownerId, info.address, info.phone, info.cin, info.cout, info.policy, info.extra);
  const rt = db.prepare("INSERT INTO room_types(hotel_id,name,price,rooms) VALUES(?,?,?,?)").run(h.lastInsertRowid, rn, price, rooms);
  inv(h.lastInsertRowid);
  res.json({ ok: true, hotel_id: h.lastInsertRowid, room_type_id: rt.lastInsertRowid });
});
app.patch("/api/hotels/:id", auth, staff, (req, res) => {
  const h = ownHotel(req.user, req.params.id); if (!h) return res.status(404).json({ error: "Hotel not found." });
  const b = req.body, name = S(b.name, 80), city = S(b.city, 60), desc = O(b.description, 600), tags = O(b.tags, 200);
  if (!name || !city || desc === null || tags === null) return res.status(400).json({ error: "Check the hotel name, city, description and tags." });
  const info = hotelInfo(b); if (info.error) return res.status(400).json(info);
  db.prepare("UPDATE hotels SET name=?, city=?, description=?, tags=?, address=?, phone=?, checkin_time=?, checkout_time=?, policy=?, extra_fee=?, active=? WHERE id=?")
    .run(name, city, desc, tags, info.address, info.phone, info.cin, info.cout, info.policy, info.extra, b.active ? 1 : 0, h.id);
  inv(h.id); res.json({ ok: true });
});
app.post("/api/hotels/:id/rooms", auth, staff, (req, res) => {
  const h = ownHotel(req.user, req.params.id); if (!h) return res.status(404).json({ error: "Hotel not found." });
  const name = S(req.body.name, 50), price = I(req.body.price, 1, 1000000), rooms = I(req.body.rooms, 1, 1000);
  if (!name || price === null || rooms === null) return res.status(400).json({ error: "Enter a room name, a price per night and the number of rooms." });
  const id = db.prepare("INSERT INTO room_types(hotel_id,name,price,rooms) VALUES(?,?,?,?)").run(h.id, name, price, rooms).lastInsertRowid;
  inv(h.id); res.json({ ok: true, id });
});
app.patch("/api/rooms/:id", auth, staff, (req, res) => { // change the rate or room count at any time (new price applies to new bookings only)
  const r = ownRoom(req.user, req.params.id); if (!r) return res.status(404).json({ error: "Room type not found." });
  const name = S(req.body.name, 50), price = I(req.body.price, 1, 1000000), rooms = I(req.body.rooms, 1, 1000);
  if (!name || price === null || rooms === null) return res.status(400).json({ error: "Enter a room name, a price per night and the number of rooms." });
  const busiest = peak(r.id, today(), addDays(today(), 120));
  if (rooms < busiest) return res.status(400).json({ error: `${busiest} rooms are already booked on one night, so you can't go below ${busiest}.` });
  db.prepare("UPDATE room_types SET name=?, price=?, rooms=?, active=? WHERE id=?").run(name, price, rooms, req.body.active ? 1 : 0, r.id);
  inv(r.hotel_id); res.json({ ok: true });
});

app.post("/api/coupons", auth, staff, (req, res) => {
  const b = req.body, code = typeof b.code === "string" ? b.code.trim().toUpperCase() : "";
  const percent = I(b.percent, 1, 90), maxD = I(b.max_discount ?? 0, 0, 1000000), minA = I(b.min_amount ?? 0, 0, 1000000), uses = I(b.max_uses ?? 0, 0, 1000000);
  if (!/^[A-Z0-9]{3,20}$/.test(code) || percent === null || maxD === null || minA === null || uses === null || (b.expires && !isDate(b.expires)))
    return res.status(400).json({ error: "Code: 3-20 letters/numbers. Discount: 1-90%. Check the other amounts and expiry date." });
  let hotelId = null;
  if (b.hotel_id) { const h = ownHotel(req.user, b.hotel_id); if (!h) return res.status(404).json({ error: "Hotel not found." }); hotelId = h.id; }
  try {
    db.prepare("INSERT INTO coupons(code,percent,max_discount,min_amount,expires,max_uses,hotel_id,owner_id) VALUES(?,?,?,?,?,?,?,?)")
      .run(code, percent, maxD, minA, b.expires || null, uses, hotelId, req.user.role === "admin" ? null : req.user.id);
    res.json({ ok: true });
  } catch { res.status(409).json({ error: "That coupon code already exists." }); }
});
app.patch("/api/coupons/:id", auth, staff, (req, res) => {
  const c = db.prepare("SELECT * FROM coupons WHERE id=?").get(req.params.id);
  if (!c || (req.user.role !== "admin" && c.owner_id !== req.user.id)) return res.status(404).json({ error: "Coupon not found." });
  db.prepare("UPDATE coupons SET active=? WHERE id=?").run(req.body.active ? 1 : 0, c.id); res.json({ ok: true });
});

// ---------- Dashboard data ----------
function hotelStats(h) {
  const paid = db.prepare("SELECT check_in, check_out, total FROM bookings WHERE hotel_id=? AND status='paid'").all(h.id);
  const t = today(), end = addDays(t, 30);
  let nights = 0;
  for (const b of paid) { const s = b.check_in > t ? b.check_in : t, e = b.check_out < end ? b.check_out : end; if (e > s) nights += nightsBetween(s, e); }
  const rooms = db.prepare("SELECT * FROM room_types WHERE hotel_id=?").all(h.id).map(r => {
    const booked = peak(r.id, t, addDays(t, 1));
    return { id: r.id, name: r.name, price: r.price, rooms: r.rooms, photo: r.photo, active: r.active, bookedToday: booked, leftToday: Math.max(0, r.rooms - booked),
      busiest30: peak(r.id, t, end), next14: Array.from({ length: 14 }, (_, i) => { const d = addDays(t, i), booked = peak(r.id, d, addDays(d, 1)); return { date: d, booked, left: Math.max(0, r.rooms - booked) }; }), upcoming: db.prepare("SELECT COUNT(*) n FROM bookings WHERE room_type_id=? AND status='paid' AND check_in>=?").get(r.id, t).n };
  });
  const capacity = rooms.filter(r => r.active).reduce((a, r) => a + r.rooms, 0) * 30;
  const revenue = paid.reduce((a, b) => a + b.total, 0);
  return { id: h.id, name: h.name, city: h.city, description: h.description, tags: h.tags, photo: h.photo, active: h.active, address: h.address, phone: h.phone, checkin_time: h.checkin_time, checkout_time: h.checkout_time, policy: h.policy, extra_fee: h.extra_fee ?? 500, ...hotelRating(h), rooms,
    bookings: paid.length, revenue, avgValue: paid.length ? Math.round(revenue / paid.length) : 0, occupancy: capacity ? Math.min(100, Math.round(nights / capacity * 100)) : 0,
    totalRooms: rooms.reduce((a, r) => a + r.rooms, 0), bookedToday: rooms.reduce((a, r) => a + r.bookedToday, 0), leftToday: rooms.reduce((a, r) => a + (r.active ? r.leftToday : 0), 0) };
}
app.get("/api/manage/dashboard", auth, staff, (req, res) => {
  const admin = req.user.role === "admin";
  const hotels = (admin ? db.prepare("SELECT * FROM hotels").all() : db.prepare("SELECT * FROM hotels WHERE owner_id=?").all(req.user.id)).map(hotelStats);
  const revenue = hotels.reduce((a, h) => a + h.revenue, 0), bookings = hotels.reduce((a, h) => a + h.bookings, 0);
  const totals = admin ? { bookings, revenue, commission: Math.round(revenue * COMMISSION), hotels: hotels.length, travellers: db.prepare("SELECT COUNT(*) n FROM users WHERE role='traveller'").get().n }
    : { bookings, revenue, payout: Math.round(revenue * (1 - COMMISSION)), bookedToday: hotels.reduce((a, h) => a + h.bookedToday, 0), leftToday: hotels.reduce((a, h) => a + h.leftToday, 0) };
  const recent = (admin ? db.prepare(BOOKING_ROW + " WHERE b.status IN ('paid','cancelled') ORDER BY b.id DESC LIMIT 30").all()
    : db.prepare(BOOKING_ROW + " WHERE b.status IN ('paid','cancelled') AND h.owner_id=? ORDER BY b.id DESC LIMIT 30").all(req.user.id)).map(publicRow);
  const coupons = admin ? db.prepare("SELECT * FROM coupons ORDER BY id DESC").all() : db.prepare("SELECT * FROM coupons WHERE owner_id=? ORDER BY id DESC").all(req.user.id);
  res.json({ totals, hotels: hotels.sort((a, b) => b.revenue - a.revenue), recent, coupons });
});
app.post("/api/manage/bookings/:id/cancel", auth, staff, async (req, res) => { // a hotel can cancel a booking and the guest is refunded
  const b = db.prepare("SELECT * FROM bookings WHERE id=? AND status='paid'").get(req.params.id);
  if (!b || !ownHotel(req.user, b.hotel_id)) return res.status(404).json({ error: "Booking not found." });
  try { await cancelBooking(b); res.json({ ok: true }); } catch { res.status(502).json({ error: "Refund failed. Try again." }); }
});
app.get("/api/manage/export.csv", auth, staff, (req, res) => {
  const rows = req.user.role === "admin" ? db.prepare(BOOKING_ROW + " ORDER BY b.id DESC").all() : db.prepare(BOOKING_ROW + " WHERE h.owner_id=? ORDER BY b.id DESC").all(req.user.id);
  const cell = v => { v = String(v ?? ""); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }; // stops spreadsheet formula tricks
  const head = ["Booking", "Status", "Hotel", "City", "Room", "Guest", "Guests", "Check-in", "Check-out", "Coupon", "Discount", "Total", "Booked at", "Rooms", "Guest phone", "Extra guest charge"];
  const csv = [head, ...rows.map(r => ["YS-" + r.id, r.status, r.hotel, r.city, r.room, r.guest, r.guests, r.check_in, r.check_out, r.coupon, r.discount, r.total, localTime(r.created_at), r.rooms, r.guest_phone, r.extra_charge])].map(r => r.map(cell).join(",")).join("\n");
  res.set({ "Content-Type": "text/csv", "Content-Disposition": "attachment; filename=bookings.csv" }).send(csv);
});

setInterval(() => { // unpaid holds are released after 15 minutes and every open browser is told
  const old = db.prepare("SELECT DISTINCT hotel_id FROM bookings WHERE status='pending' AND created_at <= datetime('now','-15 minutes')").all();
  if (!old.length) return;
  db.prepare("UPDATE bookings SET status='expired' WHERE status='pending' AND created_at <= datetime('now','-15 minutes')").run();
  old.forEach(o => inv(o.hotel_id));
}, 60000);

app.get("/", (req, res) => fs.existsSync(path.join(PUBLIC, "index.html")) ? res.sendFile(path.join(PUBLIC, "index.html"))
  : res.status(500).send("Server is running, but the website files are missing. Upload the 'public' folder (index.html, app.js, dashboard.html, dashboard.js) next to server.js."));

app.listen(process.env.PORT || 3000, () =>
  console.log(`Yatra Stays running on http://localhost:${process.env.PORT || 3000} ${razorpay ? "" : "(demo payments)"}`));
