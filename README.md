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
