// Yatra Stays – traveller website (mobile first)
const $ = id => document.getElementById(id), inr = v => "₹" + Number(v).toLocaleString("en-IN");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const when = t => new Date(t).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }); // booking time in the guest's own local time
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
let session = JSON.parse(localStorage.getItem("session") || "null"), hotels = [], cur = null, room = null, guests = 2, coupon = "", afterAuth = null, qid = 0;
const save = () => session ? localStorage.setItem("session", JSON.stringify(session)) : localStorage.removeItem("session");
async function api(url, body) {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(session ? { Authorization: "Bearer " + session.token } : {}) }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && session) { session = null; save(); setUser(); }
  if (!r.ok) { const e = new Error(d.error || "Something went wrong."); e.data = d; throw e; }
  return d;
}
function setUser() { $("authBtn").textContent = session ? "Log out" : "Log in"; $("tripsBtn").hidden = !session; }
$("authBtn").onclick = () => { if (session) { session = null; save(); setUser(); } else openAuth(); };
$("tripsBtn").onclick = () => showTrips();

// ---------- Search ----------
const d0 = new Date(); $("in").value = $("in").min = ymd(d0); d0.setDate(d0.getDate() + 2); $("out").value = ymd(d0);
const nights = () => Math.round((new Date($("out").value) - new Date($("in").value)) / 864e5);
$("in").onchange = () => { if ($("out").value <= $("in").value) { const d = new Date($("in").value); d.setDate(d.getDate() + 1); $("out").value = ymd(d); } };
let citiesLoaded = false;
async function load() {
  $("listErr").textContent = "";
  if (nights() < 1) { $("listErr").textContent = "Check-out must be after check-in."; return; }
  try {
    const d = await api("/api/hotels?" + new URLSearchParams({ city: $("city").value, check_in: $("in").value, check_out: $("out").value }));
    hotels = d.hotels;
    if (!citiesLoaded) { d.cities.forEach(c => $("city").add(new Option(c, c))); citiesLoaded = true; }
    $("list").innerHTML = hotels.map(h => `<article class="hotel" data-h="${h.id}"><div class="cover" ${h.photo ? `style="background-image:url('${esc(h.photo)}')"` : ""}>${h.photo ? "" : "🏨"}${h.left < 1 ? '<span class="sold">Sold out</span>' : ""}</div>
      <div class="body"><div class="row"><h3>${esc(h.name)}</h3><span class="rate">★ ${h.rating}</span></div><p class="meta">📍 ${esc(h.city)}${h.reviews ? " · " + h.reviews + " reviews" : ""}</p>
      <div>${h.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>
      <div class="row"><div><small>from</small> <b>${inr(h.from)}</b> <small>/night</small></div><button class="primary">View rooms</button></div></div></article>`).join("") || '<p class="meta">No hotels found. Try another city.</p>';
  } catch (x) { $("listErr").textContent = x.message; }
}
$("search").onsubmit = e => { e.preventDefault(); load(); };
$("list").onclick = e => { const c = e.target.closest("[data-h]"); if (c) openHotel(+c.dataset.h); };

