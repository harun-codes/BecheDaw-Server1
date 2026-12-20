import express, { Router, type ErrorRequestHandler } from "express";
import { MongoServerError, ObjectId } from "mongodb";
import { getDB, getMongoClient } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";
import { notifySellerDecision } from "../services/notification-events.service.js";

const router = Router();
const adminRouter = Router();

const MAX_FILE_SIZE = 2 * 1024 * 1024;

export const ensureSellerApplicationIndexes = async () => {
  await getDB()
    .collection("sellerApplications")
    .createIndex(
      { userId: 1 },
      {
        name: "unique_pending_seller_application",
        unique: true,
        partialFilterExpression: {
          status: "pending",
        },
      },
    );
};

const parseDocument = (value: unknown) => {
  if (typeof value !== "string") {
    return null;
  }

  const match = value.match(
    /^data:(application\/pdf|image\/jpeg|image\/png);base64,([A-Za-z0-9+/]+={0,2})$/,
  );

  if (!match) {
    return null;
  }

  const mimeType = match[1];
  const encoded = match[2];
  const buffer = Buffer.from(encoded, "base64");

  if (
    buffer.length === 0 ||
    buffer.length > MAX_FILE_SIZE ||
    buffer.toString("base64") !== encoded
  ) {
    return null;
  }

  const isPdf =
    mimeType === "application/pdf" &&
    buffer.subarray(0, 5).toString() === "%PDF-";

  const isJpeg =
    mimeType === "image/jpeg" &&
    buffer.subarray(0, 3).toString("hex") === "ffd8ff";

  const isPng =
    mimeType === "image/png" &&
    buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";

  if (!isPdf && !isJpeg && !isPng) {
    return null;
  }

  return {
    buffer,
    mimeType,
    extension: isPdf ? "pdf" : isJpeg ? "jpg" : "png",
  };
};

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

adminRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

router.post(
  "/",
  authenticate,
  express.json({ limit: "3mb" }),
  async (req, res): Promise<void> => {
    try {
      if (!req.user) {
        res.status(401).json({
          success: false,
          message: "Authentication required",
        });
        return;
      }

      const { businessName, businessDescription, nidOrDocument } =
        req.body ?? {};

      if (
        typeof businessName !== "string" ||
        businessName.trim().length < 2 ||
        businessName.trim().length > 100
      ) {
        res.status(400).json({
          success: false,
          message: "Business name must contain 2 to 100 characters",
        });
        return;
      }

      if (
        typeof businessDescription !== "string" ||
        businessDescription.trim().length < 10 ||
        businessDescription.trim().length > 1000
      ) {
        res.status(400).json({
          success: false,
          message: "Business description must contain 10 to 1000 characters",
        });
        return;
      }

      if (!parseDocument(nidOrDocument)) {
        res.status(400).json({
          success: false,
          message: "Upload a valid PDF, JPG or PNG document up to 2 MB",
        });
        return;
      }

      const db = getDB();

      const applicant = await db.collection("users").findOne({
        email: req.user.email,
      });

      if (!applicant) {
        res.status(404).json({
          success: false,
          message: "User account not found",
        });
        return;
      }

      const isBuyer = applicant.role === "user";

      const isPendingSeller =
        applicant.role === "seller" && applicant.sellerStatus === "pending";

      if (!isBuyer && !isPendingSeller) {
        res.status(403).json({
          success: false,
          message: "Your account is not eligible for a seller application",
        });
        return;
      }

      const applications = db.collection("sellerApplications");

      const existingApplication = await applications.findOne({
        userId: applicant._id,
        status: "pending",
      });

      if (existingApplication) {
        res.status(409).json({
          success: false,
          message: "You already have a pending seller application",
        });
        return;
      }

      const result = await applications.insertOne({
        userId: applicant._id,
        businessName: businessName.trim(),
        businessDescription: businessDescription.trim(),
        nidOrDocument,
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
        createdAt: new Date(),
      });

      res.status(201).json({
        success: true,
        message: "Seller application submitted successfully",
        applicationId: result.insertedId,
        status: "pending",
      });
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) {
        res.status(409).json({
          success: false,
          message: "You already have a pending seller application",
        });
        return;
      }

      res.status(500).json({
        success: false,
        message: "Unable to submit seller application",
      });
    }
  },
);

router.get("/me", authenticate, async (req, res): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const db = getDB();

    const applicant = await db.collection("users").findOne({
      email: req.user.email,
    });

    if (!applicant) {
      res.status(404).json({
        success: false,
        message: "User account not found",
      });
      return;
    }

    const application = await db.collection("sellerApplications").findOne(
      { userId: applicant._id },
      {
        sort: { createdAt: -1 },
        projection: { nidOrDocument: 0 },
      },
    );

    res.status(200).json({
      success: true,
      application: application ?? null,
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to retrieve seller application",
    });
  }
});

