const mongoose = require("mongoose");

const wishlistSchema = new mongoose.Schema(
  {
    ownerId: {
      type: String,
      required: true,
      trim: true,
    },
    clothId: {
      type: String,
      required: true,
    },
    name: String,
    price: Number,
    image: String,
  },
  { timestamps: true },
);

wishlistSchema.index({ ownerId: 1, clothId: 1 }, { unique: true });
wishlistSchema.index({ ownerId: 1, createdAt: -1 });

module.exports = mongoose.model("Wishlist", wishlistSchema);
