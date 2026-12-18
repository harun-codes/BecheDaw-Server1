
import { Router } from "express";
import { ObjectId, type Filter } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

type UserDocument = {
  _id: ObjectId;
  name?: string;
  email?: string;
  profileImage?: string | null;
  phone?: string | null;
  address?: string | null;
  role?: string;
  sellerStatus?: string | null;
  isBanned?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
};

const router = Router();

const userProjection = {
  name: 1,
  email: 1,
  profileImage: 1,
  phone: 1,
  address: 1,
  role: 1,
  sellerStatus: 1,
  isBanned: 1,
  createdAt: 1,
  updatedAt: 1
};

const getUserObjectId = (value: unknown): ObjectId | null => {
  if (typeof value !== "string" || !ObjectId.isValid(value)) {
    return null;
  }

  return new ObjectId(value);
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const serializeUser = (user: UserDocument) => ({
  id: user._id.toString(),
  name: user.name ?? "Unnamed User",
  email: user.email ?? "",
  profileImage: user.profileImage ?? null,
  phone: user.phone ?? null,
  address: user.address ?? null,
  role: user.role ?? "user",
  sellerStatus: user.sellerStatus ?? null,
  isBanned: user.isBanned === true,
  createdAt: user.createdAt ?? null,
  updatedAt: user.updatedAt ?? null
});

const normalizeId = (value: unknown): string | null => {
  if (value instanceof ObjectId) {
    return value.toString();
  }

  if (typeof value === "string") {
    return value;
  }

  return null;
};

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

router.use(authenticate, requireAdmin);

router.get("/", async (req, res): Promise<void> => {
  try {
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim()
        : "";

    const filter: Filter<UserDocument> = {
      role: "user"
    };

    if (search) {
      const safeSearch = escapeRegex(search);

      filter.$or = [
        {
          name: {
            $regex: safeSearch,
            $options: "i"
          }
        },
        {
          email: {
            $regex: safeSearch,
            $options: "i"
          }
        }
      ];
    }

    const users = await getDB()
      .collection<UserDocument>("users")
      .find(filter, {
        projection: userProjection
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      count: users.length,
      users: users.map(serializeUser)
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to retrieve users"
    });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const userId = getUserObjectId(req.params.id);

    if (!userId) {
      res.status(400).json({
        success: false,
        message: "Invalid user ID"
      });
      return;
    }

    const db = getDB();

    const user = await db
      .collection<UserDocument>("users")
      .findOne(
        {
          _id: userId,
          role: "user"
        },
        {
          projection: userProjection
        }
      );

    if (!user) {
      res.status(404).json({
        success: false,
        message: "User not found"
      });
      return;
    }

    const orderRecords = await db
      .collection("orders")
      .find({
        buyerId: {
          $in: [userId, userId.toString()]
        }
      })
      .project({
        listingId: 1,
        sellerId: 1,
        amount: 1,
        status: 1,
        paymentStatus: 1,
        createdAt: 1
      })
      .sort({ createdAt: -1 })
      .toArray();

    const orders = orderRecords.map((order) => ({
      id: normalizeId(order._id) ?? "",
      listingId: normalizeId(order.listingId),
      sellerId: normalizeId(order.sellerId),
      amount: Number(order.amount ?? 0),
      status: order.status ?? "unknown",
      paymentStatus: order.paymentStatus ?? "unknown",
      createdAt: order.createdAt ?? null
    }));

    res.status(200).json({
      success: true,
      user: serializeUser(user),
      orderCount: orders.length,
      orders
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to retrieve user details"
    });
  }
});

router.patch("/:id/ban", async (req, res): Promise<void> => {
  try {
    const userId = getUserObjectId(req.params.id);

    if (!userId) {
      res.status(400).json({
        success: false,
        message: "Invalid user ID"
      });
      return;
    }

    const users = getDB().collection<UserDocument>("users");

    const user = await users.findOne(
      {
        _id: userId,
        role: "user"
      },
      {
        projection: {
          _id: 1,
          isBanned: 1
        }
      }
    );

    if (!user) {
      res.status(404).json({
        success: false,
        message: "User not found"
      });
      return;
    }

    if (user.isBanned === true) {
      res.status(409).json({
        success: false,
        message: "User is already banned"
      });
      return;
    }

    const result = await users.updateOne(
      {
        _id: userId,
        role: "user",
        isBanned: { $ne: true }
      },
      {
        $set: {
          isBanned: true,
          updatedAt: new Date()
        }
      }
    );

    if (result.modifiedCount !== 1) {
      res.status(409).json({
        success: false,
        message: "User could not be banned"
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "User banned successfully",
      userId: userId.toString(),
      isBanned: true
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to ban user"
    });
  }
});

router.patch("/:id/unban", async (req, res): Promise<void> => {
  try {
    const userId = getUserObjectId(req.params.id);

    if (!userId) {
      res.status(400).json({
        success: false,
        message: "Invalid user ID"
      });
      return;
    }

    const users = getDB().collection<UserDocument>("users");

    const user = await users.findOne(
      {
        _id: userId,
        role: "user"
      },
      {
        projection: {
          _id: 1,
          isBanned: 1
        }
      }
    );

    if (!user) {
      res.status(404).json({
        success: false,
        message: "User not found"
      });
      return;
    }

    if (user.isBanned !== true) {
      res.status(409).json({
        success: false,
        message: "User is not banned"
      });
      return;
    }

    const result = await users.updateOne(
      {
        _id: userId,
        role: "user",
        isBanned: true
      },
      {
        $set: {
          isBanned: false,
          updatedAt: new Date()
        }
      }
    );

    if (result.modifiedCount !== 1) {
      res.status(409).json({
        success: false,
        message: "User could not be unbanned"
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "User unbanned successfully",
      userId: userId.toString(),
      isBanned: false
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to unban user"
    });
  }
});

router.patch("/:id/promote", async (req, res): Promise<void> => {
  try {
    const userId = getUserObjectId(req.params.id);

    if (!userId) {
      res.status(400).json({
        success: false,
        message: "Invalid user ID"
      });
      return;
    }

    const db = getDB();
    const users = db.collection<UserDocument>("users");

    const user = await users.findOne(
      {
        _id: userId,
        role: "user"
      },
      {
        projection: {
          _id: 1,
          isBanned: 1
        }
      }
    );

    if (!user) {
      res.status(404).json({
        success: false,
        message: "User not found"
      });
      return;
    }

    if (user.isBanned === true) {
      res.status(409).json({
        success: false,
        message: "Unban the user before promoting"
      });
      return;
    }

    const pendingApplication = await db
      .collection("sellerApplications")
      .findOne({
        userId: {
          $in: [userId, userId.toString()]
        },
        status: "pending"
      });

    if (pendingApplication) {
      res.status(409).json({
        success: false,
        message: "This user already has a pending seller application. Review it under Manage Sellers."
      });
      return;
    }

    const result = await users.updateOne(
      {
        _id: userId,
        role: "user",
        isBanned: { $ne: true }
      },
      {
        $set: {
          role: "seller",
          sellerStatus: "approved",
          updatedAt: new Date()
        }
      }
    );

    if (result.modifiedCount !== 1) {
      res.status(409).json({
        success: false,
        message: "User could not be promoted"
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "User promoted to seller successfully",
      userId: userId.toString(),
      role: "seller",
      sellerStatus: "approved"
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to promote user"
    });
  }
});

export default router;
