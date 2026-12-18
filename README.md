# Suvini Clothing

A full-stack storefront and admin management application for **Suvini Clothing** (sarees and ethnic wear). It pairs a React + Vite frontend with a hardened Node.js + Express backend backed by MongoDB and Cloudinary (with local JSON/filesystem fallbacks for development), featuring per-user wishlists, live catalog refresh, and order placement via WhatsApp and Email.

---

## Features

### Storefront
- **Product Catalog & Discovery**: Hero showcase, quick category strip (`Cotton`, `Pattu`, `Jamdhani`, `Fancy`, `Dresses`, plus custom admin-defined labels), New Arrivals section, live search by product name, category filtering, and incremental **Load More** pagination.
- **Live Catalog Refresh**: Visibility-aware polling (every 30s while the tab is open) and window-focus refresh keep product listings and pricing up to date automatically without WebSocket overhead.
- **Optimized Imagery**: Automatically applies Cloudinary transforms (`f_auto,q_auto,w_<width>,c_limit`) and native lazy loading (`loading="lazy"`, `decoding="async"`).
- **Per-User Wishlist & Checkout**: Wishlists are scoped per customer/device (`X-Wishlist-Owner` header + local fallback), with select-all support, automatic offer totals, and checkout via **WhatsApp** (`wa.me` deep link) or **Email**.
- **Optional Storefront Login**: Controlled via `VITE_WEBSITE_LOGIN_REQUIRED` (enabled by default; redirects unauthenticated visitors to `/login` with separate `Customer` and `Admin` tabs).