// ---------- Hotel page: photos, address, phone, policy, rooms ----------
function openHotel(id) { cur = hotels.find(h => h.id === id); renderHotel(); hotelDlg.showModal(); }
function renderHotel() { // redrawn whenever the live inventory changes
  const h = cur, top = hotelDlg.scrollTop;
  $("hotelBody").innerHTML = `<div class="cover big" ${h.photo ? `style="background-image:url('${esc(h.photo)}')"` : ""}>${h.photo ? "" : "🏨"}</div>
  <h2>${esc(h.name)}</h2><p class="meta">★ ${h.rating}${h.reviews ? " · " + h.reviews + " reviews" : ""} · ${$("in").value} to ${$("out").value} · <span class="live">● live availability</span></p>${h.description ? `<p>${esc(h.description)}</p>` : ""}
  <div class="info"><div>📍 ${esc(h.address || h.city)}</div><div>🕑 Check-in ${esc(h.checkin_time)} · Check-out ${esc(h.checkout_time)}</div>
  <div class="btns">${h.phone ? `<a class="ghost" href="tel:${esc(h.phone)}">📞 ${esc(h.phone)}</a>` : ""}<a class="ghost" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent((h.address || "") + " " + h.city)}">🗺️ Open map</a></div></div>
  <h3>Rooms</h3>${h.rooms.map(r => `<div class="room"><div class="ph">${r.photo ? `<img src="${esc(r.photo)}" alt="">` : "🛏️"}</div><div><b>${esc(r.name)}</b><br><small class="lv">${r.left} room(s) left for your dates</small><br><button class="ghost sm" data-cal="${r.id}">📅 Availability</button></div>
  <div class="r"><b>${inr(r.price)}</b><small>/night</small><br><button class="primary" data-book="${r.id}" ${r.left < 1 ? "disabled" : ""}>${r.left < 1 ? "Sold out" : "Book"}</button></div><div class="calbox" id="cal${r.id}" style="grid-column:1/-1" hidden></div></div>`).join("")}
  <p class="meta" style="margin-top:8px">2 guests per room are included. A 3rd guest pays ${inr(h.extra_fee)} extra per night. For 4 guests you need 2 rooms.</p>
  <h3 style="margin-top:14px">Hotel policy</h3><div class="policy">${esc(h.policy)}</div>`;
  hotelDlg.scrollTop = top; calOpen.forEach(loadCal);
}
const calOpen = new Set();
async function loadCal(id) { // rooms left for each night, read live from the server
  const box = $("cal" + id); if (!box) return; box.hidden = false;
  try {
    const d = await api(`/api/rooms/${id}/availability?from=${$("in").value}&days=30`);
    box.innerHTML = `<small>Rooms left each night (of ${d.total}). Tap a date to set your check-in.</small><div class="days">${d.days.map(x => `<button type="button" class="day ${x.left < 1 ? "zero" : x.left <= 2 ? "low" : ""}" data-day="${x.date}" ${x.left < 1 ? "disabled" : ""}><small>${x.date.slice(8)}/${x.date.slice(5, 7)}</small><b>${x.left}</b></button>`).join("")}</div>`;
  } catch { box.innerHTML = "<small>Could not load availability.</small>"; }
}
function setDates(day) { const n = Math.max(1, nights()), d = new Date(day + "T00:00:00"); $("in").value = day; d.setDate(d.getDate() + n); $("out").value = ymd(d); refreshAll(); }
async function refreshAll() { // re-read the real inventory and redraw everything that is open
  await load(); if (cur) cur = hotels.find(h => h.id === cur.id) || cur;
  if (hotelDlg.open) renderHotel(); if (bookDlg.open) refreshQuote();
}
let liveT;
const live = new EventSource("/api/inventory/stream"); // the server pushes a message whenever any room is held, booked, cancelled or changed
live.addEventListener("inventory", () => { clearTimeout(liveT); liveT = setTimeout(refreshAll, 500); });
live.addEventListener("hello", () => { if (hotelDlg.open) refreshAll(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && (hotelDlg.open || bookDlg.open)) refreshAll(); });
setInterval(() => { if (hotelDlg.open || bookDlg.open) refreshAll(); }, 60000); // safety net if the live connection is blocked
$("hotelBody").onclick = e => {
  const cb = e.target.closest("[data-cal]");
  if (cb) { const id = +cb.dataset.cal; if (calOpen.has(id)) { calOpen.delete(id); $("cal" + id).hidden = true; } else { calOpen.add(id); loadCal(id); } return; }
  const cell = e.target.closest("[data-day]"); if (cell) return setDates(cell.dataset.day);
  const b = e.target.closest("[data-book]"); if (!b) return;
  room = cur.rooms.find(r => r.id === +b.dataset.book); guests = 2; coupon = "";
  if (need(openBook)) openBook();
};
function need(next) { // login first, then verified mobile number
  if (!session) { openAuth(next); return false; }
  if (!session.phone_ok) { openPhone(next); return false; }
  return true;
}

