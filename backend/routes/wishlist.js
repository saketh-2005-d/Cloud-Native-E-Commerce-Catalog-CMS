const express = require("express");
const mongoose = require("mongoose");
const Wishlist = require("../models/Wishlist");
const Cloth = require("../models/Cloth");

const router = express.Router();

const getOwnerId = (req) => {
  const raw =
    req.headers["x-wishlist-owner"] ||
    req.query?.ownerId ||
    req.body?.ownerId ||
    "";
  const sanitized = String(raw)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:@-]/g, "")
    .slice(0, 128);
  return sanitized;
};

const toClientCloth = (clothDoc) => {
  if (!clothDoc) {
    return null;
  }

  const cloth =
    typeof clothDoc.toObject === "function" ? clothDoc.toObject() : clothDoc;
  return { ...cloth, id: cloth.id || cloth._id };
};

// GET wishlist items for the requesting owner
router.get("/", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const ownerId = getOwnerId(req);
    if (!ownerId) {
      return res
        .status(400)
        .json({ message: "Missing X-Wishlist-Owner header or ownerId" });
    }

    if (mongoose.connection.readyState !== 1) {
      return res.json([]);
    }

    const wishlist = await Wishlist.find({ ownerId })
      .sort({ createdAt: -1 })
      .lean();
    return res.json(wishlist);
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Error fetching wishlist", error: err.message });
  }
});

// GET wishlist items with full cloth details (single batched $in query — no N+1)
router.get("/details/all", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const ownerId = getOwnerId(req);
    if (!ownerId) {
      return res
        .status(400)
        .json({ message: "Missing X-Wishlist-Owner header or ownerId" });
    }

    if (mongoose.connection.readyState !== 1) {
      return res.json([]);
    }

    const wishlist = await Wishlist.find({ ownerId })
      .sort({ createdAt: -1 })
      .lean();

    if (wishlist.length === 0) {
      return res.json([]);
    }

    const clothIds = Array.from(new Set(wishlist.map((item) => item.clothId)));
    const clothes = await Cloth.find({ _id: { $in: clothIds } }).lean();
    const clothMap = new Map(
      clothes.map((cloth) => [String(cloth._id), toClientCloth(cloth)]),
    );

    const wishlistWithDetails = wishlist.map((item) => ({
      ...item,
      clothDetails: clothMap.get(String(item.clothId)) || null,
    }));

    return res.json(wishlistWithDetails);
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Error fetching wishlist details", error: err.message });
  }
});

// POST add to wishlist for the requesting owner
router.post("/", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const ownerId = getOwnerId(req);
    if (!ownerId) {
      return res
        .status(400)
        .json({ message: "Missing X-Wishlist-Owner header or ownerId" });
    }

    const { clothId } = req.body;
    if (!clothId) {
      return res.status(400).json({ message: "Cloth ID is required" });
    }

    const cloth = await Cloth.findById(clothId).lean();
    if (!cloth) {
      return res.status(404).json({ message: "Cloth not found" });
    }

    const existing = await Wishlist.findOne({ ownerId, clothId }).lean();
    if (existing) {
      return res.status(400).json({ message: "Already in wishlist" });
    }

    const wishlistItem = new Wishlist({
      ownerId,
      clothId,
      name: cloth.name,
      price: cloth.price,
      image: cloth.image,
    });

    await wishlistItem.save();

    return res
      .status(201)
      .json({ message: "Added to wishlist", wishlistItem });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(400).json({ message: "Already in wishlist" });
    }

    return res
      .status(500)
      .json({ message: "Error adding to wishlist", error: err.message });
  }
});

// DELETE from wishlist by item ID (scoped to ownerId)
router.delete("/:id", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const ownerId = getOwnerId(req);
    if (!ownerId) {
      return res
        .status(400)
        .json({ message: "Missing X-Wishlist-Owner header or ownerId" });
    }

    const item = await Wishlist.findOneAndDelete({
      _id: req.params.id,
      ownerId,
    });

    if (!item) {
      return res.status(404).json({ message: "Wishlist item not found" });
    }

    return res.json({ message: "Removed from wishlist", item });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Error removing from wishlist", error: err.message });
  }
});

// DELETE from wishlist by clothId (scoped to ownerId)
router.delete("/cloth/:clothId", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const ownerId = getOwnerId(req);
    if (!ownerId) {
      return res
        .status(400)
        .json({ message: "Missing X-Wishlist-Owner header or ownerId" });
    }

    const item = await Wishlist.findOneAndDelete({
      ownerId,
      clothId: req.params.clothId,
    });

    if (!item) {
      return res.status(404).json({ message: "Cloth not found in wishlist" });
    }

    return res.json({ message: "Removed from wishlist", item });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Error removing from wishlist", error: err.message });
  }
});

module.exports = router;
