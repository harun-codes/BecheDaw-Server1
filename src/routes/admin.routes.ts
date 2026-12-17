
import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireAdmin);

const getSellerObjectId = (value: unknown): ObjectId | null => {
  if (typeof value !== "string" || !ObjectId.isValid(value)) {
    return null;
  }

  return new ObjectId(value);
};

const sellerProjection = {
  name: 1,
  email: 1,
  profileImage: 1,
  phone: 1,
  address: 1,
  businessName: 1,
  businessDescription: 1,
  role: 1,
  sellerStatus: 1,
  isBanned: 1,
  createdAt: 1,
  updatedAt: 1
};

const sellerReference = (sellerId: ObjectId) => ({
  sellerId: {
    $in: [sellerId, sellerId.toString()]
  }
});

router.get("/", async (req, res): Promise<void> => {
  try {
    const requestedStatus = req.query.status;

    const status =
      typeof requestedStatus === "string"
        ? requestedStatus
        : "all";

    const allowedStatuses = [
      "all",
      "pending",
      "approved",
      "rejected",
      "suspended",
      "banned"
    ];

    if (!allowedStatuses.includes(status)) {
      res.status(400).json({
        success: false,
        message: "Invalid seller status"
      });
      return;
    }

    const filter =
      status === "all"
        ? { role: "seller" }
        : {
            role: "seller",
            sellerStatus: status
          };

    const sellers = await getDB()
      .collection("users")
      .find(filter, {
        projection: sellerProjection
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      count: sellers.length,
      sellers
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to retrieve sellers"
    });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const sellerId = getSellerObjectId(req.params.id);

    if (!sellerId) {
      res.status(400).json({
        success: false,
        message: "Invalid seller ID"
      });
      return;
    }

    const db = getDB();

    const seller = await db.collection("users").findOne(
      {
        _id: sellerId,
        role: "seller"
      },
      {
        projection: sellerProjection
      }
    );

    if (!seller) {
      res.status(404).json({
        success: false,
        message: "Seller not found"
      });
      return;
    }

    const reference = sellerReference(sellerId);

    const [listingCount, salesCount] = await Promise.all([
      db.collection("listings").countDocuments(reference),
      db.collection("orders").countDocuments(reference)
    ]);

    res.status(200).json({
      success: true,
      seller,
      statistics: {
        listingCount,
        salesCount
      }
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to retrieve seller details"
    });
  }
});

router.get("/:id/listings", async (req, res): Promise<void> => {
  try {
    const sellerId = getSellerObjectId(req.params.id);

    if (!sellerId) {
      res.status(400).json({
        success: false,
        message: "Invalid seller ID"
      });
      return;
    }

    const seller = await getDB().collection("users").findOne({
      _id: sellerId,
      role: "seller"
    });

    if (!seller) {
      res.status(404).json({
        success: false,
        message: "Seller not found"
      });
      return;
    }

    const listings = await getDB()
      .collection("listings")
      .find(sellerReference(sellerId))
      .project({
        title: 1,
        description: 1,
        images: 1,
        price: 1,
        categoryId: 1,
        condition: 1,
        location: 1,
        sellerId: 1,
        status: 1,
        isFeatured: 1,
        views: 1,
        createdAt: 1,
        updatedAt: 1
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      count: listings.length,
      listings
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to retrieve seller listings"
    });
  }
});

router.get("/:id/sales", async (req, res): Promise<void> => {
  try {
    const sellerId = getSellerObjectId(req.params.id);

    if (!sellerId) {
      res.status(400).json({
        success: false,
        message: "Invalid seller ID"
      });
      return;
    }

    const seller = await getDB().collection("users").findOne({
      _id: sellerId,
      role: "seller"
    });

    if (!seller) {
      res.status(404).json({
        success: false,
        message: "Seller not found"
      });
      return;
    }

    const sales = await getDB()
      .collection("orders")
      .find(sellerReference(sellerId))
      .project({
        buyerId: 1,
        sellerId: 1,
        listingId: 1,
        amount: 1,
        status: 1,
        paymentStatus: 1,
        shippingAddress: 1,
        createdAt: 1,
        updatedAt: 1
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      count: sales.length,
      sales
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to retrieve seller sales"
    });
  }
});

router.patch("/:id/status", async (req, res): Promise<void> => {
  try {
    const sellerId = getSellerObjectId(req.params.id);
    const { status } = req.body ?? {};

    if (!sellerId) {
      res.status(400).json({
        success: false,
        message: "Invalid seller ID"
      });
      return;
    }

    if (!["active", "suspended", "banned"].includes(status)) {
      res.status(400).json({
        success: false,
        message: "Status must be active, suspended or banned"
      });
      return;
    }

    const db = getDB();

    const seller = await db.collection("users").findOne({
      _id: sellerId,
      role: "seller"
    });

    if (!seller) {
      res.status(404).json({
        success: false,
        message: "Seller not found"
      });
      return;
    }

    const manageableStatuses = [
      "approved",
      "suspended",
      "banned"
    ];

    if (!manageableStatuses.includes(seller.sellerStatus)) {
      res.status(409).json({
        success: false,
        message: "Only approved sellers can be managed"
      });
      return;
    }

    const sellerStatus =
      status === "active" ? "approved" : status;

    const isBanned = status !== "active";

    const result = await db.collection("users").updateOne(
      {
        _id: sellerId,
        role: "seller",
        sellerStatus: {
          $in: manageableStatuses
        }
      },
      {
        $set: {
          sellerStatus,
          isBanned,
          updatedAt: new Date()
        }
      }
    );

    if (result.matchedCount !== 1) {
      res.status(409).json({
        success: false,
        message: "Seller status could not be updated"
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: `Seller ${status} successfully`,
      sellerId,
      sellerStatus,
      isBanned
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to update seller status"
    });
  }
});

export default router;