// ---------- Booking: guests rule, coupon, price, payment ----------
function openBook() {
  const h = cur;
  $("bookBody").innerHTML = `<h3>${esc(room.name)} · ${esc(h.name)}</h3><p class="meta">${$("in").value} to ${$("out").value} · ${nights()} night(s) · <span class="live">● live</span> <span id="bLeft"></span></p>
  <label style="margin-top:10px">Guests<div class="step"><button type="button" data-g="-1" aria-label="Fewer guests">−</button><b id="gNum">${guests}</b><button type="button" data-g="1" aria-label="More guests">+</button></div></label><div class="note" id="gNote"></div>
  <div class="inline"><label>Coupon code<input id="cpn" maxlength="20" autocapitalize="characters" value="${esc(coupon)}"></label><button type="button" class="ghost" id="cpnApply">Apply</button></div>
  <div id="bSum" style="margin-top:10px"></div><p class="err" id="bErr"></p>
  <p class="meta">📍 ${esc(h.address)} · Check-in ${esc(h.checkin_time)}, check-out ${esc(h.checkout_time)}<br>By paying you accept the hotel policy shown on the hotel page.</p>
  <button class="primary wide" id="payBtn">Pay and book</button>`;
  bookDlg.showModal(); refreshQuote();
}
$("bookBody").onclick = e => {
  const g = e.target.closest("[data-g]");
  if (g) { guests = Math.min(10, Math.max(1, guests + +g.dataset.g)); $("gNum").textContent = guests; refreshQuote(); }
  if (e.target.id === "cpnApply") { coupon = $("cpn").value.trim().toUpperCase(); refreshQuote(); }
  if (e.target.id === "payBtn") pay();
};
async function refreshQuote(msg = "") {
  const id = ++qid, rooms = Math.ceil(guests / 3), extra = Math.max(0, guests - 2 * rooms);
  $("bErr").textContent = msg;
  $("gNote").textContent = guests <= 2 ? "2 guests per room are included in the price." : guests === 3 ? `The 3rd guest pays an extra ${inr(cur.extra_fee)} per night.`
    : `${rooms} rooms are needed for ${guests} guests (3 guests max per room).` + (extra ? ` ${extra} extra guest(s) pay ${inr(cur.extra_fee)} per night each.` : "");
  try {
    const q = await api("/api/quote", { room_type_id: room.id, check_in: $("in").value, check_out: $("out").value, coupon: coupon || undefined, guests });
    if (id !== qid) return;
    const s = q.nights > 1 ? "s" : "", rows = [[`${inr(q.price)} × ${q.nights} night${s}${q.rooms > 1 ? " × " + q.rooms + " rooms" : ""}`, inr(q.subtotal)]];
    if (q.discount) rows.push([`Coupon ${esc(q.coupon)}`, "−" + inr(q.discount)]);
    if (q.extra) rows.push([`Extra guest × ${q.extra_guests} × ${q.nights} night${s}`, inr(q.extra)]);
    rows.push(["Taxes (12%)", inr(q.tax)], ["<b>Total</b>", `<b>${inr(q.total)}</b>`]);
    $("bSum").innerHTML = rows.map(([a, b]) => `<div class="sum"><span>${a}</span><span>${b}</span></div>`).join("");
    $("bLeft").textContent = `${q.left} room(s) left`;
    const short = q.left < q.rooms; $("payBtn").disabled = short; // can't pay for rooms that are no longer there
    if (short) $("bErr").textContent = q.left ? `Only ${q.left} room(s) left, but ${q.rooms} are needed for ${guests} guests. Try fewer guests or other dates.` : "Sorry, these rooms were just sold out for your dates.";
  } catch (x) {
    if (id !== qid) return;
    if (coupon) { coupon = ""; $("cpn").value = ""; return refreshQuote(x.message); }
    $("bErr").textContent = x.message;
  }
}
async function pay() {
  const btn = $("payBtn"); btn.disabled = true; $("bErr").textContent = "";
  try {
    const o = await api("/api/bookings", { room_type_id: room.id, check_in: $("in").value, check_out: $("out").value, guests, coupon: coupon || undefined });
    if (o.demo) return done(o.booking_id);
    new Razorpay({ key: o.key, amount: o.total * 100, currency: "INR", name: "Yatra Stays", description: o.hotel, order_id: o.order_id, prefill: { name: session.name, contact: session.phone || "" }, theme: { color: "#2A7F7A" },
      handler: async p => { try { await api("/api/payments/verify", p); done(o.booking_id); } catch (x) { $("bErr").textContent = x.message; } } }).open();
  } catch (x) {
    if (x.data && x.data.need_phone) { session.phone_ok = false; save(); bookDlg.close(); openPhone(openBook); } else { await refreshAll(); $("bErr").textContent = x.message; }
  } finally { btn.disabled = false; }
}
function done(id) { bookDlg.close(); hotelDlg.close(); load(); showTrips(id); }

