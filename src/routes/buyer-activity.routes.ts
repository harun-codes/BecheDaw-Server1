import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireBuyer } from "../middlewares/role.middleware.js";
import { notifyOrderStatus } from "../services/notification-events.service.js";
import { getWishlistStages } from "../services/wishlist.service.js";

const router = Router();

export const purchaseRouter = Router();

router.use(authenticate, requireBuyer);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

purchaseRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

const referenceIds = (id: string) =>
  ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];

const orderStatuses = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
];

const publicFilter = {
  status: { $in: ["approved", "active"] },
  adminRemoved: { $ne: true },
};

const listingLookup: Document[] = [
  {
    $lookup: {
      from: "listings",
      let: { reference: "$listingId" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [{ $toString: "$_id" }, { $toString: "$$reference" }],
            },
          },
        },
        {
          $project: {
            title: 1,
            images: 1,
            price: 1,
            condition: 1,
            location: 1,
            status: 1,
            adminRemoved: 1,
          },
        },
      ],
      as: "listing",
    },
  },
  {
    $unwind: {
      path: "$listing",
      preserveNullAndEmptyArrays: true,
    },
  },
];

const orderStages: Document[] = [
  ...listingLookup,
  {
    $lookup: {
      from: "users",
      let: { reference: "$sellerId" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [{ $toString: "$_id" }, { $toString: "$$reference" }],
            },
          },
        },
        {
          $project: {
            name: 1,
            businessName: 1,
            image: 1,
            profileImage: 1,
          },
        },
      ],
      as: "seller",
    },
  },
  {
    $unwind: {
      path: "$seller",
      preserveNullAndEmptyArrays: true,
    },
  },
  {
    $lookup: {
      from: "reviews",
      let: { reference: "$_id" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [{ $toString: "$orderId" }, { $toString: "$$reference" }],
            },
          },
        },
        { $limit: 1 },
        { $project: { _id: 1 } },
      ],
      as: "existingReviews",
    },
  },
  {
    $addFields: {
      hasReview: {
        $gt: [{ $size: "$existingReviews" }, 0],
      },
    },
  },
  {
    $project: {
      _id: 1,
      listingId: 1,
      listingTitle: 1,
      listing: 1,
      seller: 1,
      sellerId: 1,
      amount: 1,
      totalAmount: 1,
      status: 1,
      paymentStatus: 1,
      paymentMethod: 1,
      shippingAddress: 1,
      createdAt: 1,
      updatedAt: 1,
      confirmedAt: 1,
      shippedAt: 1,
      deliveredAt: 1,
      cancelledAt: 1,
      refundedAt: 1,
      refundStatus: 1,
      refundReason: 1,
      refundRequestedAt: 1,
      refundReviewedAt: 1,
      hasReview: 1,
    },
  },
];

router.get("/orders", async (req, res): Promise<void> => {
  try {
    const userId = req.user!.id;

    const page = Number(req.query.page ?? 1);
    const limit = 10;

    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
      res.status(400).json({
        success: false,
        message: "Invalid page number",
      });
      return;
    }

    const filter: Document = {
      buyerId: { $in: referenceIds(userId) },
    };

    const status = typeof req.query.status === "string" ? req.query.status : "";

    if (status && status !== "all") {
      if (!orderStatuses.includes(status)) {
        res.status(400).json({
          success: false,
          message: "Invalid order status",
        });
        return;
      }

      filter.status = status;
    }

    const collection = getDB().collection("orders");

    const [total, orders] = await Promise.all([
      collection.countDocuments(filter),
      collection
        .aggregate([
          { $match: filter },
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          ...orderStages,
        ])
        .toArray(),
    ]);

    res.json({
      success: true,
      orders,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error("Buyer Orders Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve orders",
    });
  }
});

