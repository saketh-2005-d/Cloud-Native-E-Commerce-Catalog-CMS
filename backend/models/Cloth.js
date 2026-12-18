const mongoose = require("mongoose");

const clothSchema = new mongoose.Schema(
  {
    _id: String,
    name: {
      type: String,
      required: true,
      trim: true,
    },
    price: {
      type: Number,
      required: true,
    },
    offerPrice: Number,
    category: {
      type: String,
      trim: true,
      default: "Cotton",
    },
    color: {
      type: [String],
      default: [],
    },
    size: String,
    stock: {
      type: String,
      enum: ["In Stock", "Low Stock", "Sold Out"],
      default: "In Stock",
    },
    description: String,
    image: String,
    imagePublicId: String,
  },
  { timestamps: true },
);

clothSchema.index({ category: 1 });
clothSchema.index({ createdAt: -1 });

module.exports = mongoose.model("Cloth", clothSchema);
