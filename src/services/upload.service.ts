import { createHash } from "node:crypto";
import { env } from "../config/env.js";
import { AppError } from "../utils/app-error.js";

const fileSignatures: Record<string, (buffer: Buffer) => boolean> = {
  "application/pdf": (buffer) => buffer.subarray(0, 5).toString("ascii") === "%PDF-",
  "image/jpeg": (buffer) => buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  "image/png": (buffer) => buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/webp": (buffer) => buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP",
};

function safeFileName(filename: string) {
  return filename
    .normalize("NFKC")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_{2,}/g, "_")
    .slice(0, 180);
}

export class UploadService {
  prepareSingleFile(file?: Express.Multer.File) {
    if (!file) {
      throw new AppError("File is required", 400);
    }

    const isExpectedSignature = fileSignatures[file.mimetype];
    if (!isExpectedSignature || !isExpectedSignature(file.buffer)) {
      throw new AppError("Uploaded file content does not match the declared file type", 415);
    }

    return {
      fieldName: file.fieldname,
      originalName: safeFileName(file.originalname),
      mimeType: file.mimetype,
      size: file.size,
    };
  }
}

/** Signed upload to Cloudinary over its REST API; the API secret never leaves the server. */
export async function uploadToCloudinary(file: Express.Multer.File) {
  const prepared = uploadService.prepareSingleFile(file);
  const { CLOUDINARY_CLOUD_NAME: cloud, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: apiSecret, CLOUDINARY_FOLDER: folder } = env;
  if (!cloud || !apiKey || !apiSecret) {
    throw new AppError("File uploads are not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in backend/.env", 503);
  }

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHash("sha1").update(`folder=${folder}&timestamp=${timestamp}${apiSecret}`).digest("hex");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), prepared.originalName);
  form.append("api_key", apiKey);
  form.append("timestamp", timestamp);
  form.append("folder", folder);
  form.append("signature", signature);

  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/auto/upload`, { method: "POST", body: form });
  const json = (await response.json().catch(() => null)) as { secure_url?: string; public_id?: string; error?: { message?: string } } | null;
  if (!response.ok || !json?.secure_url) {
    throw new AppError(`Upload failed: ${json?.error?.message ?? response.statusText}`, 502);
  }

  return { name: prepared.originalName, type: prepared.mimeType, size: prepared.size, url: json.secure_url, publicId: json.public_id };
}

export const uploadService = new UploadService();