purchaseRouter.get("/orders/:id", async (req, res): Promise<void> => {
  try {
    const id = req.params.id;

    if (!ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
      return;
    }

    const [order] = await getDB()
      .collection("orders")
      .aggregate([
        {
          $match: {
            _id: new ObjectId(id),
            buyerId: { $in: referenceIds(req.user!.id) },
          },
        },
        ...orderStages,
      ])
      .toArray();

    if (!order) {
      res.status(404).json({
        success: false,
        message: "Order not found",
      });
      return;
    }

    res.json({
      success: true,
      order,
    });
  } catch (error) {
    console.error("Order Details Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve order details",
    });
  }
});

purchaseRouter.patch(
  "/orders/:id/delivered",
  async (req, res): Promise<void> => {
    try {
      const id = req.params.id;

      if (!ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid order ID",
        });
        return;
      }

      const now = new Date();

      const result = await getDB()
        .collection("orders")
        .updateOne(
          {
            _id: new ObjectId(id),
            buyerId: { $in: referenceIds(req.user!.id) },
            status: "shipped",
            paymentStatus: "paid",
            refundStatus: {
              $nin: ["pending", "approved"],
            },
          },
          {
            $set: {
              status: "delivered",
              deliveredAt: now,
              updatedAt: now,
            },
          },
        );

      if (!result.matchedCount) {
        res.status(409).json({
          success: false,
          message:
            "Only your paid, shipped orders without an active refund can be marked as delivered",
        });
        return;
      }

      if (req.user?.id && typeof req.params.id === "string") {
        await notifyOrderStatus({
          orderId: req.params.id,
          buyerId: req.user.id,
          status: "delivered",
          eventId: "delivered",
        });
      }

      res.json({
        success: true,
        message: "Order marked as delivered",
      });
    } catch (error) {
      console.error("Mark Delivered Error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to update order",
      });
    }
  },
);

purchaseRouter.post("/orders/:id/review", async (req, res): Promise<void> => {
  try {
    const id = req.params.id;
    const rating = req.body?.rating;

    const comment =
      typeof req.body?.comment === "string" ? req.body.comment.trim() : "";

    if (
      !ObjectId.isValid(id) ||
      !Number.isInteger(rating) ||
      rating < 1 ||
      rating > 5 ||
      comment.length < 5 ||
      comment.length > 1000
    ) {
      res.status(400).json({
        success: false,
        message:
          "Provide a rating from 1 to 5 and a comment of 5 to 1000 characters",
      });
      return;
    }

    const db = getDB();
    const orderId = new ObjectId(id);

    const order = await db.collection("orders").findOne({
      _id: orderId,
      buyerId: { $in: referenceIds(req.user!.id) },
      status: "delivered",
      paymentStatus: "paid",
      refundStatus: {
        $nin: ["pending", "approved"],
      },
    });

    if (!order) {
      res.status(403).json({
        success: false,
        message: "You can only review your eligible delivered orders",
      });
      return;
    }

    const reviews = db.collection("reviews");

    await reviews.createIndex({ orderId: 1 }, { unique: true });

    const existing = await reviews.findOne({
      orderId: { $in: [orderId, id] },
    });

    if (existing) {
      res.status(409).json({
        success: false,
        message: "You have already reviewed this order",
      });
      return;
    }

    const now = new Date();

    await reviews.insertOne({
      orderId,
      reviewerId: req.user!.id,
      sellerId: order.sellerId,
      listingId: order.listingId,
      rating,
      comment,
      createdAt: now,
      updatedAt: now,
    });

    res.status(201).json({
      success: true,
      message: "Review submitted successfully",
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      res.status(409).json({
        success: false,
        message: "A review already exists for this order",
      });
      return;
    }

    console.error("Review Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to submit review",
    });
  }
});

router.get("/wishlist", async (req, res): Promise<void> => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });

      return;
    }

    const items = await getDB()
      .collection("wishlists")
      .aggregate([
        ...getWishlistStages(userId),

        ...listingLookup,

        {
          $project: {
            _id: 1,
            listingId: 1,
            createdAt: 1,
            listing: {
              $cond: [
                {
                  $and: [
                    {
                      $in: ["$listing.status", ["active", "approved"]],
                    },
                    {
                      $ne: [
                        {
                          $ifNull: ["$listing.adminRemoved", false],
                        },
                        true,
                      ],
                    },
                  ],
                },
                "$listing",
                "$$REMOVE",
              ],
            },
          },
        },
      ])
      .toArray();

    res.status(200).json({
      success: true,
      count: items.length,
      items,
    });
  } catch (error) {
    console.error("Wishlist retrieval error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve wishlist",
    });
  }
});

