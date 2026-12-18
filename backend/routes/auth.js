const express = require("express");
const {
  isAdminAuthConfigured,
  verifyAdminCredentials,
  signAdminToken,
  requireAdmin,
} = require("../middleware/auth");

const router = express.Router();

// POST /api/auth/admin-login
router.post("/admin-login", (req, res) => {
  res.set("Cache-Control", "no-store");

  if (!isAdminAuthConfigured()) {
    return res.status(503).json({
      message:
        "Admin login is disabled because ADMIN_PASSWORD is not set on the server.",
    });
  }

  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");

  if (!username || !password) {
    return res
      .status(400)
      .json({ message: "Username and password are required." });
  }

  if (!verifyAdminCredentials(username, password)) {
    return res.status(401).json({ message: "Invalid admin credentials." });
  }

  const { token, expiresAt } = signAdminToken(username);
  return res.json({
    token,
    expiresAt,
    username: username.toLowerCase(),
  });
});

// GET /api/auth/verify
router.get("/verify", requireAdmin, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    valid: true,
    username: req.admin.sub,
    expiresAt: req.admin.exp,
  });
});

module.exports = router;
