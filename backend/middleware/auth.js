const crypto = require("crypto");

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const getAdminUsername = () => {
  return String(
    process.env.ADMIN_USERNAME || process.env.ADMIN_EMAIL || "suviniadmin",
  )
    .trim()
    .toLowerCase();
};

const getAdminPassword = () => {
  if (process.env.ADMIN_PASSWORD) {
    return String(process.env.ADMIN_PASSWORD).trim();
  }

  // Fallback for local development only when ADMIN_PASSWORD is not configured.
  if (process.env.NODE_ENV === "production") {
    return "";
  }

  return "admin123";
};

const isAdminAuthConfigured = () => Boolean(getAdminPassword());

const getTokenSecret = () => {
  if (process.env.ADMIN_TOKEN_SECRET) {
    return String(process.env.ADMIN_TOKEN_SECRET);
  }

  // Derive a stable signing secret for serverless restarts when explicit secret is omitted.
  const seed = `${getAdminUsername()}:${getAdminPassword()}:${process.env.MONGODB_URI || "local-dev"}`;
  return crypto
    .createHash("sha256")
    .update(`suvini-admin-token:${seed}`)
    .digest("hex");
};

const safeEqual = (a, b) => {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) {
    return false;
  }

  return crypto.timingSafeEqual(bufA, bufB);
};

const signAdminToken = (username) => {
  const payload = {
    sub: String(username).trim().toLowerCase(),
    role: "admin",
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    "base64url",
  );
  const signature = crypto
    .createHmac("sha256", getTokenSecret())
    .update(encodedPayload)
    .digest("base64url");

  return {
    token: `${encodedPayload}.${signature}`,
    expiresAt: payload.exp,
  };
};

const verifyAdminToken = (token) => {
  if (!token || typeof token !== "string") {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }

  const [encodedPayload, signature] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getTokenSecret())
    .update(encodedPayload)
    .digest("base64url");

  if (!safeEqual(signature, expectedSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    );
    if (
      payload?.role !== "admin" ||
      typeof payload?.exp !== "number" ||
      payload.exp <= Date.now()
    ) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
};

const extractBearerToken = (req) => {
  const header = String(req.headers.authorization || "");
  if (!header.toLowerCase().startsWith("bearer ")) {
    return "";
  }

  return header.slice(7).trim();
};

const verifyAdminCredentials = (username, password) => {
  const expectedPassword = getAdminPassword();
  if (!expectedPassword) {
    return false;
  }

  const normalizedUser = String(username || "")
    .trim()
    .toLowerCase();
  const allowedUsers = new Set([getAdminUsername()]);
  if (process.env.ADMIN_EMAIL) {
    allowedUsers.add(String(process.env.ADMIN_EMAIL).trim().toLowerCase());
  }

  let userMatched = false;
  for (const candidate of allowedUsers) {
    if (safeEqual(normalizedUser, candidate)) {
      userMatched = true;
    }
  }

  const passwordMatched = safeEqual(String(password || "").trim(), expectedPassword);
  return userMatched && passwordMatched;
};

const requireAdmin = (req, res, next) => {
  if (!isAdminAuthConfigured()) {
    return res.status(503).json({
      message:
        "Admin authentication is not configured on the server. Set ADMIN_PASSWORD in environment variables.",
    });
  }

  const token = extractBearerToken(req);
  const payload = verifyAdminToken(token);
  if (!payload) {
    return res.status(401).json({ message: "Unauthorized. Admin login required." });
  }

  req.admin = payload;
  return next();
};

module.exports = {
  isAdminAuthConfigured,
  verifyAdminCredentials,
  signAdminToken,
  verifyAdminToken,
  extractBearerToken,
  requireAdmin,
};
