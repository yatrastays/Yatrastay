// Yatra Stays – traveller website
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = id => document.getElementById(id), inr = v => "₹" + Number(v).toLocaleString("en-IN");
let session = JSON.parse(localStorage.getItem("session") || "null"), mode = "login", current = null, list = [], cityLoaded = false, quote = null;
const api = async (url, body) => {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(session ? { Authorization: "Bearer " + session.token } : {}) }, body: body && JSON.stringify(body) });
  const d = await r.json();
  if (r.status === 401 && session) logout();
  if (!r.ok) throw new Error(d.error || "Something went wrong.");
  return d;
};
const d0 = new Date(), iso = x => x.toISOString().slice(0, 10);
$("in").value = $("in").min = iso(d0); d0.setDate(d0.getDate() + 2); $("out").value = iso(d0);
const nights = () => Math.round((new Date($("out").value) - new Date($("in").value)) / 864e5);

function setUser() { $("authBtn").textContent = session ? `Log out (${session.name})` : "Log in"; $("tripsBtn").hidden = !session; }
function logout() { session = null; localStorage.removeItem("session"); setUser(); }
$("authBtn").onclick = () => session ? logout() : openAuth();
function openAuth() { $("authErr").textContent = ""; authDlg.showModal(); }
$("switchAuth").onclick = e => {
  e.preventDefault(); mode = mode === "login" ? "register" : "login"; const reg = mode === "register";
  $("nameWrap").hidden = !reg; $("aName").required = reg; $("authTitle").textContent = $("authSubmit").textContent = reg ? "Create account" : "Log in";
  $("switchAuth").textContent = reg ? "Already have an account? Log in" : "New here? Create an account";
};
$("authForm").onsubmit = async e => {
  e.preventDefault();
  try {
    session = await api("/api/" + mode, { name: $("aName").value, email: $("aEmail").value, password: $("aPass").value });
    localStorage.setItem("session", JSON.stringify(session));
    if (session.role !== "traveller") { location.href = "/dashboard.html"; return; }
    setUser(); authDlg.close(); if (current) openBooking(current);
  } catch (x) { $("authErr").textContent = x.message; }
};

async function load() {
  if (nights() < 1) { $("list").innerHTML = '<p class="err">Check-out must be after check-in.</p>'; return; }
  const q = new URLSearchParams({ city: $("city").value, check_in: $("in").value, check_out: $("out").value });
  const { hotels, cities } = await api("/api/hotels?" + q);
  if (!cityLoaded) { cities.forEach(c => $("city").add(new Option(c, c))); cityLoaded = true; }
  list = hotels; const n = nights();
  $("list").innerHTML = hotels.map((h, i) => `<article class="hotel"><div class="thumb">${h.photo ? `<img src="${esc(h.photo)}" alt="${esc(h.name)}" loading="lazy">` : "🏨"}</div>
  <div><h3>${esc(h.name)}</h3><p class="meta">${esc(h.city)} · ★ ${h.rating} (${h.reviews} review${h.reviews === 1 ? "" : "s"})</p>
  ${h.description ? `<p class="meta">${esc(h.description)}</p>` : ""}${h.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}
  <p class="meta ${h.left > 0 && h.left <= 3 ? "low" : ""}">${h.left > 0 ? (h.left <= 3 ? `Only ${h.left} room${h.left > 1 ? "s" : ""} left` : `${h.left} rooms available`) : "Sold out for these dates"}</p></div>
  <div class="price"><div><small>from</small><b>${inr(h.from)}</b><small>per night · ${n} night${n > 1 ? "s" : ""}</small></div>
  <button class="primary" data-i="${i}" ${h.left > 0 ? "" : "disabled"}>Book now</button></div></article>`).join("") || '<p class="meta">No hotels found. Try “All cities”.</p>';
}
$("search").onsubmit = e => { e.preventDefault(); load().catch(x => $("list").innerHTML = `<p class="err">${esc(x.message)}</p>`); };
$("list").onclick = e => { const b = e.target.closest("button[data-i]"); if (!b) return; current = list[b.dataset.i]; session ? openBooking(current) : openAuth(); };

