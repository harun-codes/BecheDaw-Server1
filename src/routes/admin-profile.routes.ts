import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireAdmin);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

type AdminProfileDocument = {
  _id: ObjectId | string;
  name?: string;
  email?: string;
  image?: string | null;
  profileImage?: string | null;
  phone?: string;
  address?: string;
  role?: string;
  isBanned?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
};

const referenceIds = (id: string) =>
  ObjectId.isValid(id)
    ? [id, new ObjectId(id)]
    : [id];

const profileProjection = {
  _id: 1,
  name: 1,
  email: 1,
  image: 1,
  profileImage: 1,
  phone: 1,
  address: 1,
  role: 1,
  createdAt: 1,
  updatedAt: 1
};

const formatProfile = (
  user: AdminProfileDocument
) => ({
  _id: user._id.toString(),
  name: user.name ?? "",
  email: user.email ?? "",
  profileImage: user.profileImage ?? user.image ?? "",
  phone: user.phone ?? "",
  address: user.address ?? "",
  role: user.role ?? "admin",
  createdAt: user.createdAt,
  updatedAt: user.updatedAt
});

const isValidImageUrl = (value: string) => {
  if (!value) return true;

  try {
    const url = new URL(value);

    return (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
};

router.get("/", async (req, res): Promise<void> => {
  try {
    const adminId = req.user?.id;

    if (!adminId) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    const admin = await getDB()
      .collection<AdminProfileDocument>("users")
      .findOne(
        {
          _id: {
            $in: referenceIds(adminId)
          },
          role: "admin",
          isBanned: { $ne: true }
        },
        {
          projection: profileProjection
        }
      );

    if (!admin) {
      res.status(404).json({
        success: false,
        message: "Admin profile not found"
      });
      return;
    }

    res.status(200).json({
      success: true,
      profile: formatProfile(admin)
    });
  } catch (error) {
    console.error("Admin Profile Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve admin profile"
    });
  }
});

router.patch("/", async (req, res): Promise<void> => {
  try {
    const adminId = req.user?.id;

    if (!adminId) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    const body = req.body ?? {};

    if (
      typeof body.name !== "string" ||
      typeof body.phone !== "string" ||
      typeof body.address !== "string" ||
      typeof body.profileImage !== "string"
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid profile information"
      });
      return;
    }

    const name = body.name.trim();
    const phone = body.phone.trim();
    const address = body.address.trim();
    const profileImage = body.profileImage.trim();

    if (name.length < 2 || name.length > 100) {
      res.status(400).json({
        success: false,
        message:
          "Name must contain 2 to 100 characters"
      });
      return;
    }

    if (
      phone &&
      (
        !/^\+?[0-9\s()-]{7,20}$/.test(phone) ||
        phone.replace(/\D/g, "").length < 7 ||
        phone.replace(/\D/g, "").length > 15
      )
    ) {
      res.status(400).json({
        success: false,
        message: "Please provide a valid phone number"
      });
      return;
    }

    if (address.length > 500) {
      res.status(400).json({
        success: false,
        message:
          "Address cannot exceed 500 characters"
      });
      return;
    }

    if (
      profileImage.length > 2048 ||
      !isValidImageUrl(profileImage)
    ) {
      res.status(400).json({
        success: false,
        message:
          "Please provide a valid profile image URL"
      });
      return;
    }

    const users = getDB()
      .collection<AdminProfileDocument>("users");

    const filter = {
      _id: {
        $in: referenceIds(adminId)
      },
      role: "admin",
      isBanned: { $ne: true }
    };

    const result = await users.updateOne(
      filter,
      {
        $set: {
          name,
          phone,
          address,
          profileImage,
          image: profileImage || null,
          updatedAt: new Date()
        }
      }
    );

    if (!result.matchedCount) {
      res.status(404).json({
        success: false,
        message: "Admin profile not found"
      });
      return;
    }

    const updatedAdmin = await users.findOne(
      filter,
      {
        projection: profileProjection
      }
    );

    if (!updatedAdmin) {
      res.status(404).json({
        success: false,
        message: "Updated admin profile not found"
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Admin profile updated successfully",
      profile: formatProfile(updatedAdmin)
    });
  } catch (error) {
    console.error("Admin Profile Update Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to update admin profile"
    });
  }
});

export default router;