adminRouter.get(
  "/",
  authenticate,
  requireAdmin,
  async (req, res): Promise<void> => {
    try {
      const status =
        typeof req.query.status === "string" ? req.query.status : "pending";

      if (!["pending", "approved", "rejected"].includes(status)) {
        res.status(400).json({
          success: false,
          message: "Invalid application status",
        });
        return;
      }

      const applications = await getDB()
        .collection("sellerApplications")
        .aggregate([
          { $match: { status } },
          { $sort: { createdAt: -1 } },
          {
            $lookup: {
              from: "users",
              localField: "userId",
              foreignField: "_id",
              as: "applicant",
            },
          },
          {
            $unwind: {
              path: "$applicant",
              preserveNullAndEmptyArrays: true,
            },
          },
          {
            $project: {
              userId: 1,
              businessName: 1,
              businessDescription: 1,
              status: 1,
              reviewedBy: 1,
              reviewedAt: 1,
              createdAt: 1,
              applicantName: "$applicant.name",
              applicantEmail: "$applicant.email",
              applicantProfileImage: "$applicant.profileImage",
              hasDocument: {
                $regexMatch: {
                  input: { $ifNull: ["$nidOrDocument", ""] },
                  regex: "^data:",
                },
              },
            },
          },
        ])
        .toArray();

      res.status(200).json({
        success: true,
        count: applications.length,
        applications,
      });
    } catch {
      res.status(500).json({
        success: false,
        message: "Unable to retrieve seller applications",
      });
    }
  },
);

adminRouter.get(
  "/:id/document",
  authenticate,
  requireAdmin,
  async (req, res): Promise<void> => {
    try {
      const { id } = req.params;

      if (typeof id !== "string" || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid application ID",
        });
        return;
      }

      const application = await getDB()
        .collection("sellerApplications")
        .findOne({ _id: new ObjectId(id) });

      const document = parseDocument(application?.nidOrDocument);

      if (!document) {
        res.status(404).json({
          success: false,
          message: "Uploaded document not found",
        });
        return;
      }

      res.setHeader("Content-Type", document.mimeType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="seller-document.${document.extension}"`,
      );

      res.status(200).send(document.buffer);
    } catch {
      res.status(500).json({
        success: false,
        message: "Unable to retrieve document",
      });
    }
  },
);
adminRouter.patch(
  "/:id/review",
  authenticate,
  requireAdmin,
  async (req, res): Promise<void> => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });

      return;
    }

    const { id } = req.params;
    const { status } = req.body ?? {};

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid application ID",
      });

      return;
    }

    if (status !== "approved" && status !== "rejected") {
      res.status(400).json({
        success: false,
        message: "Status must be approved or rejected",
      });

      return;
    }

    const adminEmail = req.user.email;

    const session = getMongoClient().startSession();

    try {
      const result = await session.withTransaction(async () => {
        const db = getDB();

        const users = db.collection("users");

        const applications = db.collection("sellerApplications");

        const admin = await users.findOne(
          {
            email: adminEmail,
            role: "admin",
            isBanned: { $ne: true },
          },
          { session },
        );

        if (!admin) {
          return {
            code: 403,
            message: "Administrator access required",
          };
        }

        const application = await applications.findOne(
          {
            _id: new ObjectId(id),
            status: "pending",
          },
          { session },
        );

        if (!application) {
          return {
            code: 404,
            message: "Pending seller application not found",
          };
        }

        const applicant = await users.findOne(
          {
            _id: application.userId,
            isBanned: { $ne: true },
          },
          { session },
        );

        if (!applicant) {
          return {
            code: 404,
            message: "Eligible applicant account not found",
          };
        }

        const eligible =
          applicant.role === "user" ||
          (applicant.role === "seller" && applicant.sellerStatus === "pending");

        if (!eligible) {
          return {
            code: 409,
            message: "Applicant account is no longer eligible",
          };
        }

        const reviewedAt = new Date();

        const reviewResult = await applications.updateOne(
          {
            _id: application._id,
            status: "pending",
          },
          {
            $set: {
              status,
              reviewedBy: admin._id,
              reviewedAt,
            },
          },
          { session },
        );

        if (reviewResult.matchedCount !== 1) {
          throw new Error("Application review failed");
        }

        if (status === "approved") {
          const update = await users.updateOne(
            {
              _id: applicant._id,
            },
            {
              $set: {
                role: "seller",
                sellerStatus: "approved",
                businessName: application.businessName,
                businessDescription: application.businessDescription,
                updatedAt: reviewedAt,
              },
            },
            { session },
          );

          if (update.matchedCount !== 1) {
            throw new Error("User update failed");
          }
        } else if (applicant.role === "seller") {
          const update = await users.updateOne(
            {
              _id: applicant._id,
            },
            {
              $set: {
                sellerStatus: "rejected",
                updatedAt: reviewedAt,
              },
            },
            { session },
          );

          if (update.matchedCount !== 1) {
            throw new Error("User update failed");
          }
        }

        return {
          code: 200,
          message: `Seller application ${status} successfully`,
          applicantId: String(applicant._id),
        };
      });

      if (!result) {
        throw new Error("Review transaction failed");
      }

      if (
        result.code === 200 &&
        "applicantId" in result &&
        typeof result.applicantId === "string"
      ) {
        await notifySellerDecision({
          userId: result.applicantId,
          applicationId: id,
          status,
        });
      }

      res.status(result.code).json({
        success: result.code === 200,
        message: result.message,
        ...(result.code === 200 ? { applicationStatus: status } : {}),
      });
    } catch (error) {
      console.error("Seller review error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to review seller application",
      });
    } finally {
      await session.endSession();
    }
  },
);

const uploadErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error.status === 413) {
    res.status(413).json({
      success: false,
      message: "Document is too large",
    });
    return;
  }

  if (error.status === 400) {
    res.status(400).json({
      success: false,
      message: "Invalid application data",
    });
    return;
  }

  next(error);
};

router.use(uploadErrorHandler);

export { adminRouter as adminSellerApplicationRouter };

export default router;