### Admin Panel (`/admin`)
- **Server-Verified Auth**: Admin credentials are validated on the backend (`POST /api/auth/admin-login`) using constant-time comparison and HMAC-SHA256 signed expiring Bearer tokens (24h TTL). No admin secrets are bundled into the frontend.
- **Direct-to-Cloudinary Signed Uploads**: Requests a short-lived signature from `POST /api/clothes/upload-signature` and uploads directly from the browser to Cloudinary (bypassing Vercel's 4.5 MB serverless payload limit), with automatic fallback to multipart uploads locally.
- **Full Product CRUD**: Manage names, pricing, optional offer pricing (with automatic discount preview), categories (predefined or custom), sizes, comma-separated colors, stock status (`In Stock`, `Low Stock`, `Sold Out`), and descriptions.

### Security & Traffic Hardening
- **Security Headers & Compression**: `helmet` (cross-origin resource policy enabled for images) and `compression` (gzip).
- **Rate Limiting**: Tiered `express-rate-limit` rules (120 req/min general API, 30 req/min WhatsApp endpoints, 15 login attempts / 15 min) with `trust proxy` enabled.
- **Strict CORS Allowlist**: Enforces `CORS_ORIGINS` in production while allowing localhost origins during development.
- **Database Optimization**: Indexed `Cloth` (`category`, `createdAt`) and `Wishlist` (unique `{ ownerId, clothId }`), `.lean()` queries, optional server-side pagination, and a single batched `$in` lookup for wishlist details (no N+1 queries).
- **HTTP Caching**: `Cache-Control: public, max-age=30, s-maxage=60, stale-while-revalidate=120` on public catalog `GET` endpoints; `no-store` on auth, wishlist, and admin mutation endpoints.
- **Resilient Fallbacks**: Caches the Mongoose connection for serverless deployments, falls back to local JSON/uploads when MongoDB or Cloudinary is disconnected in development, and restricts uploads to image MIME types.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 18, Vite 5, Vanilla CSS |
| **Backend** | Node.js, Express 4, Helmet, Compression, Express Rate Limit, Multer, CORS, UUID, dotenv |
| **Database** | MongoDB with Mongoose 7 (indexed schemas, `.lean()`, local JSON fallback) |
| **Media Storage** | Cloudinary v2 (signed direct browser uploads + local disk fallback) |
| **Deployment** | Vercel (monorepo or separate frontend/backend projects) |

---

## Project Structure

```text
Suvini/
├── backend/
│   ├── data/                  # Local fallback JSON data (gitignored)
│   ├── middleware/
│   │   └── auth.js            # HMAC-SHA256 admin token signing & requireAdmin middleware
│   ├── models/
│   │   ├── Cloth.js           # Cloth schema (with stock enum & indexes)
│   │   └── Wishlist.js        # Owner-scoped Wishlist schema (unique index)
│   ├── routes/
│   │   ├── auth.js            # Admin login & token verification
│   │   ├── clothes.js         # Product CRUD, pagination, signed upload & fallback logic
│   │   ├── whatsapp.js        # WhatsApp contact, order & inquiry link generators
│   │   └── wishlist.js        # Owner-scoped wishlist CRUD (batched $in details query)
│   ├── uploads/               # Local image upload fallback (gitignored)
│   ├── utils/
│   │   └── cloudinary.js      # Cloudinary upload, signature & delete helpers
│   ├── .env.example
│   ├── package.json
│   ├── server.js              # Express app, helmet, compression, CORS & rate limiting
│   └── vercel.json            # Vercel Node serverless config
├── frontend/
│   ├── src/
│   │   ├── assets/            # Brand logos and hero imagery
│   │   ├── App.jsx            # Storefront, login & admin panel
│   │   ├── main.jsx           # React entry point
│   │   └── styles.css         # Application styles
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── vercel.json            # Vercel SPA rewrite config
│   └── vite.config.js         # Vite config with /api proxy to localhost:5000
├── .env.example               # Combined backend + frontend reference env file
├── index.html                 # Standalone welcome page
├── setup.bat / setup.sh       # One-step dependency installers
├── start-windows.bat / start.sh # Install & launch both servers
└── vercel.json                # Combined root Vercel deployment config
```

---

## Prerequisites

- [Node.js](https://nodejs.org/) (v18+ recommended) and `npm`
- A **MongoDB** URI (MongoDB Atlas `mongodb+srv://...` recommended for production; optional for local clothes-only testing)
- A **Cloudinary** account (recommended for production image persistence and direct uploads)

---

## Getting Started (Local Development)

### Option 1: Quick-Start Scripts

**Windows:**
```bat
setup.bat          # Install backend & frontend dependencies
start-windows.bat  # Install deps, start both servers, and open the browser
```

**macOS / Linux:**
```bash
chmod +x setup.sh start.sh
./setup.sh         # Install backend & frontend dependencies
./start.sh         # Install deps, start both servers, and open the browser
```

### Option 2: Manual Setup

1. **Configure environment variables** by copying the example files:
   ```bash
   cp backend/.env.example backend/.env
   cp frontend/.env.example frontend/.env
   ```
   Set your `MONGODB_URI`, Cloudinary keys, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `ADMIN_TOKEN_SECRET` in `backend/.env`.

2. **Start the backend server** (default `http://localhost:5000`):
   ```bash
   cd backend
   npm install
   npm run dev   # or: npm start
   ```

3. **Start the frontend dev server** (default `http://localhost:5173`):
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   The Vite dev server automatically proxies `/api` requests to `http://localhost:5000`.

4. **Open in browser:**
   - Storefront: `http://localhost:5173`
   - Login (Customer / Admin): `http://localhost:5173/login`
   - Admin Panel: `http://localhost:5173/admin`

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Description | Default / Example |
| --- | --- | --- |
| `PORT` | Port for local Express server | `5000` |
| `NODE_ENV` | Environment mode (`development` / `production`) | `development` |
| `MONGODB_URI` | MongoDB connection string | *(required for DB persistence & wishlist)* |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name | *(required for direct uploads)* |
| `CLOUDINARY_API_KEY` | Cloudinary API key | *(required for direct uploads)* |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret | *(required for direct uploads)* |
| `WHATSAPP_NUMBER` | Store WhatsApp number (digits, without `+`) | `7349757596` |
| `APP_BASE_URL` | Public backend URL for absolute image links in WhatsApp messages | `https://your-backend-domain.vercel.app` |
| `CORS_ORIGINS` | Comma-separated allowed browser origins | `http://localhost:5173,https://your-frontend-domain.vercel.app` |
| `ADMIN_USERNAME` | Admin login username (also checks `ADMIN_EMAIL`) | `suviniadmin` |
| `ADMIN_PASSWORD` | Admin login password (**required in production**) | *(set a strong password)* |
| `ADMIN_TOKEN_SECRET` | Secret used to sign admin session tokens | *(set a long random string)* |

### Frontend (`frontend/.env`)

| Variable | Description | Default / Example |
| --- | --- | --- |
| `VITE_API_BASE_URL` | Backend API base URL (`/api` is appended automatically if omitted) | `https://your-backend-domain.vercel.app/api` |
| `VITE_WEBSITE_LOGIN_REQUIRED` | Require storefront login gate (`true`/`false`) | `true` |
| `VITE_ORDER_EMAIL` | Destination email for email orders | `orders@suviniclothing.com` |
| `VITE_WHATSAPP_NUMBER` | WhatsApp number for client-side fallback links | `7349757596` |

---

## API Reference

Base URL: `http://localhost:5000` (local) or `<your-backend-url>` (production).

### Health & Root
| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/` | Returns service metadata and health endpoint path |
| `GET` | `/api/health` | Returns server status, `dbState`, and timestamp |

### Auth (`/api/auth`) — rate limited (15 req / 15 min)
| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/auth/admin-login` | Validates `{ username, password }` and returns `{ token, expiresAt, username }` |
| `GET` | `/api/auth/verify` | Verifies `Authorization: Bearer <token>` |

### Clothes (`/api/clothes`)
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/clothes` | Public | List products (supports `?search=&category=&page=&limit=`) |
| `GET` | `/api/clothes/:id` | Public | Get a single product by ID |
| `POST` | `/api/clothes/upload-signature` | Admin | Returns signed parameters for direct-to-Cloudinary uploads |
| `POST` | `/api/clothes` | Admin | Create a product (`multipart/form-data` with `image` or direct `imageUrl`/`imagePublicId`) |
| `PUT` | `/api/clothes/:id` | Admin | Update a product |
| `DELETE` | `/api/clothes/:id` | Admin | Delete a product and clean up its associated image |

### Wishlist (`/api/wishlist`)
All endpoints require `X-Wishlist-Owner` header (or `ownerId` query/body param) to isolate each user's wishlist.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/wishlist` | List wishlist entries for the owner |
| `GET` | `/api/wishlist/details/all` | List wishlist entries joined with product details (single `$in` query) |
| `POST` | `/api/wishlist` | Add a product (`{ "clothId": "<id>" }`) |
| `DELETE` | `/api/wishlist/:id` | Remove entry by wishlist document ID |
| `DELETE` | `/api/wishlist/cloth/:clothId` | Remove entry by product ID |

### WhatsApp (`/api/whatsapp`) — rate limited (30 req / min)
| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/whatsapp/contact` | Returns configured WhatsApp number and `wa.me` link |
| `POST` | `/api/whatsapp/send-order` | Generates a formatted WhatsApp order link |
| `POST` | `/api/whatsapp/send-inquiry` | Generates a formatted WhatsApp inquiry link |

---

## Available Scripts

**Backend (`cd backend`):**
- `npm start` — Run server with Node (`node server.js`)
- `npm run dev` — Run server with auto-reload (`nodemon server.js`)

**Frontend (`cd frontend`):**
- `npm run dev` — Start Vite development server on port `5173`
- `npm run build` — Build production bundle to `frontend/dist`
- `npm run preview` — Preview production build locally on port `4173`

---

## Deployment (Vercel)

1. **Backend (`backend/`)**
   - Deploy using `backend/vercel.json` (`@vercel/node`).
   - Set `NODE_ENV=production`, `MONGODB_URI`, Cloudinary variables, `CORS_ORIGINS`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `ADMIN_TOKEN_SECRET`.
2. **Frontend (`frontend/`)**
   - Deploy using `frontend/vercel.json` (SPA rewrite).
   - Set `VITE_API_BASE_URL` to your deployed backend URL (e.g., `https://your-backend.vercel.app/api`).
3. **Single Combined Deployment**
   - Alternatively, deploy from the repository root using `vercel.json`.

> **Note:** On Vercel, rate limits run per serverless instance. For very high traffic (thousands of concurrent requests), add a shared store (e.g., Upstash Redis) for rate limiting and caching, or deploy the backend on a persistent Node host with WebSockets/SSE if you need sub-second push updates.

---

## License

ISC (as declared in `backend/package.json`).
