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

const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
  "refunded"
];

const PAYMENT_STATUSES = [
  "unpaid",
  "paid",
  "failed",
  "refunded"
];

const REFUND_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "completed",
  "refunded"
];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const getQueryString = (value: unknown): string => {
  return typeof value === "string" ? value.trim() : "";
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

const getIdString = (value: unknown): string => {
  if (value instanceof ObjectId) {
    return value.toHexString();
  }

  if (typeof value === "string") {
    return value.trim();
  }

  return "";
};

const getReferenceValues = (
  values: unknown[]
): Array<string | ObjectId> => {
  const strings = [
    ...new Set(
      values
        .map(getIdString)
        .filter(Boolean)
    )
  ];

  const objectIds = strings
    .filter((id) => ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  return [...strings, ...objectIds];
};

const parseDateOnly = (
  value: string,
  endOfDay = false
): Date | null => {
  if (!DATE_PATTERN.test(value)) {
    return null;
  }

  const [year, month, day] = value.split("-").map(Number);

  const date = new Date(
    Date.UTC(
      year,
      month - 1,
      day,
      endOfDay ? 23 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 999 : 0
    )
  );

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return date;
};

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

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
            _id: {
              $in: userReferences
            }
          } as any)
          .project({
            name: 1,
            email: 1,
            phone: 1,
            address: 1,
            profileImage: 1,
            businessName: 1
          })
          .toArray()
      : Promise.resolve([]),

    listingReferences.length > 0
      ? db.collection("listings")
          .find({
            _id: {
              $in: listingReferences
            }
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

    buyer:
      userMap.get(getIdString(order.buyerId)) ?? null,

    seller:
      userMap.get(getIdString(order.sellerId)) ?? null,

    listing:
      listingMap.get(getIdString(order.listingId)) ?? null
  }));
};

router.get("/", async (req, res): Promise<void> => {
  try {
    const db = getDB();
    const ordersCollection = db.collection("orders");

    const search = getQueryString(req.query.search);

    const status = getQueryString(
      req.query.status
    );

    const paymentStatus = getQueryString(
      req.query.paymentStatus
    );

    const refundStatus = getQueryString(
      req.query.refundStatus
    );

    const dateFrom = getQueryString(
      req.query.dateFrom
    );

    const dateTo = getQueryString(
      req.query.dateTo
    );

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

    if (
      status &&
      status !== "all" &&
      !ORDER_STATUSES.includes(status)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid order status"
      });
      return;
    }

    if (
      paymentStatus &&
      paymentStatus !== "all" &&
      !PAYMENT_STATUSES.includes(paymentStatus)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid payment status"
      });
      return;
    }

    if (
      refundStatus &&
      refundStatus !== "all" &&
      refundStatus !== "none" &&
      !REFUND_STATUSES.includes(refundStatus)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid refund status"
      });
      return;
    }

    const startDate = dateFrom
      ? parseDateOnly(dateFrom)
      : null;

    const endDate = dateTo
      ? parseDateOnly(dateTo, true)
      : null;

    if (
      (dateFrom && !startDate) ||
      (dateTo && !endDate)
    ) {
      res.status(400).json({
        success: false,
        message:
          "Dates must be valid and use YYYY-MM-DD format"
      });
      return;
    }

    if (
      startDate &&
      endDate &&
      startDate > endDate
    ) {
      res.status(400).json({
        success: false,
        message:
          "Start date cannot be after end date"
      });
      return;
    }

    const filter: Record<string, any> = {};

    if (status && status !== "all") {
      filter.status = status;
    }

    if (
      paymentStatus &&
      paymentStatus !== "all"
    ) {
      filter.paymentStatus = paymentStatus;
    }

    if (
      refundStatus &&
      refundStatus !== "all"
    ) {
      if (refundStatus === "none") {
        filter.refundStatus = {
          $in: [null, "", "none"]
        };
      } else {
        filter.refundStatus = refundStatus;
      }
    }

    if (startDate || endDate) {
      filter.createdAt = {};

      if (startDate) {
        filter.createdAt.$gte = startDate;
      }

      if (endDate) {
        filter.createdAt.$lte = endDate;
      }
    }

    if (search) {
      const escapedSearch = escapeRegex(search);

      const userSearchConditions: Record<string, any>[] = [
        {
          name: {
            $regex: escapedSearch,
            $options: "i"
          }
        },
        {
          email: {
            $regex: escapedSearch,
            $options: "i"
          }
        },
        {
          businessName: {
            $regex: escapedSearch,
            $options: "i"
          }
        }
      ];

      if (ObjectId.isValid(search)) {
        userSearchConditions.push({
          _id: new ObjectId(search)
        });
      }

      const matchingUsers = await db
        .collection("users")
        .find({
          role: {
            $ne: "admin"
          },
          $or: userSearchConditions
        })
        .project({
          _id: 1
        })
        .limit(100)
        .toArray();

      const userReferences = getReferenceValues(
        matchingUsers.map((user) => user._id)
      );

      const searchConditions: Record<string, any>[] = [];

      if (ObjectId.isValid(search)) {
        searchConditions.push({
          _id: new ObjectId(search)
        });
      }

      if (userReferences.length > 0) {
        searchConditions.push(
          {
            buyerId: {
              $in: userReferences
            }
          },
          {
            sellerId: {
              $in: userReferences
            }
          }
        );
      }

      searchConditions.push({
        listingTitle: {
          $regex: escapedSearch,
          $options: "i"
        }
      });

      filter.$or = searchConditions;
    }

    const skip = (page - 1) * limit;

    const [total, orders] = await Promise.all([
      ordersCollection.countDocuments(filter),

      ordersCollection
        .find(filter)
        .sort({
          createdAt: -1,
          _id: -1
        })
        .skip(skip)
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
    console.error("Admin Orders Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve orders"
    });
  }
});

