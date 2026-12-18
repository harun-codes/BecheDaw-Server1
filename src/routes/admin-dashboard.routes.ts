
import { Router } from "express";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireAdmin);

const countExistingCollection = async (
  collectionName: string
): Promise<number> => {
  const db = getDB();

  const exists = await db
    .listCollections(
      { name: collectionName },
      { nameOnly: true }
    )
    .hasNext();

  if (!exists) {
    return 0;
  }

  return db.collection(collectionName).countDocuments({});
};

router.get("/stats", async (_req, res): Promise<void> => {
  try {
    const db = getDB();
    const users = db.collection("users");

    const [
      totalUsers,
      totalSellers,
      approvedSellers,
      pendingSellers,
      suspendedOrBannedSellers,
      totalListings,
      totalOrders
    ] = await Promise.all([
      users.countDocuments({
        role: "user"
      }),

      users.countDocuments({
        role: "seller"
      }),

      users.countDocuments({
        role: "seller",
        sellerStatus: "approved",
        isBanned: { $ne: true }
      }),

      users.countDocuments({
        role: "seller",
        sellerStatus: "pending",
        isBanned: { $ne: true }
      }),

      users.countDocuments({
        role: "seller",
        $or: [
          {
            sellerStatus: {
              $in: ["suspended", "banned"]
            }
          },
          {
            isBanned: true
          }
        ]
      }),

      countExistingCollection("listings"),

      countExistingCollection("orders")
    ]);

    res.status(200).json({
      success: true,
      message: "Dashboard statistics retrieved successfully",

      stats: {
        totalUsers,
        totalSellers,
        approvedSellers,
        pendingSellers,
        suspendedOrBannedSellers,
        totalListings,
        totalOrders
      },

      generatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error(
      "Admin Dashboard Statistics Error:",
      error
    );

    res.status(500).json({
      success: false,
      message: "Unable to retrieve dashboard statistics"
    });
  }
});

export default router;
