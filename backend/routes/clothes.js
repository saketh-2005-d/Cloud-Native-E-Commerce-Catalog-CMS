const express = require("express");
const multer = require("multer");
const { v4: uuidv4 } = require("uuid");
const mongoose = require("mongoose");
const fs = require("fs/promises");
const path = require("path");
const Cloth = require("../models/Cloth");
const { requireAdmin } = require("../middleware/auth");
const {
  uploadBufferToCloudinary,
  createUploadSignature,
  deleteFromCloudinary,
} = require("../utils/cloudinary");

const router = express.Router();
const CLOTHES_DATA_FILE = path.join(__dirname, "..", "data", "clothes.json");
const UPLOADS_DIR = path.join(__dirname, "..", "uploads");
const ALLOWED_STOCK_VALUES = new Set(["In Stock", "Low Stock", "Sold Out"]);
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);
let inMemoryClothes = [];

const isDbConnected = () => mongoose.connection.readyState === 1;

const toValidStock = (stockValue, fallback = "In Stock") => {
  const normalized = String(stockValue || "").trim();
  return ALLOWED_STOCK_VALUES.has(normalized) ? normalized : fallback;
};

const toValidOfferPrice = (offerPrice, referencePrice) => {
  const parsed = Number(offerPrice);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return undefined;
  }

  if (Number.isFinite(referencePrice) && parsed >= referencePrice) {
    return undefined;
  }

  return parsed;
};

const toValidImageUrl = (rawUrl) => {
  const url = String(rawUrl || "").trim();
  if (!url) {
    return "";
  }

  if (url.startsWith("https://") || url.startsWith("http://") || url.startsWith("/uploads/")) {
    return url;
  }

  return "";
};

const normalizeColorOptions = (colorValue) => {
  if (Array.isArray(colorValue)) {
    return Array.from(
      new Set(
        colorValue.map((color) => String(color || "").trim()).filter(Boolean),
      ),
    );
  }

  const raw = String(colorValue || "").trim();
  if (!raw) {
    return [];
  }

  return Array.from(
    new Set(
      raw
        .split(",")
        .map((color) => color.trim())
        .filter(Boolean),
    ),
  );
};

const escapeRegex = (value) =>
  String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const readLocalClothes = async () => {
  if (inMemoryClothes.length > 0) {
    return [...inMemoryClothes];
  }

  try {
    const raw = await fs.readFile(CLOTHES_DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const clothes = Array.isArray(parsed) ? parsed : [];
    inMemoryClothes = [...clothes];
    return clothes;
  } catch (err) {
    if (err.code === "ENOENT") {
      return [...inMemoryClothes];
    }

    throw err;
  }
};

const writeLocalClothes = async (
  clothes,
  { requirePersistentStorage = false } = {},
) => {
  inMemoryClothes = [...clothes];

  try {
    await fs.mkdir(path.dirname(CLOTHES_DATA_FILE), { recursive: true });
    await fs.writeFile(CLOTHES_DATA_FILE, JSON.stringify(clothes, null, 2));
  } catch (err) {
    if (err.code === "EROFS" || err.code === "EACCES") {
      if (requirePersistentStorage) {
        throw new Error(
          "Local storage is read-only. Changes cannot be saved permanently.",
        );
      }

      return;
    }

    throw err;
  }
};

const saveLocalImage = async (file) => {
  try {
    await fs.mkdir(UPLOADS_DIR, { recursive: true });
    const safeOriginalName = String(file.originalname || "image.jpg")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(-120);
    const fileName = `${Date.now()}-${uuidv4()}-${safeOriginalName}`;
    const filePath = path.join(UPLOADS_DIR, fileName);
    await fs.writeFile(filePath, file.buffer);
    return { secureUrl: `/uploads/${fileName}`, publicId: "" };
  } catch (err) {
    if (err.code === "EROFS" || err.code === "EACCES") {
      const mimeType = file.mimetype || "image/jpeg";
      return {
        secureUrl: `data:${mimeType};base64,${file.buffer.toString("base64")}`,
        publicId: "",
      };
    }

    throw err;
  }
};

const uploadImage = async (file) => {
  try {
    return await uploadBufferToCloudinary(file.buffer, {
      mimeType: file.mimetype,
      folder: "suvini/products",
      publicId: `cloth-${Date.now()}-${uuidv4()}`,
    });
  } catch {
    return saveLocalImage(file);
  }
};

const deleteLocalImage = async (imagePath) => {
  if (!imagePath || !String(imagePath).startsWith("/uploads/")) {
    return;
  }

  try {
    const fileName = path.basename(imagePath);
    await fs.unlink(path.join(UPLOADS_DIR, fileName));
  } catch {
    // Ignore missing local files.
  }
};

const toClientCloth = (clothDoc) => {
  const cloth =
    clothDoc && typeof clothDoc.toObject === "function"
      ? clothDoc.toObject()
      : { ...clothDoc };
  const id = cloth.id || cloth._id;
  return {
    ...cloth,
    id,
    _id: cloth._id || id,
    stock: toValidStock(cloth.stock),
    color: normalizeColorOptions(cloth.color),
  };
};

// Configure multer for file uploads (4 MB cap respects Vercel serverless payload limits)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIME_TYPES.has(String(file.mimetype || "").toLowerCase())) {
      return cb(null, true);
    }

    const err = new Error("Only JPEG, PNG, WebP, GIF, or AVIF images are allowed");
    err.status = 400;
    return cb(err);
  },
});

