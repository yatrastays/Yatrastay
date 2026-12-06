// Live dashboard for hotel managers and the app owner
const when = t => new Date(t).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }); // shown in the device's local time
const $ = id => document.getElementById(id), inr = v => "₹" + Number(v).toLocaleString("en-IN");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const session = JSON.parse(localStorage.getItem("session") || "null");
if (!session || session.role === "traveller") location.href = "/";
const isAdmin = session.role === "admin";
$("who").textContent = `${session.name} (${isAdmin ? "App owner" : "Hotel"})`;
document.querySelectorAll(".adm").forEach(e => e.hidden = !isAdmin);
$("logout").onclick = () => { localStorage.removeItem("session"); location.href = "/"; };
const head = { Authorization: "Bearer " + session.token };
const api = async (url, method = "GET", body) => {
  const r = await fetch(url, { method, headers: { ...head, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { localStorage.removeItem("session"); location.href = "/"; }
  if (!r.ok) throw new Error(d.error || "Something went wrong.");
  return d;
};
const say = (t, bad) => { $("msg").textContent = t; $("msg").className = "msg" + (bad ? " bad" : ""); };
const toast = t => { $("toast").textContent = t; $("toast").classList.add("show"); setTimeout(() => $("toast").classList.remove("show"), 4000); };
const val = (root, f) => { const e = root.querySelector(`[data-f="${f}"]`); return e.type === "checkbox" ? e.checked : e.type === "number" ? Number(e.value) : e.value; };
const card = (l, v) => `<div class="stat"><small>${l}</small><b>${v}</b></div>`;
const photo = (u, e = "🏨") => u ? `<img src="${esc(u)}" alt="">` : e;

function renderStats(t) {
  $("stats").innerHTML = isAdmin
    ? card("Bookings", t.bookings) + card("Total booking value", inr(t.revenue)) + card("Your commission (10%)", inr(t.commission)) + card("Hotels", t.hotels) + card("Travellers", t.travellers)
    : card("Bookings", t.bookings) + card("Booking value", inr(t.revenue)) + card("Your payout (after 10% fee)", inr(t.payout)) + card("Rooms booked today", t.bookedToday) + card("Rooms left today", t.leftToday);
}
const roomRow = r => `<tr data-r="${r.id}"><td><div class="rph"><div class="ph">${photo(r.photo, "🛏️")}</div></div><label class="up">Photo<input type="file" accept="image/*" data-up="rooms/${r.id}" hidden></label></td>
  <td><input data-f="name" value="${esc(r.name)}" maxlength="50"></td><td><input data-f="price" type="number" min="1" value="${r.price}"></td><td><input data-f="rooms" type="number" min="1" value="${r.rooms}"></td>
  <td>${r.bookedToday}</td><td class="left ${r.leftToday ? "" : "zero"}">${r.leftToday}</td><td>${r.busiest30}/${r.rooms}<br><small>${r.upcoming} upcoming</small></td>
  <td><label><input data-f="active" type="checkbox" ${r.active ? "checked" : ""}> On sale</label></td><td><button class="primary" data-act="saveRoom">Save</button></td></tr>
  <tr class="cal"><td colspan="9"><div class="days">${r.next14.map(x => `<span class="day ${x.left < 1 ? "zero" : x.left <= 2 ? "low" : ""}" title="${x.date}: ${x.booked} booked, ${x.left} left"><small>${x.date.slice(8)}/${x.date.slice(5, 7)}</small><b>${x.left}</b></span>`).join("")}</div><small>Rooms left each night for the next 14 days (live)</small></td></tr>`;
function renderHotels(hotels) {
  $("hotels").innerHTML = hotels.map(h => `<section class="box" data-h="${h.id}">
  <div class="hhead"><div><div class="ph">${photo(h.photo)}</div><label class="up">Change hotel photo<input type="file" accept="image/*" data-up="hotels/${h.id}" hidden></label></div>
  <div class="fields"><input data-f="name" value="${esc(h.name)}" maxlength="80"><input data-f="city" value="${esc(h.city)}" maxlength="60"><input data-f="tags" value="${esc(h.tags)}" placeholder="Facilities, comma separated">
  <textarea class="wide" data-f="description" rows="2" placeholder="Description">${esc(h.description)}</textarea>
  <input class="wide" data-f="address" value="${esc(h.address)}" placeholder="Full hotel address" maxlength="200"><input data-f="phone" type="tel" value="${esc(h.phone)}" placeholder="Hotel phone">
  <label class="f">Check-in time<input data-f="checkin_time" type="time" value="${esc(h.checkin_time || "12:00")}"></label><label class="f">Check-out time<input data-f="checkout_time" type="time" value="${esc(h.checkout_time || "11:00")}"></label>
  <label class="f">Extra guest charge ₹/night<input data-f="extra_fee" type="number" min="0" value="${h.extra_fee ?? 500}"></label>
  <textarea class="wide" data-f="policy" rows="3" placeholder="Hotel policy shown to travellers (empty = standard policy)" maxlength="1500">${esc(h.policy)}</textarea>
  <label><input data-f="active" type="checkbox" ${h.active ? "checked" : ""}> Visible to travellers</label><button class="primary" data-act="saveHotel">Save hotel</button></div></div>
  <p><b>${h.bookedToday} of ${h.totalRooms} rooms booked today · <span class="left">${h.leftToday} left</span></b><br>
  <small>${h.bookings} bookings · ${inr(h.revenue)} total · avg ${inr(h.avgValue)} · ★ ${h.rating} (${h.reviews} reviews) · occupancy next 30 days ${h.occupancy}%</small>
  <span class="bar"><i style="width:${h.occupancy}%"></i></span></p>
  <div class="scroll"><table><thead><tr><th>Room</th><th>Name</th><th>Price/night ₹</th><th>Total rooms</th><th>Booked today</th><th>Left today</th><th>Busiest night (30 days)</th><th></th><th></th></tr></thead>
  <tbody>${h.rooms.map(roomRow).join("")}</tbody></table></div>
  <div class="fields" style="margin-top:10px" data-new><input data-f="name" placeholder="New room type, e.g. Suite"><input data-f="price" type="number" min="1" placeholder="Price ₹"><input data-f="rooms" type="number" min="1" placeholder="Rooms">
  <button class="ghost" data-act="addRoom">+ Add room type</button></div></section>`).join("") || '<p class="muted">No hotels yet. Add one below.</p>';
  $("cHotel").innerHTML = `<option value="">${isAdmin ? "All hotels" : "All my hotels"}</option>` + hotels.map(h => `<option value="${h.id}">${esc(h.name)}</option>`).join("");
}
const feedItem = (b, fresh) => `<div class="item${fresh ? " fresh" : ""}"><div class="${b.status === "cancelled" ? "cancelled" : ""}"><b>${esc(b.hotel)}</b> · ${esc(b.room)}, ${esc(b.city)}<br>
  <small>${esc(b.guest)}${b.guest_phone ? ` (<a href="tel:${esc(b.guest_phone)}">${esc(b.guest_phone)}</a>)` : ""} · ${b.guests} guest(s), ${b.rooms} room(s)${b.extra_charge ? " + extra guest" : ""} · ${b.check_in} to ${b.check_out} · ${b.id} · booked ${when(b.created_at)}${b.coupon ? " · coupon " + esc(b.coupon) : ""}</small></div>
  <div><b>${inr(b.total)}</b>${b.status === "paid" ? `<br><button class="ghost danger" data-cancel="${b.num}">Cancel & refund</button>` : `<br><small>Cancelled</small>`}</div></div>`;
function renderRest(d) {
  $("feed").innerHTML = d.recent.map(b => feedItem(b)).join("") || '<p class="muted">No bookings yet. New ones appear here instantly.</p>';
  $("coupons").innerHTML = `<table style="min-width:600px"><thead><tr><th>Code</th><th>Discount</th><th>Applies to</th><th>Used</th><th>Expires</th><th></th></tr></thead><tbody>` +
    (d.coupons.map(c => `<tr><td><b>${esc(c.code)}</b></td><td>${c.percent}%${c.max_discount ? ` (max ${inr(c.max_discount)})` : ""}${c.min_amount ? `<br><small>min ${inr(c.min_amount)}</small>` : ""}</td>
    <td>${c.hotel_id ? "One hotel" : c.owner_id ? "All my hotels" : "All hotels"}</td><td>${c.used}${c.max_uses ? "/" + c.max_uses : ""}</td><td>${c.expires || "No expiry"}</td>
    <td><button class="ghost" data-coupon="${c.id}" data-on="${c.active ? 0 : 1}">${c.active ? "Turn off" : "Turn on"}</button></td></tr>`).join("") || '<tr><td colspan="6" class="muted">No coupons yet.</td></tr>') + "</tbody></table>";
}
async function load(keepForms) {
  const d = await api("/api/manage/dashboard"); renderStats(d.totals);
  if (!keepForms) renderHotels(d.hotels);
  renderRest(d);
}

document.addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  try {
    if (t.dataset.act === "saveHotel") { const s = t.closest("[data-h]"); await api("/api/hotels/" + s.dataset.h, "PATCH", { name: val(s, "name"), city: val(s, "city"), tags: val(s, "tags"), description: val(s, "description"), address: val(s, "address"), phone: val(s, "phone"), checkin_time: val(s, "checkin_time"), checkout_time: val(s, "checkout_time"), extra_fee: val(s, "extra_fee"), policy: val(s, "policy"), active: val(s, "active") }); say("Hotel saved."); load(); }
    if (t.dataset.act === "saveRoom") { const r = t.closest("tr"); await api("/api/rooms/" + r.dataset.r, "PATCH", { name: val(r, "name"), price: val(r, "price"), rooms: val(r, "rooms"), active: val(r, "active") }); say("Room saved. New price applies to new bookings."); load(); }
    if (t.dataset.act === "addRoom") { const n = t.closest("[data-new]"); await api(`/api/hotels/${t.closest("[data-h]").dataset.h}/rooms`, "POST", { name: val(n, "name"), price: val(n, "price"), rooms: val(n, "rooms") }); say("Room type added."); load(); }
    if (t.dataset.cancel) { if (!confirm("Cancel this booking and refund the guest?")) return; await api(`/api/manage/bookings/${t.dataset.cancel}/cancel`, "POST", {}); say("Booking cancelled."); load(); }
    if (t.dataset.coupon) { await api("/api/coupons/" + t.dataset.coupon, "PATCH", { active: t.dataset.on === "1" }); load(); }
  } catch (x) { say(x.message, true); }
});

async function shrink(file) { // resize to max 1280px and compress before upload
  const img = await createImageBitmap(file), s = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, "image/jpeg", 0.82));
}
document.addEventListener("change", async e => {
  const f = e.target.closest("[data-up]"); if (!f || !f.files[0]) return;
  try {
    say("Uploading photo…");
    const r = await fetch(`/api/${f.dataset.up}/photo`, { method: "POST", headers: { ...head, "Content-Type": "image/jpeg" }, body: await shrink(f.files[0]) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error); say("Photo updated."); load();
  } catch (x) { say(x.message || "Could not upload that image.", true); }
});

$("couponForm").onsubmit = async e => {
  e.preventDefault();
  try {
    await api("/api/coupons", "POST", { code: $("cCode").value, percent: +$("cPct").value, max_discount: +$("cMax").value || 0, min_amount: +$("cMin").value || 0,
      max_uses: +$("cUses").value || 0, expires: $("cExp").value || null, hotel_id: $("cHotel").value ? +$("cHotel").value : null });
    $("couponForm").reset(); say("Coupon created."); load(true);
  } catch (x) { say(x.message, true); }
};
$("addForm").onsubmit = async e => {
  e.preventDefault();
  try {
    await api("/api/hotels", "POST", { name: $("hName").value, city: $("hCity").value, tags: $("hTags").value, description: $("hDesc").value, address: $("hAddr").value, phone: $("hPhone").value, checkin_time: $("hIn").value || "12:00", checkout_time: $("hOut").value || "11:00", extra_fee: $("hExtra").value === "" ? 500 : +$("hExtra").value, policy: $("hPolicy").value,
      room: { name: $("rName").value, price: +$("rPrice").value, rooms: +$("rCount").value }, owner_name: $("oName").value, owner_email: $("oEmail").value, owner_password: $("oPass").value });
    $("addForm").reset(); say("Hotel added. Upload its photos from the card above."); load();
  } catch (x) { say(x.message, true); }
};
$("csv").onclick = async () => {
  const r = await fetch("/api/manage/export.csv", { headers: head }); const a = document.createElement("a");
  a.href = URL.createObjectURL(await r.blob()); a.download = "bookings.csv"; a.click();
};

async function connect() {
  const { ticket } = await api("/api/stream-ticket", "POST", {});
  const es = new EventSource("/api/stream?ticket=" + ticket);
  es.addEventListener("hello", () => { $("live").textContent = "● Live"; $("live").className = "pill on"; });
  const live = (verb) => e => {
    const b = JSON.parse(e.data); toast(`${verb}: ${b.hotel}, ${inr(b.total)}`);
    load(document.activeElement && document.activeElement.matches("input,textarea,select")).catch(() => {}); // don't wipe what you're typing
  };
  es.addEventListener("booking", e => { live("New booking")(e); startSiren(JSON.parse(e.data)); }); es.addEventListener("cancel", live("Booking cancelled"));
  es.onerror = () => { es.close(); $("live").textContent = "○ Reconnecting…"; $("live").className = "pill"; setTimeout(() => connect().catch(() => {}), 3000); };
}
load().catch(x => say(x.message, true)); connect().catch(() => {});

// ---------- Alarm: loud siren when a booking is completed ----------
// Browsers only allow sound after a tap, so the manager taps "Turn alarm on" once when opening the dashboard.
let actx = null, siren = null, alarmOn = false, wake = null;
function startSiren(b, test) {
  if (!alarmOn || !actx) return;
  stopSiren();
  const o = actx.createOscillator(), g = actx.createGain(); o.type = "square"; g.gain.value = 0.5; o.frequency.value = 620; o.connect(g); g.connect(actx.destination); o.start();
  let hi = false; const t = setInterval(() => { hi = !hi; o.frequency.setValueAtTime(hi ? 980 : 620, actx.currentTime); }, 400);
  siren = { o, t, stop: setTimeout(stopSiren, test ? 1500 : 90000) };
  if (test) return;
  navigator.vibrate && navigator.vibrate([600, 200, 600, 200, 600]);
  $("alarmText").textContent = `${b.hotel} · ${b.room} · ${b.guests} guest(s), ${b.rooms} room(s) · ${b.check_in} to ${b.check_out} · ${inr(b.total)} · booked ${when(b.created_at)}`; $("alarmBox").hidden = false;
}
function stopSiren() { if (!siren) return; clearInterval(siren.t); clearTimeout(siren.stop); try { siren.o.stop(); } catch {} siren = null; $("alarmBox").hidden = true; }
$("alarmStop").onclick = stopSiren;
$("alarmBtn").onclick = async () => {
  alarmOn = !alarmOn;
  if (alarmOn) {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)(); await actx.resume(); startSiren(null, true); // short test sound
    try { wake = navigator.wakeLock && await navigator.wakeLock.request("screen"); } catch {} // keeps the phone screen on
  } else { stopSiren(); try { wake && wake.release(); } catch {} }
  $("alarmBtn").textContent = alarmOn ? "🔔 Alarm ON" : "🔕 Turn alarm on"; $("alarmBtn").className = "ghost " + (alarmOn ? "on" : "off");
};
document.addEventListener("visibilitychange", async () => { if (alarmOn && document.visibilityState === "visible") { try { wake = navigator.wakeLock && await navigator.wakeLock.request("screen"); } catch {} } });

// ---------- Live inventory: refresh the numbers when anyone holds, books, cancels or an unpaid hold expires ----------
let invT; const invStream = new EventSource("/api/inventory/stream");
invStream.addEventListener("inventory", () => { clearTimeout(invT); invT = setTimeout(() => { if (!document.activeElement.matches("input,textarea,select")) load().catch(() => {}); }, 1000); });
