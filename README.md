# Yatra Stays – Hotel booking website

Node.js + Express backend, SQLite database, login with hashed passwords (JWT), and Razorpay payments.

## Run it
1. Install Node.js 18 or newer.
2. In this folder run: `npm install`
3. Copy `.env.example` to `.env` and set `JWT_SECRET`.
4. Run `npm start` and open http://localhost:3000

Without Razorpay keys the site runs in **demo mode**: bookings are confirmed without payment.
To take real payments, add `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` from your Razorpay dashboard (use test keys first).

## What's included
- Sign up / log in (passwords hashed with bcrypt)
- Hotels stored in `yatra.db` (9 sample hotels seeded on first run), with room availability per date
- Price and tax calculated on the server, so users can't change it
- Razorpay order + signature verification before a booking is marked paid
- "My bookings" page per user

## API
POST /api/register, POST /api/login, GET /api/hotels?city=&check_in=&check_out=,
POST /api/bookings, POST /api/payments/verify, GET /api/bookings/me

## Hosting
Works on Render, Railway or any VPS. Use a persistent disk for `yatra.db`.

## Real-time dashboards (new)
Open http://localhost:3000, log in with one of these accounts and you are taken to the dashboard:

| Who | Email | Password |
|---|---|---|
| App owner | admin@yatra.com | admin123 |
| Hotel manager | hotel1@yatra.com ... hotel9@yatra.com | hotel123 |

Change the admin login in `.env` (ADMIN_EMAIL, ADMIN_PASSWORD) **before the first run**, and change all demo passwords before going live.

- Every paid booking is pushed instantly (Server-Sent Events) to the app owner and to that hotel's manager only.
- Hotel performance: bookings, booking value, average booking, occupancy for the next 30 days, rating.
- The app owner also sees commission (10%, set `COMMISSION` in server.js) and can add hotels with a manager login.
- Database file is now `yatra-v2.db` (the old `yatra.db` is no longer used).

To test: open the dashboard in one browser tab, then book a hotel as a traveller in another tab.

## Security (added)
- Helmet security headers and a Content Security Policy; login/register limited to 10 tries per 15 min, bookings to 30 per hour, all API calls to 300 per 15 min.
- With `NODE_ENV=production` the server will not start unless `JWT_SECRET` (32+ chars) and `ADMIN_PASSWORD` (10+ chars) are set, and demo hotels/logins are NOT created. Add real hotels from the owner dashboard.
- The demo logins listed above (`admin123`, `hotel123`) exist only outside production. Never use them live.
- Passwords need 8+ characters; inputs are validated; staff logins expire after 8 hours; the live feed uses one-time tickets instead of putting your login token in a URL.
- `ALLOWED_ORIGIN` lists the only websites allowed to embed or call the server.
- Keep `.env` private and back up `yatra-v2.db`.

## Hotel management features (new)
Hotel managers and the app owner log in at `/` and are taken to the dashboard.
- **Rates:** change the price of any room type at any time. New bookings use the new rate; old bookings keep their price.
- **Rooms:** add room types (Standard, Deluxe, ...) with their own price, room count and photo; see rooms booked and left tonight and for the next days.
- **Photos:** upload a hotel photo and a photo for each room type (JPG, PNG or WebP).
- **Add hotels:** managers add new hotels themselves; the app owner can add hotels for any manager.
- **Coupons:** create percent-off codes (optional max discount, minimum spend, expiry, usage limit, one hotel or all hotels). Travellers enter the code before paying.
- **Extras:** pause a hotel, cancel a booking, traveller reviews update the rating, and CSV export of bookings.
- This version uses a new database file, `yatra-v3.db`, created automatically on first run (older `.db` files are not used).

## Mobile, OTP, guest rules, hotel policy and alarm (latest)
- **Mobile friendly:** the traveller site and the dashboard are built for phones (bottom sheets, big buttons, call and map buttons).
- **Login vs account:** login asks only for email and password. The name, mobile number and OTP are asked when creating the account. Older accounts verify their mobile once, the first time they book.
- **OTP:** 6-digit code by SMS, valid 5 minutes, 30 seconds between resends, 5 wrong tries allowed. Set `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_FROM` in `.env` to send real SMS. Without them the site runs in demo mode and shows the OTP on screen (this never happens when `NODE_ENV=production`; there the OTP needs SMS).
  In India, commercial SMS needs DLT registration with your SMS provider. Twilio, MSG91 or Fast2SMS can all be used; ask your provider.
- **Guests:** 2 guests per room are included. A 3rd guest pays the hotel's extra guest charge per night (the hotel sets it, default ₹500). 4 guests need 2 rooms (max 3 guests per room); 5 guests = 2 rooms + 1 extra guest, and so on. The server calculates this, so it cannot be changed from the browser.
- **Hotel details:** each hotel has an address, phone, check-in/check-out time and a policy. Travellers see them on the hotel page, in the booking screen and in My trips (with Call and Map buttons). If the policy is empty a standard policy is shown. Managers edit all of this from the dashboard.
- **Alarm:** open the dashboard and tap "Turn alarm on" once (browsers need a tap before they allow sound). When a booking is completed a loud siren plays with a red full-screen alert and vibration until the manager taps "Stop alarm". The screen is kept awake, but the dashboard page must stay open. The hotel phone also gets an SMS when SMS is set up.

## Live room inventory (latest)
- **One source of truth:** rooms left is never stored as a separate number. It is always calculated from the hotel's room count minus the real bookings, night by night, so it cannot drift or mismatch.
- **Live for customers:** every open customer page is connected to `/api/inventory/stream`. When any room is held, booked, cancelled, released or changed by the hotel, all open pages refresh instantly (with a 60-second safety refresh).
- **Customers check directly:** each room has an "Availability" calendar showing rooms left per night for 30 days (tap a date to set check-in), and the booking screen shows "N rooms left" live. Pay is blocked if the rooms are no longer enough.
- **No double booking:** the check and the reservation happen in one locked database step. A booking holds its rooms for 15 minutes while the guest pays; unpaid holds are released automatically and everyone is told.
- **Late payment safety:** if a guest pays after the 15-minute hold and the rooms were sold meanwhile, the payment is refunded automatically.
- **Hotels:** the dashboard shows a 14-day rooms-left strip for every room type and refreshes live. Lowering the room count below what is already booked is refused.
- Run **one** server instance with SQLite (the default). For several servers, move to a shared database such as PostgreSQL.

## Booking time and date (fixed)
- The database keeps times in UTC (the standard way). Earlier they were shown without conversion, so they looked 5 hours 30 minutes behind India time. Times are now marked as UTC and every device shows them in its own local time, for example "7 Dec 2026, 12:00 am". Old bookings fix themselves because their stored values were already correct.
- "Today" (check-in not in the past, free-cancellation days, "rooms left today", reviews after check-out) now follows the hotels' time zone, `HOTEL_TZ` (default `Asia/Kolkata`), not UTC. Before this, between 12:00 am and 5:30 am India time the server still thought it was yesterday.
- The booking time is shown in My trips, on the dashboard's live bookings list and on the alarm screen. The CSV export uses India time.