// POST signed Cloudinary upload parameters (admin only, bypasses serverless body limits)
router.post("/upload-signature", requireAdmin, (_req, res) => {
  res.set("Cache-Control", "no-store");
  const signaturePayload = createUploadSignature({ folder: "suvini/products" });
  if (!signaturePayload) {
    return res.json({ directUpload: false });
  }

  return res.json({
    directUpload: true,
    ...signaturePayload,
  });
});

// GET all clothes (supports optional ?search=&category=&page=&limit=)
router.get("/", async (req, res) => {
  try {
    const search = String(req.query.search || "").trim();
    const category = String(req.query.category || "").trim();
    const wantsPagination =
      req.query.page !== undefined ||
      req.query.limit !== undefined ||
      req.query.paginated === "true";
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 24),
    );

    res.set(
      "Cache-Control",
      "public, max-age=30, s-maxage=60, stale-while-revalidate=120",
    );

    if (!isDbConnected()) {
      let localClothes = await readLocalClothes();
      localClothes.sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime(),
      );

      if (category) {
        const lowerCat = category.toLowerCase();
        localClothes = localClothes.filter(
          (item) => String(item.category || "").trim().toLowerCase() === lowerCat,
        );
      }

      if (search) {
        const lowerSearch = search.toLowerCase();
        localClothes = localClothes.filter((item) =>
          String(item.name || "").toLowerCase().includes(lowerSearch),
        );
      }

      const normalized = localClothes.map(toClientCloth);
      if (wantsPagination) {
        const start = (page - 1) * limit;
        const items = normalized.slice(start, start + limit);
        return res.json({
          items,
          total: normalized.length,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(normalized.length / limit)),
        });
      }

      return res.json(normalized);
    }

    const filter = {};
    if (category) {
      filter.category = new RegExp(`^${escapeRegex(category)}$`, "i");
    }
    if (search) {
      filter.name = new RegExp(escapeRegex(search), "i");
    }

    if (wantsPagination) {
      const [clothes, total] = await Promise.all([
        Cloth.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Cloth.countDocuments(filter),
      ]);

      return res.json({
        items: clothes.map(toClientCloth),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      });
    }

    const clothes = await Cloth.find(filter).sort({ createdAt: -1 }).lean();
    return res.json(clothes.map(toClientCloth));
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Error fetching clothes", error: err.message });
  }
});

// GET single cloth by ID
router.get("/:id", async (req, res) => {
  try {
    res.set(
      "Cache-Control",
      "public, max-age=30, s-maxage=60, stale-while-revalidate=120",
    );

    if (!isDbConnected()) {
      const localClothes = await readLocalClothes();
      const cloth = localClothes.find(
        (item) => String(item.id || item._id) === String(req.params.id),
      );
      if (!cloth) {
        return res.status(404).json({ message: "Cloth not found" });
      }

      return res.json(toClientCloth(cloth));
    }

    const cloth = await Cloth.findById(req.params.id).lean();
    if (!cloth) {
      return res.status(404).json({ message: "Cloth not found" });
    }
    return res.json(toClientCloth(cloth));
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Error fetching cloth", error: err.message });
  }
});