function openBooking(h) {
  $("bTitle").textContent = h.name; $("bookErr").textContent = ""; $("coupon").value = "";
  $("roomSel").innerHTML = h.rooms.map(r => `<option value="${r.id}" ${r.left < 1 ? "disabled" : ""}>${esc(r.name)} – ${inr(r.price)}/night (${r.left} left)</option>`).join("");
  const first = h.rooms.find(r => r.left > 0); if (first) $("roomSel").value = first.id;
  bookDlg.showModal(); refreshQuote();
}
async function refreshQuote() {
  const room = current.rooms.find(r => r.id == $("roomSel").value);
  $("rPhoto").hidden = !room?.photo; if (room?.photo) $("rPhoto").src = room.photo;
  $("bookErr").textContent = ""; quote = null;
  try {
    quote = await api("/api/quote", { room_type_id: +$("roomSel").value, check_in: $("in").value, check_out: $("out").value, coupon: $("coupon").value });
    const rows = [["Dates", `${$("in").value} to ${$("out").value}`], ["Guests", $("guests").value], [`${inr(quote.price)} × ${quote.nights} night${quote.nights > 1 ? "s" : ""}`, inr(quote.subtotal)]];
    if (quote.discount) rows.push([`Coupon ${esc(quote.coupon)}`, "− " + inr(quote.discount)]);
    rows.push(["Taxes (12%)", inr(quote.tax)], ["<b>Total</b>", `<b>${inr(quote.total)}</b>`]);
    $("bSum").innerHTML = rows.map(([a, b]) => `<div class="sum"><span>${a}</span><span>${b}</span></div>`).join("");
    if (quote.discount) $("bookErr").innerHTML = `<span class="ok">Coupon applied. You save ${inr(quote.discount)}.</span>`;
  } catch (x) { $("bookErr").textContent = x.message; if ($("coupon").value) { $("coupon").value = ""; setTimeout(refreshQuote, 1500); } }
}
$("roomSel").onchange = refreshQuote; $("applyBtn").onclick = refreshQuote;
$("payBtn").onclick = async () => {
  if (!quote) return; $("payBtn").disabled = true;
  try {
    const o = await api("/api/bookings", { room_type_id: +$("roomSel").value, check_in: $("in").value, check_out: $("out").value, guests: +$("guests").value, coupon: $("coupon").value });
    if (o.demo) { bookDlg.close(); return showTrips(o.booking_id); }
    new Razorpay({ key: o.key, amount: o.total * 100, currency: "INR", name: "Yatra Stays", description: o.hotel, order_id: o.order_id, prefill: { name: session.name }, theme: { color: "#2A7F7A" },
      handler: async p => { try { await api("/api/payments/verify", p); bookDlg.close(); showTrips(o.booking_id); } catch (x) { $("bookErr").textContent = x.message; } } }).open();
  } catch (x) { $("bookErr").textContent = x.message; } finally { $("payBtn").disabled = false; }
};

async function showTrips(newId) {
  try {
    const t = await api("/api/bookings/me"); $("tripErr").textContent = "";
    $("tripList").innerHTML = (newId ? `<p class="ok">Booked! Your booking ID is YS-${newId}.</p>` : "") + (t.map(b => `<div class="sum"><span><b>${esc(b.hotel)}</b> · ${esc(b.room)}<br>
      <small>${esc(b.city)}, ${b.check_in} to ${b.check_out}, ${b.guests} guest(s) · YS-${b.id}${b.status === "cancelled" ? " · <b>Cancelled</b>" : ""}</small>
      ${b.can_cancel ? `<br><button class="ghost small" data-cancel="${b.id}">Cancel (free)</button>` : ""}
      ${b.can_review ? `<br><select class="small" data-rate="${b.id}"><option value="">Rate your stay</option>${[5, 4, 3, 2, 1].map(n => `<option value="${n}">${"★".repeat(n)}</option>`).join("")}</select>` : ""}
      ${b.stars ? `<br><small>You rated ${"★".repeat(b.stars)}</small>` : ""}</span><span>${inr(b.total)}</span></div>`).join("") || '<p class="meta">No bookings yet.</p>');
    tripsDlg.showModal(); load();
  } catch (x) { alert(x.message); }
}
$("tripList").onclick = async e => {
  const b = e.target.closest("[data-cancel]"); if (!b || !confirm("Cancel this booking? You will be refunded in full.")) return;
  try { await api(`/api/bookings/${b.dataset.cancel}/cancel`, {}); showTrips(); } catch (x) { $("tripErr").textContent = x.message; }
};
$("tripList").onchange = async e => {
  const s = e.target.closest("[data-rate]"); if (!s || !s.value) return;
  try { await api(`/api/bookings/${s.dataset.rate}/review`, { stars: +s.value }); showTrips(); } catch (x) { $("tripErr").textContent = x.message; }
};
$("tripsBtn").onclick = () => showTrips();
setUser(); load();