// ---------- Login and create account (OTP on mobile) ----------
const otpHtml = p => `<label>Mobile number<div class="inline"><input id="${p}Phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="10-digit mobile number" required><button type="button" class="ghost" id="${p}Send">Send OTP</button></div></label>
  <label>OTP (6 digits)<input id="${p}Code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="Enter the OTP" required></label><p class="meta" id="${p}Note"></p>`;
function wireOtp(p) {
  const btn = $(p + "Send");
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      const d = await api("/api/otp/send", { phone: $(p + "Phone").value });
      $(p + "Note").textContent = `OTP sent to ${d.phone}.` + (d.demo_otp ? ` Demo mode (SMS service not connected): your OTP is ${d.demo_otp}` : ""); $(p + "Code").focus();
      let s = 30; const t = setInterval(() => { if (s > 0) { btn.textContent = `Resend in ${s--}s`; } else { clearInterval(t); btn.textContent = "Resend OTP"; btn.disabled = false; } }, 1000);
    } catch (x) { $(p + "Note").textContent = x.message; btn.disabled = false; }
  };
}
$("regOtp").innerHTML = otpHtml("r"); $("phoneOtp").innerHTML = otpHtml("p"); wireOtp("r"); wireOtp("p");
function openAuth(next) { afterAuth = next || null; $("authErr").textContent = ""; authDlg.showModal(); }
const tab = reg => { $("loginForm").hidden = reg; $("regForm").hidden = !reg; $("tLogin").className = reg ? "" : "on"; $("tReg").className = reg ? "on" : ""; $("authErr").textContent = ""; };
$("tLogin").onclick = () => tab(false); $("tReg").onclick = () => tab(true);
function signedIn(d) {
  session = { token: d.token, name: d.name, role: d.role, phone_ok: d.phone_ok, phone: d.phone }; save();
  if (d.role !== "traveller") { location.href = "/dashboard.html"; return; }
  setUser(); authDlg.close(); const n = afterAuth; afterAuth = null; if (n && need(n)) n();
}
$("loginForm").onsubmit = async e => { e.preventDefault(); try { signedIn(await api("/api/login", { email: $("lEmail").value, password: $("lPass").value })); } catch (x) { $("authErr").textContent = x.message; } };
$("regForm").onsubmit = async e => {
  e.preventDefault();
  try { signedIn(await api("/api/register", { name: $("rName").value, email: $("rEmail").value, password: $("rPass").value, phone: $("rPhone").value, otp: $("rCode").value })); }
  catch (x) { $("authErr").textContent = x.message; }
};
function openPhone(next) { afterAuth = next || null; $("phoneErr").textContent = ""; phoneDlg.showModal(); }
$("phoneForm").onsubmit = async e => {
  e.preventDefault();
  try {
    await api("/api/phone/verify", { phone: $("pPhone").value, otp: $("pCode").value });
    session.phone_ok = true; save(); phoneDlg.close(); const n = afterAuth; afterAuth = null; if (n) n();
  } catch (x) { $("phoneErr").textContent = x.message; }
};