// POST add new cloth (admin only)
router.post("/", requireAdmin, upload.single("image"), async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const {
      name,
      description,
      price,
      offerPrice,
      size,
      color,
      category,
      stock,
      imageUrl,
      imagePublicId,
    } = req.body;

    const directImageUrl = toValidImageUrl(imageUrl);
    if (!name || !price || (!req.file && !directImageUrl)) {
      return res
        .status(400)
        .json({ message: "Name, price, and image are required" });
    }

    const parsedPrice = Number(price);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      return res.status(400).json({ message: "Price must be a valid number" });
    }

    const parsedOfferPrice = toValidOfferPrice(offerPrice, parsedPrice);
    const uploadedImage = req.file
      ? await uploadImage(req.file)
      : {
          secureUrl: directImageUrl,
          publicId: String(imagePublicId || "").trim(),
        };

    const clothId = uuidv4();
    const basePayload = {
      _id: clothId,
      id: clothId,
      name: String(name).trim(),
      description: String(description || "").trim(),
      price: parsedPrice,
      offerPrice: parsedOfferPrice,
      size: String(size || "All Sizes").trim(),
      color: normalizeColorOptions(color),
      category: String(category || "Cotton").trim(),
      stock: toValidStock(stock),
      image: uploadedImage.secureUrl,
      imagePublicId: uploadedImage.publicId || undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (isDbConnected()) {
      const newCloth = new Cloth(basePayload);
      await newCloth.save();

      return res.status(201).json({
        message: "Cloth added successfully",
        cloth: toClientCloth(newCloth),
      });
    }

    const localClothes = await readLocalClothes();
    localClothes.push(basePayload);
    await writeLocalClothes(localClothes, { requirePersistentStorage: true });

    return res.status(201).json({
      message: "Cloth added successfully",
      cloth: toClientCloth(basePayload),
    });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Error adding cloth", error: err.message });
  }
});