router.get(
  "/refund-requests",
  async (req, res): Promise<void> => {
    try {
      const db = getDB();

      const ordersCollection = db.collection("orders");

      const refundStatus =
        getQueryString(req.query.status) || "pending";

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

      if (
        refundStatus !== "all" &&
        !REFUND_STATUSES.includes(refundStatus)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid refund status"
        });
        return;
      }

      const filter: Record<string, any> = {
        refundStatus:
          refundStatus === "all"
            ? {
                $in: REFUND_STATUSES
              }
            : refundStatus
      };

      const skip = (page - 1) * limit;

      const [total, requests] = await Promise.all([
        ordersCollection.countDocuments(filter),

        ordersCollection
          .find(filter)
          .sort({
            refundRequestedAt: -1,
            createdAt: -1,
            _id: -1
          })
          .skip(skip)
          .limit(limit)
          .toArray()
      ]);

      const enrichedRequests = await enrichOrders(
        requests
      );

      res.status(200).json({
        success: true,
        count: enrichedRequests.length,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        refundRequests: enrichedRequests
      });
    } catch (error) {
      console.error(
        "Admin Refund Requests Error:",
        error
      );

      res.status(500).json({
        success: false,
        message: "Unable to retrieve refund requests"
      });
    }
  }
);

router.patch(
  "/:id/refund",
  async (req, res): Promise<void> => {
    try {
      const { id } = req.params;

      const adminId = req.user?.id;

      if (!adminId) {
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

      const action = getQueryString(
        req.body?.action
      ).toLowerCase();

      const adminNote = getQueryString(
        req.body?.adminNote
      );

      if (!["approve", "reject"].includes(action)) {
        res.status(400).json({
          success: false,
          message:
            "Action must be approve or reject"
        });
        return;
      }

      if (adminNote.length > 1000) {
        res.status(400).json({
          success: false,
          message:
            "Admin note cannot exceed 1000 characters"
        });
        return;
      }

      const db = getDB();

      const ordersCollection = db.collection("orders");

      const orderId = new ObjectId(id);

      const now = new Date();

      const newRefundStatus =
        action === "approve"
          ? "approved"
          : "rejected";

      const result = await ordersCollection.updateOne(
        {
          _id: orderId,
          refundStatus: "pending",
          paymentStatus: "paid",

          ...(action === "approve"
            ? {
                status: {
                  $nin: [
                    "cancelled",
                    "canceled",
                    "refunded"
                  ]
                }
              }
            : {})
        },
        {
          $set: {
            refundStatus: newRefundStatus,
            refundAdminNote: adminNote || null,
            refundReviewedBy: adminId,
            refundReviewedAt: now,
            updatedAt: now
          }
        }
      );

      if (result.modifiedCount !== 1) {
        const existingOrder =
          await ordersCollection.findOne({
            _id: orderId
          });

        if (!existingOrder) {
          res.status(404).json({
            success: false,
            message: "Order not found"
          });
          return;
        }

        if (
          existingOrder.paymentStatus === "refunded" ||
          existingOrder.status === "refunded" ||
          ["completed", "refunded"].includes(
            existingOrder.refundStatus
          )
        ) {
          res.status(409).json({
            success: false,
            message:
              "This order has already been refunded"
          });
          return;
        }

        if (
          existingOrder.paymentStatus !== "paid"
        ) {
          res.status(409).json({
            success: false,
            message:
              "Only paid orders can be reviewed for refunds"
          });
          return;
        }

        if (
          existingOrder.refundStatus !== "pending"
        ) {
          res.status(409).json({
            success: false,
            message:
              "This refund request has already been reviewed or is not pending"
          });
          return;
        }

        if (
          action === "approve" &&
          ["cancelled", "canceled"].includes(
            existingOrder.status
          )
        ) {
          res.status(409).json({
            success: false,
            message:
              "Cancelled orders cannot be approved for a refund through this workflow"
          });
          return;
        }

        res.status(409).json({
          success: false,
          message:
            "Unable to update refund request. Please refresh and try again."
        });
        return;
      }

      const updatedOrder =
        await ordersCollection.findOne({
          _id: orderId
        });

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

      res.status(200).json({
        success: true,

        message:
          action === "approve"
            ? "Refund request approved. Actual payment refund is not processed yet."
            : "Refund request rejected successfully.",

        order: enrichedOrder
      });
    } catch (error) {
      console.error(
        "Admin Refund Review Error:",
        error
      );

      res.status(500).json({
        success: false,
        message: "Unable to process refund decision"
      });
    }
  }
);

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const { id } = req.params;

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

    const order = await getDB()
      .collection("orders")
      .findOne({
        _id: new ObjectId(id)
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
    console.error(
      "Admin Order Details Error:",
      error
    );

    res.status(500).json({
      success: false,
      message: "Unable to retrieve order details"
    });
  }
});

export default router;