router.get("/wishlist/:id", async (req, res): Promise<void> => {
  try {
    const id = req.params.id;

    if (!ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
      return;
    }

    const item = await getDB()
      .collection("wishlists")
      .findOne({
        userId: { $in: referenceIds(req.user!.id) },
        listingId: { $in: referenceIds(id) },
      });

    res.json({
      success: true,
      saved: Boolean(item),
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to check wishlist",
    });
  }
});

router.post("/wishlist/:id", async (req, res): Promise<void> => {
  try {
    const id = req.params.id;

    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });

      return;
    }

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });

      return;
    }

    const db = getDB();

    const listingObjectId = new ObjectId(id);

    const listingId = listingObjectId.toHexString();

    const listing = await db.collection("listings").findOne({
      _id: listingObjectId,
      ...publicFilter,
    });

    if (!listing) {
      res.status(404).json({
        success: false,
        message: "Listing is no longer available",
      });

      return;
    }

    const wishlists = db.collection("wishlists");

    await wishlists.createIndex(
      {
        userId: 1,
        listingId: 1,
      },
      {
        unique: true,
      },
    );

    const existing = await wishlists.findOne({
      userId: {
        $in: referenceIds(userId),
      },
      listingId: {
        $in: referenceIds(listingId),
      },
    });

    if (existing) {
      res.status(200).json({
        success: true,
        saved: true,
        message: "Product is already in your wishlist",
      });

      return;
    }

    try {
      await wishlists.updateOne(
        {
          userId,
          listingId,
        },
        {
          $setOnInsert: {
            userId,
            listingId,
            createdAt: new Date(),
          },
        },
        {
          upsert: true,
        },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) {
        throw error;
      }

      const savedItem = await wishlists.findOne({
        userId,
        listingId,
      });

      if (!savedItem) {
        throw error;
      }
    }

    res.status(200).json({
      success: true,
      saved: true,
      message: "Product saved to wishlist",
    });
  } catch (error) {
    console.error("Wishlist save error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to save product",
    });
  }
});
router.delete("/wishlist/:id", async (req, res): Promise<void> => {
  try {
    const id = req.params.id;

    if (!ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
      return;
    }

    await getDB()
      .collection("wishlists")
      .deleteMany({
        userId: { $in: referenceIds(req.user!.id) },
        listingId: { $in: referenceIds(id) },
      });

    res.json({
      success: true,
      saved: false,
      message: "Product removed from wishlist",
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to remove product",
    });
  }
});

router.get("/reviews", async (req, res): Promise<void> => {
  try {
    const userId = req.user!.id;

    const reviews = await getDB()
      .collection("reviews")
      .aggregate([
        {
          $match: {
            reviewerId: {
              $in: referenceIds(userId),
            },
          },
        },
        {
          $sort: {
            createdAt: -1,
            _id: -1,
          },
        },
        ...listingLookup,
        {
          $project: {
            _id: 1,
            orderId: 1,
            listingId: 1,
            listingTitle: {
              $ifNull: ["$listing.title", "Marketplace Product"],
            },
            rating: 1,
            comment: 1,
            status: 1,
            adminRemoved: 1,
            isRemoved: 1,
            isDeleted: 1,
            createdAt: 1,
            updatedAt: 1,
          },
        },
      ])
      .toArray();

    const totalReviews = reviews.length;

    const validRatings = reviews.filter(
      (review) =>
        typeof review.rating === "number" &&
        review.rating >= 1 &&
        review.rating <= 5,
    );

    const averageRating = validRatings.length
      ? validRatings.reduce((total, review) => total + review.rating, 0) /
        validRatings.length
      : 0;

    res.status(200).json({
      success: true,
      statistics: {
        totalReviews,
        averageRating: Number(averageRating.toFixed(1)),
        fiveStarReviews: validRatings.filter((review) => review.rating === 5)
          .length,
      },
      reviews,
    });
  } catch (error) {
    console.error("Buyer Reviews Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve your reviews",
    });
  }
});

