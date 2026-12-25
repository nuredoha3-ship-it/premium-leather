# Premium Leather — Cloudflare Edition

এটি Premium Leather-এর একটি Cloudflare Workers + D1 ভিত্তিক full-stack starter। এতে storefront, product catalog, cart, COD checkout, admin login, product CRUD, order status, dashboard summary এবং landing-page record management রয়েছে।

## গুরুত্বপূর্ণ বাস্তবতা
- এই প্রজেক্টে storefront, admin এবং API একই Cloudflare Worker-এ চলে।
- Cloudflare D1 database তৈরি করে `wrangler.toml`-এ database ID বসাতে হবে।
- `SESSION_SECRET` এবং `SETUP_KEY` অবশ্যই গোপন রাখতে হবে।
- bKash/Nagad, courier (Steadfast/Pathao/RedX), Meta/TikTok/GA4 এখনো বাস্তব API/অ্যাকাউন্ট credentials ছাড়া সক্রিয় নয়। UI/API integration point পরবর্তী ধাপে যুক্ত করতে হবে।
- Image upload এখানে নেই; পণ্যের ছবির জন্য public image URL দিতে হয়।
- Landing page data create/list হয়; public custom landing page renderer পরবর্তী ধাপে সম্পূর্ণ করতে হবে।
- এটি production launch-এর আগে security review, rate limiting, privacy/terms, backups, order notification এবং API integration চায়।

## Deploy (একবারের টেকনিক্যাল সেটআপ)
1. Node.js/npm-সহ কম্পিউটার বা GitHub + Cloudflare build workflow প্রয়োজন। শুধু Cloudflare dashboard-এর static ZIP upload দিয়ে Worker + D1 deploy হয় না।
2. `npm install`
3. `npx wrangler login`
4. `npm run db:create` — output থেকে database ID কপি করে `wrangler.toml`-এ `REPLACE_WITH_D1_DATABASE_ID` বদলান।
5. `npm run db:migrate`
6. `npx wrangler secret put SESSION_SECRET` — লম্বা random secret দিন।
7. `npx wrangler secret put SETUP_KEY` — আলাদা লম্বা random setup key দিন।
8. `npm run deploy`
9. Admin তৈরি করতে (একবারই) POST `/api/setup`-এ JSON `{ "email":"আপনার ইমেইল", "password":"কমপক্ষে ১০ অক্ষর" }` পাঠান এবং `x-setup-key` header-এ SETUP_KEY দিন। তারপর `/admin.html` থেকে login করুন।

## API overview
- `GET /api/health`
- `GET /api/products`
- `POST /api/checkout` (COD)
- `POST /api/login`, `POST /api/logout`
- Admin: `/api/admin/products`, `/api/admin/orders`, `/api/admin/stats`, `/api/admin/landing-pages`

## ফ্রি সীমা
Cloudflare free plan-এর request, storage, D1 query এবং Worker limits পরিবর্তিত হতে পারে। Live করার আগে Cloudflare-এর বর্তমান limits যাচাই করুন।
