const cloudinary = require("cloudinary").v2;

const isCloudinaryConfigured = () =>
  Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET,
  );

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const uploadBufferToCloudinary = async (buffer, options = {}) => {
  if (!buffer) {
    throw new Error("No image buffer provided for Cloudinary upload");
  }

  if (!isCloudinaryConfigured()) {
    throw new Error("Cloudinary environment variables are missing");
  }

  const mimeType = options.mimeType || "image/jpeg";
  const dataUri = `data:${mimeType};base64,${buffer.toString("base64")}`;

  const result = await cloudinary.uploader.upload(dataUri, {
    folder: options.folder || "suvini",
    public_id: options.publicId,
    resource_type: "image",
  });

  return {
    secureUrl: result.secure_url,
    publicId: result.public_id,
  };
};

const createUploadSignature = ({ folder = "suvini/products" } = {}) => {
  if (!isCloudinaryConfigured()) {
    return null;
  }

  const timestamp = Math.round(Date.now() / 1000);
  const paramsToSign = { timestamp, folder };
  const signature = cloudinary.utils.api_sign_request(
    paramsToSign,
    process.env.CLOUDINARY_API_SECRET,
  );

  return {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    timestamp,
    folder,
    signature,
  };
};

const deleteFromCloudinary = async (publicId) => {
  if (!publicId || !isCloudinaryConfigured()) {
    return;
  }

  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  } catch (err) {
    console.error("Failed to delete Cloudinary image:", err.message);
  }
};

module.exports = {
  isCloudinaryConfigured,
  uploadBufferToCloudinary,
  createUploadSignature,
  deleteFromCloudinary,
};