// PUT update cloth (admin only)
router.put("/:id", requireAdmin, upload.single("image"), async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const {
      name,
      description,
      price,
      offerPrice,
      size,
      color,
      category,
      stock,
      imageUrl,
      imagePublicId,
    } = req.body;
    const directImageUrl = toValidImageUrl(imageUrl);

    if (isDbConnected()) {
      const cloth = await Cloth.findById(req.params.id);

      if (!cloth) {
        return res.status(404).json({ message: "Cloth not found" });
      }

      let targetPrice = Number(cloth.price || 0);

      if (name) cloth.name = String(name).trim();
      if (Object.prototype.hasOwnProperty.call(req.body, "description")) {
        cloth.description = String(description || "").trim();
      }
      if (price !== undefined && String(price).trim() !== "") {
        const parsedPrice = Number(price);
        if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
          return res
            .status(400)
            .json({ message: "Price must be a valid number" });
        }

        cloth.price = parsedPrice;
        targetPrice = parsedPrice;
      }

      if (Object.prototype.hasOwnProperty.call(req.body, "offerPrice")) {
        cloth.offerPrice = toValidOfferPrice(offerPrice, targetPrice);
      } else if (cloth.offerPrice && cloth.offerPrice >= targetPrice) {
        cloth.offerPrice = undefined;
      }

      if (Object.prototype.hasOwnProperty.call(req.body, "size") && size) {
        cloth.size = String(size).trim();
      }
      if (Object.prototype.hasOwnProperty.call(req.body, "color")) {
        cloth.color = normalizeColorOptions(color);
      }
      if (category) cloth.category = String(category).trim();
      if (stock) cloth.stock = toValidStock(stock, cloth.stock || "In Stock");

      if (req.file || directImageUrl) {
        const uploadedImage = req.file
          ? await uploadImage(req.file)
          : {
              secureUrl: directImageUrl,
              publicId: String(imagePublicId || "").trim(),
            };

        if (cloth.imagePublicId && cloth.imagePublicId !== uploadedImage.publicId) {
          await deleteFromCloudinary(cloth.imagePublicId);
        }
        if (cloth.image !== uploadedImage.secureUrl) {
          await deleteLocalImage(cloth.image);
        }

        cloth.image = uploadedImage.secureUrl;
        cloth.imagePublicId = uploadedImage.publicId || undefined;
      }

      await cloth.save();

      return res.json({
        message: "Cloth updated successfully",
        cloth: toClientCloth(cloth),
      });
    }

    const localClothes = await readLocalClothes();
    const index = localClothes.findIndex(
      (item) => String(item.id || item._id) === String(req.params.id),
    );

    if (index === -1) {
      return res.status(404).json({ message: "Cloth not found" });
    }

    const cloth = { ...localClothes[index] };
    let targetPrice = Number(cloth.price || 0);

    if (name) cloth.name = String(name).trim();
    if (Object.prototype.hasOwnProperty.call(req.body, "description")) {
      cloth.description = String(description || "").trim();
    }
    if (price !== undefined && String(price).trim() !== "") {
      const parsedPrice = Number(price);
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        return res
          .status(400)
          .json({ message: "Price must be a valid number" });
      }

      cloth.price = parsedPrice;
      targetPrice = parsedPrice;
    }

    if (Object.prototype.hasOwnProperty.call(req.body, "offerPrice")) {
      const parsedOfferPrice = toValidOfferPrice(offerPrice, targetPrice);
      cloth.offerPrice = parsedOfferPrice;
    } else if (cloth.offerPrice && cloth.offerPrice >= targetPrice) {
      delete cloth.offerPrice;
    }

    if (Object.prototype.hasOwnProperty.call(req.body, "size") && size) {
      cloth.size = String(size).trim();
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "color")) {
      cloth.color = normalizeColorOptions(color);
    }
    if (category) cloth.category = String(category).trim();
    if (stock) cloth.stock = toValidStock(stock, cloth.stock || "In Stock");

    if (req.file || directImageUrl) {
      const uploadedImage = req.file
        ? await uploadImage(req.file)
        : {
            secureUrl: directImageUrl,
            publicId: String(imagePublicId || "").trim(),
          };

      if (cloth.imagePublicId && cloth.imagePublicId !== uploadedImage.publicId) {
        await deleteFromCloudinary(cloth.imagePublicId);
      }
      if (cloth.image !== uploadedImage.secureUrl) {
        await deleteLocalImage(cloth.image);
      }

      cloth.image = uploadedImage.secureUrl;
      cloth.imagePublicId = uploadedImage.publicId || undefined;
    }

    cloth.updatedAt = new Date().toISOString();
    localClothes[index] = cloth;
    await writeLocalClothes(localClothes, { requirePersistentStorage: true });

    return res.json({
      message: "Cloth updated successfully",
      cloth: toClientCloth(localClothes[index]),
    });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Error updating cloth", error: err.message });
  }
});

// DELETE cloth (admin only)
router.delete("/:id", requireAdmin, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    if (isDbConnected()) {
      const cloth = await Cloth.findByIdAndDelete(req.params.id);

      if (!cloth) {
        return res.status(404).json({ message: "Cloth not found" });
      }

      if (cloth.imagePublicId) {
        await deleteFromCloudinary(cloth.imagePublicId);
      }
      await deleteLocalImage(cloth.image);

      const localClothes = await readLocalClothes();
      const filteredLocalClothes = localClothes.filter(
        (item) => String(item.id || item._id) !== String(req.params.id),
      );
      if (filteredLocalClothes.length !== localClothes.length) {
        await writeLocalClothes(filteredLocalClothes);
      }

      return res.json({
        message: "Cloth deleted successfully",
        cloth: toClientCloth(cloth),
      });
    }

    const localClothes = await readLocalClothes();
    const index = localClothes.findIndex(
      (item) => String(item.id || item._id) === String(req.params.id),
    );

    if (index === -1) {
      return res.status(404).json({ message: "Cloth not found" });
    }

    const [cloth] = localClothes.splice(index, 1);
    await deleteFromCloudinary(cloth.imagePublicId);
    await deleteLocalImage(cloth.image);
    await writeLocalClothes(localClothes, { requirePersistentStorage: true });

    return res.json({
      message: "Cloth deleted successfully",
      cloth: toClientCloth(cloth),
    });
  } catch (err) {
    if (String(err.message || "").includes("read-only")) {
      return res.status(503).json({
        message:
          "Delete failed: storage is read-only, so data is not permanent.",
        error: err.message,
      });
    }

    return res
      .status(500)
      .json({ message: "Error deleting cloth", error: err.message });
  }
});

module.exports = router;