type BuyerProfileDocument = {
  _id: ObjectId | string;
  name?: string;
  email?: string;
  profileImage?: string | null;
  phone?: string;
  address?: string;
  role?: string;
  isBanned?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
};

const buyerProfileProjection = {
  _id: 1,
  name: 1,
  email: 1,
  profileImage: 1,
  phone: 1,
  address: 1,
  role: 1,
  createdAt: 1,
  updatedAt: 1,
};

const formatBuyerProfile = (user: BuyerProfileDocument) => ({
  _id: user._id.toString(),
  name: user.name ?? "",
  email: user.email ?? "",
  profileImage: user.profileImage ?? "",
  phone: user.phone ?? "",
  address: user.address ?? "",
  role: user.role ?? "user",
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const isValidProfileImage = (value: string) => {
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

router.get("/profile", async (req, res): Promise<void> => {
  try {
    const user = await getDB()
      .collection<BuyerProfileDocument>("users")
      .findOne(
        {
          _id: {
            $in: referenceIds(req.user!.id),
          },
          role: "user",
          isBanned: { $ne: true },
        },
        {
          projection: buyerProfileProjection,
        },
      );

    if (!user) {
      res.status(404).json({
        success: false,
        message: "Profile not found",
      });
      return;
    }

    res.status(200).json({
      success: true,
      profile: formatBuyerProfile(user),
    });
  } catch (error) {
    console.error("Buyer Profile Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve profile",
    });
  }
});

router.patch("/profile", async (req, res): Promise<void> => {
  try {
    const body = req.body ?? {};

    if (
      typeof body.name !== "string" ||
      typeof body.profileImage !== "string" ||
      typeof body.phone !== "string" ||
      typeof body.address !== "string"
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid profile information",
      });
      return;
    }

    const name = body.name.trim();
    const profileImage = body.profileImage.trim();
    const phone = body.phone.trim();
    const address = body.address.trim();

    if (name.length < 2 || name.length > 100) {
      res.status(400).json({
        success: false,
        message: "Name must contain 2 to 100 characters",
      });
      return;
    }

    if (
      phone &&
      (!/^\+?[0-9\s()-]{7,20}$/.test(phone) ||
        phone.replace(/\D/g, "").length < 7 ||
        phone.replace(/\D/g, "").length > 15)
    ) {
      res.status(400).json({
        success: false,
        message: "Please provide a valid phone number",
      });
      return;
    }

    if (address.length > 500) {
      res.status(400).json({
        success: false,
        message: "Address cannot exceed 500 characters",
      });
      return;
    }

    if (profileImage.length > 2048 || !isValidProfileImage(profileImage)) {
      res.status(400).json({
        success: false,
        message: "Please provide a valid profile image URL",
      });
      return;
    }

    const users = getDB().collection<BuyerProfileDocument>("users");

    const filter = {
      _id: {
        $in: referenceIds(req.user!.id),
      },
      role: "user",
      isBanned: { $ne: true },
    };

    const result = await users.updateOne(filter, {
      $set: {
        name,
        profileImage: profileImage || null,
        phone,
        address,
        updatedAt: new Date(),
      },
    });

    if (!result.matchedCount) {
      res.status(404).json({
        success: false,
        message: "Profile not found",
      });
      return;
    }

    const updatedUser = await users.findOne(filter, {
      projection: buyerProfileProjection,
    });

    if (!updatedUser) {
      res.status(404).json({
        success: false,
        message: "Profile not found",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      profile: formatBuyerProfile(updatedUser),
    });
  } catch (error) {
    console.error("Update Buyer Profile Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to update profile",
    });
  }
});

router.use(purchaseRouter);

export default router;