// ---------- My trips ----------
async function showTrips(newId) {
  tripsDlg.showModal(); $("tripsBody").innerHTML = '<p class="meta">Loading…</p>';
  try {
    const t = await api("/api/bookings/me");
    $("tripsBody").innerHTML = (newId ? `<p class="ok">🎉 Booking confirmed! Your booking ID is YS-${newId}. The hotel has been alerted.</p>` : "") + (t.map(b => `<div class="trip ${b.status === "cancelled" ? "cancelled" : ""}">
      <div class="row"><b>${esc(b.hotel)}</b><b>${inr(b.total)}</b></div>
      <small>${esc(b.room)}${b.rooms > 1 ? " × " + b.rooms + " rooms" : ""} · ${b.guests} guest(s) · ${b.check_in} to ${b.check_out} · YS-${b.id}${b.status === "cancelled" ? " · Cancelled" : ""}</small>
      <small>Booked on ${when(b.created_at)}</small>
      <small>📍 ${esc(b.hotel_address || b.city)} · Check-in ${esc(b.checkin_time)}, check-out ${esc(b.checkout_time)}</small>
      <div class="btns">${b.hotel_phone ? `<a class="ghost" href="tel:${esc(b.hotel_phone)}">📞 Call hotel</a>` : ""}${b.can_cancel ? `<button class="ghost" data-cancel="${b.id}">Cancel &amp; refund</button>` : ""}</div>
      ${b.can_review ? `<div class="stars" data-rate="${b.id}">Rate your stay: ${[1, 2, 3, 4, 5].map(n => `<button data-star="${n}" aria-label="${n} stars">★</button>`).join("")}</div>` : b.stars ? `<small>You rated ${b.stars}★</small>` : ""}</div>`).join("") || '<p class="meta">No bookings yet.</p>');
  } catch (x) { $("tripsBody").innerHTML = `<p class="err">${esc(x.message)}</p>`; }
}
$("tripsBody").onclick = async e => {
  try {
    const c = e.target.closest("[data-cancel]"), s = e.target.closest("[data-star]");
    if (c && confirm("Cancel this booking? You will be refunded.")) { await api(`/api/bookings/${c.dataset.cancel}/cancel`, {}); showTrips(); load(); }
    if (s) { await api(`/api/bookings/${s.closest("[data-rate]").dataset.rate}/review`, { stars: +s.dataset.star }); showTrips(); }
  } catch (x) { alert(x.message); }
};
let otpMode = "sms";
function applyOtpMode() { // when no SMS service is connected the site does not ask for an OTP
  if (otpMode !== "off") return;
  for (const p of ["r", "p"]) { $(p + "Send").hidden = true; $(p + "Code").required = false; $(p + "Code").closest("label").hidden = true; $(p + "Note").hidden = true; $(p + "Phone").closest(".inline").style.gridTemplateColumns = "1fr"; }
  phoneDlg.querySelector("h3").textContent = "Add your mobile number"; phoneDlg.querySelector("p.meta").textContent = "The hotel uses this number to contact you about your booking.";
  $("phoneForm").querySelector("button.primary").textContent = "Save number";
}
fetch("/api/config").then(r => r.json()).then(c => { otpMode = c.otp; applyOtpMode(); }).catch(() => {});
setUser(); load();
