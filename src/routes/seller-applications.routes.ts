
import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

const router = Router();
const adminRouter = Router();

const isValidDocumentUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

router.post("/", authenticate, async (req, res): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    const { businessName, businessDescription, nidOrDocument } =
      req.body ?? {};

    if (
      typeof businessName !== "string" ||
      businessName.trim().length < 2
    ) {
      res.status(400).json({
        success: false,
        message: "Business name must contain at least 2 characters"
      });
      return;
    }

    if (
      typeof businessDescription !== "string" ||
      businessDescription.trim().length < 10
    ) {
      res.status(400).json({
        success: false,
        message: "Business description must contain at least 10 characters"
      });
      return;
    }

    if (
      typeof nidOrDocument !== "string" ||
      !isValidDocumentUrl(nidOrDocument)
    ) {
      res.status(400).json({
        success: false,
        message: "A valid NID or document URL is required"
      });
      return;
    }

    const db = getDB();

    const users = db.collection("users");
    const applications = db.collection("sellerApplications");

    const applicant = await users.findOne({
      email: req.user.email
    });

    if (!applicant) {
      res.status(404).json({
        success: false,
        message: "User account not found"
      });
      return;
    }

    const isBuyer = applicant.role === "user";

    const isPendingSeller =
      applicant.role === "seller" &&
      applicant.sellerStatus === "pending";

    if (!isBuyer && !isPendingSeller) {
      res.status(403).json({
        success: false,
        message: "Your account is not eligible for a seller application"
      });
      return;
    }

    const existingApplication = await applications.findOne({
      userId: applicant._id,
      status: "pending"
    });

    if (existingApplication) {
      res.status(409).json({
        success: false,
        message: "You already have a pending seller application"
      });
      return;
    }

    const application = {
      userId: applicant._id,
      businessName: businessName.trim(),
      businessDescription: businessDescription.trim(),
      nidOrDocument: nidOrDocument.trim(),
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date()
    };

    const result = await applications.insertOne(application);

    res.status(201).json({
      success: true,
      message: "Seller application submitted successfully",
      applicationId: result.insertedId,
      status: "pending"
    });
  } catch (error) {
    console.error("Seller Application Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to submit seller application"
    });
  }
});

router.get("/me", authenticate, async (req, res): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    const db = getDB();

    const applicant = await db.collection("users").findOne({
      email: req.user.email
    });

    if (!applicant) {
      res.status(404).json({
        success: false,
        message: "User account not found"
      });
      return;
    }

    const application = await db
      .collection("sellerApplications")
      .findOne(
        { userId: applicant._id },
        { sort: { createdAt: -1 } }
      );

    res.status(200).json({
      success: true,
      application: application ?? null
    });
  } catch (error) {
    console.error("Get Seller Application Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve seller application"
    });
  }
});

adminRouter.get("/", authenticate, requireAdmin, async (req, res): Promise<void> => {
  try {
    const requestedStatus =
      typeof req.query.status === "string"
        ? req.query.status
        : "pending";

    if (
      !["pending", "approved", "rejected"].includes(requestedStatus)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid application status"
      });
      return;
    }

    const db = getDB();

    const applications = await db
      .collection("sellerApplications")
      .aggregate([
        {
          $match: {
            status: requestedStatus
          }
        },
        {
          $sort: {
            createdAt: -1
          }
        },
        {
          $lookup: {
            from: "users",
            localField: "userId",
            foreignField: "_id",
            as: "applicant"
          }
        },
        {
          $unwind: {
            path: "$applicant",
            preserveNullAndEmptyArrays: true
          }
        },
        {
          $project: {
            userId: 1,
            businessName: 1,
            businessDescription: 1,
            nidOrDocument: 1,
            status: 1,
            reviewedBy: 1,
            reviewedAt: 1,
            createdAt: 1,
            applicantName: "$applicant.name",
            applicantEmail: "$applicant.email",
            applicantProfileImage: "$applicant.profileImage"
          }
        }
      ])
      .toArray();

    res.status(200).json({
      success: true,
      count: applications.length,
      applications
    });
  } catch (error) {
    console.error("Admin Seller Applications Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve seller applications"
    });
  }
});

adminRouter.patch("/:id/review", authenticate, requireAdmin, async (req, res): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

   
const { id } = req.params;
const { status } = req.body ?? {};

if (typeof id !== "string" || !ObjectId.isValid(id)) {
  res.status(400).json({
    success: false,
    message: "Invalid application ID"
  });
  return;
}


    if (status !== "approved" && status !== "rejected") {
      res.status(400).json({
        success: false,
        message: "Status must be approved or rejected"
      });
      return;
    }

    const db = getDB();

    const applications = db.collection("sellerApplications");
    const users = db.collection("users");

    const application = await applications.findOne({
      _id: new ObjectId(id),
      status: "pending"
    });

    if (!application) {
      res.status(404).json({
        success: false,
        message: "Pending seller application not found"
      });
      return;
    }

    const applicant = await users.findOne({
      _id: application.userId
    });

    if (!applicant) {
      res.status(404).json({
        success: false,
        message: "Applicant account not found"
      });
      return;
    }

    const admin = await users.findOne({
      email: req.user.email,
      role: "admin"
    });

    if (!admin) {
      res.status(403).json({
        success: false,
        message: "Administrator account not found"
      });
      return;
    }

    const reviewedAt = new Date();

    const reviewResult = await applications.updateOne(
      {
        _id: application._id,
        status: "pending"
      },
      {
        $set: {
          status,
          reviewedBy: admin._id,
          reviewedAt
        }
      }
    );

    if (reviewResult.matchedCount !== 1) {
      res.status(409).json({
        success: false,
        message: "This application has already been reviewed"
      });
      return;
    }

    try {
      let userUpdate;

      if (status === "approved") {
        userUpdate = await users.updateOne(
          { _id: application.userId },
          {
            $set: {
              role: "seller",
              sellerStatus: "approved",
              businessName: application.businessName,
              businessDescription: application.businessDescription,
              updatedAt: reviewedAt
            }
          }
        );
      } else if (
        applicant.role === "seller" &&
        applicant.sellerStatus === "pending"
      ) {
        userUpdate = await users.updateOne(
          { _id: application.userId },
          {
            $set: {
              sellerStatus: "rejected",
              updatedAt: reviewedAt
            }
          }
        );
      }

      if (userUpdate && userUpdate.matchedCount !== 1) {
        throw new Error("Applicant account update failed");
      }
    } catch (error) {
      await applications.updateOne(
        {
          _id: application._id,
          status
        },
        {
          $set: {
            status: "pending",
            reviewedBy: null,
            reviewedAt: null
          }
        }
      );

      throw error;
    }

    res.status(200).json({
      success: true,
      message:
        status === "approved"
          ? "Seller application approved successfully"
          : "Seller application rejected successfully",
      applicationStatus: status
    });
  } catch (error) {
    console.error("Seller Application Review Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to review seller application"
    });
  }
});

export { adminRouter as adminSellerApplicationRouter };

export default router;
