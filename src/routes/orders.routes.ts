import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";

const router = Router();

router.use(authenticate);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

const getIdString = (value: unknown): string => {
  if (value instanceof ObjectId) {
    return value.toHexString();
  }

  return typeof value === "string" ? value.trim() : "";
};

const getReferenceValues = (
  values: unknown[]
): Array<string | ObjectId> => {
  const strings = [
    ...new Set(values.map(getIdString).filter(Boolean))
  ];

  const objectIds = strings
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  return [...strings, ...objectIds];
};

const getPositiveInteger = (
  value: unknown,
  fallback: number,
  maximum: number
): number => {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed < 1) {
    return fallback;
  }

  return Math.min(parsed, maximum);
};

const blockedRefundStatuses = [
  "pending",
  "approved",
  "completed",
  "refunded"
];

const blockedOrderStatuses = [
  "cancelled",
  "canceled",
  "refunded"
];

const enrichOrders = async (orders: any[]) => {
  if (orders.length === 0) {
    return [];
  }

  const db = getDB();

  const userReferences = getReferenceValues(
    orders.flatMap((order) => [
      order.buyerId,
      order.sellerId
    ])
  );

  const listingReferences = getReferenceValues(
    orders.map((order) => order.listingId)
  );

  const [users, listings] = await Promise.all([
    userReferences.length > 0
      ? db.collection("users")
          .find({
            _id: { $in: userReferences }
          } as any)
          .project({
            name: 1,
            email: 1,
            phone: 1,
            profileImage: 1,
            businessName: 1
          })
          .toArray()
      : Promise.resolve([]),

    listingReferences.length > 0
      ? db.collection("listings")
          .find({
            _id: { $in: listingReferences }
          } as any)
          .project({
            title: 1,
            images: 1,
            price: 1,
            location: 1,
            condition: 1,
            status: 1
          })
          .toArray()
      : Promise.resolve([])
  ]);

  const userMap = new Map<string, any>();
  const listingMap = new Map<string, any>();

  for (const user of users) {
    userMap.set(String(user._id), user);
  }

  for (const listing of listings) {
    listingMap.set(String(listing._id), listing);
  }

  return orders.map((order) => ({
    ...order,
    buyer: userMap.get(getIdString(order.buyerId)) ?? null,
    seller: userMap.get(getIdString(order.sellerId)) ?? null,
    listing: listingMap.get(getIdString(order.listingId)) ?? null
  }));
};

router.get("/my", async (req, res): Promise<void> => {
  try {
    const buyerId = req.user?.id;

    if (!buyerId) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    const buyerReferences = getReferenceValues([buyerId]);

    const page = getPositiveInteger(
      req.query.page,
      1,
      1000000
    );

    const limit = getPositiveInteger(
      req.query.limit,
      10,
      100
    );

    const filter = {
      buyerId: {
        $in: buyerReferences
      }
    };

    const ordersCollection = getDB().collection("orders");

    const [total, orders] = await Promise.all([
      ordersCollection.countDocuments(filter),

      ordersCollection
        .find(filter)
        .sort({
          createdAt: -1,
          _id: -1
        })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray()
    ]);

    const enrichedOrders = await enrichOrders(orders);

    res.status(200).json({
      success: true,
      count: enrichedOrders.length,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      orders: enrichedOrders
    });
  } catch (error) {
    console.error("Buyer Orders Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve your orders"
    });
  }
});

router.post(
  "/:id/refund-request",
  async (req, res): Promise<void> => {
    try {
      const buyerId = req.user?.id;
      const { id } = req.params;

      if (!buyerId) {
        res.status(401).json({
          success: false,
          message: "Authentication required"
        });
        return;
      }

      if (
        typeof id !== "string" ||
        !ObjectId.isValid(id)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid order ID"
        });
        return;
      }

      const refundReason =
        typeof req.body?.refundReason === "string" &&
        req.body.refundReason.trim()
          ? req.body.refundReason.trim()
          : typeof req.body?.reason === "string"
            ? req.body.reason.trim()
            : "";

      if (!refundReason) {
        res.status(400).json({
          success: false,
          message: "Refund reason is required"
        });
        return;
      }

      if (refundReason.length > 1000) {
        res.status(400).json({
          success: false,
          message:
            "Refund reason cannot exceed 1000 characters"
        });
        return;
      }

      const db = getDB();

      const ordersCollection = db.collection("orders");

      const buyerReferences = getReferenceValues([
        buyerId
      ]);

      const orderId = new ObjectId(id);

      const ownershipFilter = {
        _id: orderId,
        buyerId: {
          $in: buyerReferences
        }
      };

      const order = await ordersCollection.findOne(
        ownershipFilter
      );

      if (!order) {
        res.status(404).json({
          success: false,
          message: "Order not found"
        });
        return;
      }

      if (
        order.paymentStatus === "refunded" ||
        order.status === "refunded" ||
        ["completed", "refunded"].includes(
          order.refundStatus
        )
      ) {
        res.status(409).json({
          success: false,
          message:
            "This order has already been refunded"
        });
        return;
      }

      if (order.paymentStatus !== "paid") {
        res.status(409).json({
          success: false,
          message:
            "Only paid orders are eligible for refund requests"
        });
        return;
      }

      if (
        blockedOrderStatuses.includes(order.status)
      ) {
        res.status(409).json({
          success: false,
          message:
            "This order is not eligible for a refund request"
        });
        return;
      }

      if (
        ["pending", "approved"].includes(
          order.refundStatus
        )
      ) {
        res.status(409).json({
          success: false,
          message:
            "A refund request already exists for this order"
        });
        return;
      }

      const now = new Date();

      const result = await ordersCollection.updateOne(
        {
          ...ownershipFilter,

          paymentStatus: "paid",

          status: {
            $nin: blockedOrderStatuses
          },

          refundStatus: {
            $nin: blockedRefundStatuses
          }
        },
        {
          $set: {
            refundStatus: "pending",
            refundReason,
            refundRequestedAt: now,
            refundAdminNote: null,
            refundReviewedAt: null,
            updatedAt: now
          }
        }
      );

      if (result.modifiedCount !== 1) {
        res.status(409).json({
          success: false,
          message:
            "Refund request could not be submitted. Please refresh and try again."
        });
        return;
      }

      const updatedOrder = await ordersCollection.findOne(
        ownershipFilter
      );

      if (!updatedOrder) {
        res.status(404).json({
          success: false,
          message: "Updated order not found"
        });
        return;
      }

      const [enrichedOrder] = await enrichOrders([
        updatedOrder
      ]);

      res.status(201).json({
        success: true,
        message:
          "Refund request submitted successfully",
        order: enrichedOrder
      });
    } catch (error) {
      console.error("Refund Request Error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to submit refund request"
      });
    }
  }
);

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const buyerId = req.user?.id;
    const { id } = req.params;

    if (!buyerId) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    if (
      typeof id !== "string" ||
      !ObjectId.isValid(id)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid order ID"
      });
      return;
    }

    const buyerReferences = getReferenceValues([
      buyerId
    ]);

    const order = await getDB()
      .collection("orders")
      .findOne({
        _id: new ObjectId(id),
        buyerId: {
          $in: buyerReferences
        }
      });

    if (!order) {
      res.status(404).json({
        success: false,
        message: "Order not found"
      });
      return;
    }

    const [enrichedOrder] = await enrichOrders([
      order
    ]);

    res.status(200).json({
      success: true,
      order: enrichedOrder
    });
  } catch (error) {
    console.error("Buyer Order Details Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve order details"
    });
  }
});

export default router;