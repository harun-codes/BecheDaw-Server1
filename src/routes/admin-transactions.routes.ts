
import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireAdmin);

const PAYMENT_STATUSES = [
  "unpaid",
  "paid",
  "failed",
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

const formatPaymentRecord = (order: any) => ({
  id: String(order._id),
  orderReference: String(order._id),
  amount: order.amount ?? null,
  currency: order.currency ?? null,
  paymentStatus: order.paymentStatus ?? "unknown",
  paymentMethod: order.paymentMethod ?? null,
  paymentReference: order.paymentReference ?? null,
  refundStatus: order.refundStatus ?? "none",
  refundReason: order.refundReason ?? null,
  refundRequestedAt: order.refundRequestedAt ?? null,
  refundReviewedAt: order.refundReviewedAt ?? null,
  refundAdminNote: order.refundAdminNote ?? null,
  buyer: order.buyer,
  seller: order.seller,
  listing: order.listing,
  createdAt: order.createdAt ?? null,
  updatedAt: order.updatedAt ?? null
});

router.get("/stats", async (_req, res): Promise<void> => {
  try {
    const orders = getDB().collection("orders");

    const [
      totalOrders,
      paidOrders,
      unpaidOrders,
      failedOrders,
      refundedOrders,
      pendingRefundRequests,
      approvedRefundRequests
    ] = await Promise.all([
      orders.countDocuments({}),
      orders.countDocuments({ paymentStatus: "paid" }),
      orders.countDocuments({ paymentStatus: "unpaid" }),
      orders.countDocuments({ paymentStatus: "failed" }),
      orders.countDocuments({ paymentStatus: "refunded" }),
      orders.countDocuments({ refundStatus: "pending" }),
      orders.countDocuments({ refundStatus: "approved" })
    ]);

    res.status(200).json({
      success: true,
      statistics: {
        totalOrders,
        paidOrders,
        unpaidOrders,
        failedOrders,
        refundedOrders,
        pendingRefundRequests,
        approvedRefundRequests
      },
      dataSource: "orders",
      message: "Payment statistics are derived from existing order records."
    });
  } catch (error) {
    console.error("Admin Transaction Statistics Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve transaction statistics"
    });
  }
});

router.get("/", async (req, res): Promise<void> => {
  try {
    const db = getDB();
    const ordersCollection = db.collection("orders");

    const search = getQueryString(req.query.search);
    const paymentStatus = getQueryString(req.query.paymentStatus);
    const refundStatus = getQueryString(req.query.refundStatus);

    const dateFrom = getQueryString(req.query.dateFrom);
    const dateTo = getQueryString(req.query.dateTo);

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
      !/^[a-zA-Z0-9_-]{1,30}$/.test(refundStatus)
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
        message: "Dates must be valid and use YYYY-MM-DD format"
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
        message: "Start date cannot be after end date"
      });
      return;
    }

    const filter: Record<string, any> = {};

    if (paymentStatus && paymentStatus !== "all") {
      filter.paymentStatus = paymentStatus;
    }

    if (refundStatus && refundStatus !== "all") {
      filter.refundStatus = refundStatus;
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

      const userConditions: Record<string, any>[] = [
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
        userConditions.push({
          _id: new ObjectId(search)
        });
      }

      const [matchingUsers, matchingListings] = await Promise.all([
        db.collection("users")
          .find({
            role: { $ne: "admin" },
            $or: userConditions
          })
          .project({ _id: 1 })
          .limit(100)
          .toArray(),

        db.collection("listings")
          .find({
            title: {
              $regex: escapedSearch,
              $options: "i"
            }
          })
          .project({ _id: 1 })
          .limit(100)
          .toArray()
      ]);

      const userReferences = getReferenceValues(
        matchingUsers.map((user) => user._id)
      );

      const listingReferences = getReferenceValues(
        matchingListings.map((listing) => listing._id)
      );

      const searchConditions: Record<string, any>[] = [];

      if (ObjectId.isValid(search)) {
        searchConditions.push({
          _id: new ObjectId(search)
        });
      }

      if (userReferences.length > 0) {
        searchConditions.push(
          { buyerId: { $in: userReferences } },
          { sellerId: { $in: userReferences } }
        );
      }

      if (listingReferences.length > 0) {
        searchConditions.push({
          listingId: { $in: listingReferences }
        });
      }

      if (searchConditions.length === 0) {
        filter._id = { $exists: false };
      } else {
        filter.$or = searchConditions;
      }
    }

    const skip = (page - 1) * limit;

    const [total, orders] = await Promise.all([
      ordersCollection.countDocuments(filter),

      ordersCollection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray()
    ]);

    const enrichedOrders = await enrichOrders(orders);

    const transactions = enrichedOrders.map(formatPaymentRecord);

    res.status(200).json({
      success: true,
      count: transactions.length,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      transactions,
      dataSource: "orders"
    });
  } catch (error) {
    console.error("Admin Transactions Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve transactions"
    });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const { id } = req.params;

    if (
      typeof id !== "string" ||
      !ObjectId.isValid(id)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid order reference"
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
        message: "Payment record not found"
      });
      return;
    }

    const [enrichedOrder] = await enrichOrders([order]);

    res.status(200).json({
      success: true,
      transaction: formatPaymentRecord(enrichedOrder),
      dataSource: "orders"
    });
  } catch (error) {
    console.error("Admin Transaction Details Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve payment record details"
    });
  }
});

export default router;
