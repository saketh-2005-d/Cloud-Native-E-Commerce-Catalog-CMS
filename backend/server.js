const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const rateLimit = require("express-rate-limit");
const mongoose = require("mongoose");
const path = require("path");

require("dotenv").config();

// Routes
const authRoutes = require("./routes/auth");
const clothesRoutes = require("./routes/clothes");
const wishlistRoutes = require("./routes/wishlist");
const whatsappRoutes = require("./routes/whatsapp");

const app = express();
const PORT = process.env.PORT || 5000;
const IS_PRODUCTION = process.env.NODE_ENV === "production";

// Respect proxy headers (Vercel, Nginx, Render, etc.) for accurate client IPs in rate limiting.
app.set("trust proxy", 1);

// MongoDB Connection
const mongoUri = process.env.MONGODB_URI;
const mongooseConnectOptions = {
  serverSelectionTimeoutMS: 15000,
  connectTimeoutMS: 15000,
  socketTimeoutMS: 45000,
  family: 4,
  maxPoolSize: 10,
};

const getMongoCache = () => {
  if (!global.__suviniMongoCache) {
    global.__suviniMongoCache = { promise: null };
  }

  return global.__suviniMongoCache;
};

const ensureMongoConnection = async () => {
  if (!mongoUri) {
    return false;
  }

  if (mongoose.connection.readyState === 1) {
    return true;
  }

  const cache = getMongoCache();
  if (!cache.promise) {
    cache.promise = mongoose
      .connect(mongoUri, mongooseConnectOptions)
      .then(() => {
        console.log("✅ MongoDB connected");
        return true;
      })
      .catch((err) => {
        console.log("❌ MongoDB connection error:", err.message || err);
        if (err?.reason?.type) {
          console.log("❌ MongoDB topology error:", err.reason.type);
        }

        return false;
      })
      .finally(() => {
        cache.promise = null;
      });
  }

  return cache.promise;
};

if (mongoUri) {
  if (!mongoUri.startsWith("mongodb+srv://")) {
    console.log(
      "⚠️ Consider using Atlas mongodb+srv URI in production for better DNS routing.",
    );
  }

  ensureMongoConnection();
} else {
  console.log(
    "⚠️ MONGODB_URI is not set. Configure it in environment variables.",
  );
}

if (IS_PRODUCTION && !process.env.ADMIN_PASSWORD) {
  console.log(
    "⚠️ ADMIN_PASSWORD is not set. Admin login and protected write routes are disabled in production.",
  );
}

// CORS allowlist derived from CORS_ORIGINS env var
const parseAllowedOrigins = () => {
  const raw = String(process.env.CORS_ORIGINS || "").trim();
  const configured = raw
    ? raw
        .split(",")
        .map((origin) => origin.trim().replace(/\/+$/, ""))
        .filter(Boolean)
    : [];

  if (!IS_PRODUCTION) {
    configured.push(
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:4173",
      "http://127.0.0.1:4173",
    );
  }

  return new Set(configured);
};

const allowedOrigins = parseAllowedOrigins();
const allowAllOrigins = allowedOrigins.has("*");

const corsOptions = {
  origin: (origin, callback) => {
    // Allow non-browser requests (health checks, server-to-server, curl)
    if (!origin) {
      return callback(null, true);
    }

    const normalizedOrigin = origin.replace(/\/+$/, "");
    if (allowAllOrigins || allowedOrigins.size === 0 || allowedOrigins.has(normalizedOrigin)) {
      return callback(null, true);
    }

    return callback(new Error("Origin not allowed by CORS"));
  },
  methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Wishlist-Owner"],
  credentials: true,
};

// Security headers & response compression
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);
app.use(compression());
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// Rate limiters
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again shortly." },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: "Too many login attempts. Please wait a few minutes and try again.",
  },
});

const actionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please slow down." },
});

app.use(
  "/uploads",
  express.static(path.join(__dirname, "uploads"), {
    maxAge: "7d",
    etag: true,
  }),
);

// Fail fast for API routes that require DB when MongoDB is disconnected.
app.use("/api", apiLimiter, async (req, res, next) => {
  if (
    req.path === "/health" ||
    req.path.startsWith("/auth") ||
    req.path.startsWith("/whatsapp")
  ) {
    return next();
  }

  // Allow GET requests to degrade gracefully in route handlers.
  if (req.method === "GET") {
    return next();
  }

  // Allow clothes write routes to run local fallback storage when DB is down.
  if (req.path.startsWith("/clothes")) {
    return next();
  }

  if (mongoose.connection.readyState !== 1) {
    const reconnected = await ensureMongoConnection();
    if (reconnected) {
      return next();
    }

    return res.status(503).json({
      message:
        "Database not connected. Check MongoDB Atlas Network Access (IP whitelist) and MONGODB_URI in environment variables.",
    });
  }

  return next();
});

// Routes
app.use("/api/auth", authLimiter, authRoutes);
app.use("/api/clothes", clothesRoutes);
app.use("/api/wishlist", wishlistRoutes);
app.use("/api/whatsapp", actionLimiter, whatsappRoutes);

// Health check
app.get("/api/health", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    message: "Server is running",
    status: "OK",
    dbState: mongoose.connection.readyState,
    timestamp: new Date().toISOString(),
  });
});

app.get("/", (req, res) => {
  res.json({
    service: "Suvini Backend API",
    health: "/api/health",
  });
});

app.use((req, res) => {
  res.status(404).json({ message: "Route not found" });
});

// Error handler (including CORS and Multer errors)
app.use((err, req, res, _next) => {
  if (err && err.message === "Origin not allowed by CORS") {
    return res.status(403).json({ message: "Origin not allowed by CORS" });
  }

  if (err && err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      message: "Image file is too large. Please upload a smaller image.",
    });
  }

  if (err && err.status === 400) {
    return res.status(400).json({ message: err.message || "Invalid request" });
  }

  console.error("Unhandled API error:", err?.message || err);
  return res.status(500).json({ message: "Internal server error" });
});

// Only listen locally (not on Vercel)
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(
      `✅ Suvini Clothing Backend Server running on http://localhost:${PORT}`,
    );
  });
}

// Export for Vercel
module.exports = app;
