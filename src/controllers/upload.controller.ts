import type { RequestHandler } from "express";
import { uploadService, uploadToCloudinary } from "../services/upload.service.js";
import { sendSuccess } from "../utils/api-response.js";

export class UploadController {
  single: RequestHandler = async (req, res) => {
    const file = uploadService.prepareSingleFile(req.file);

    sendSuccess(res, 201, {
      message: "File received successfully",
      data: file,
    });
  };

  cloud: RequestHandler = async (req, res) => {
    const file = await uploadToCloudinary(req.file as Express.Multer.File);
    sendSuccess(res, 201, { message: "File uploaded successfully", data: file });
  };
}

export const uploadController = new UploadController();
