import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireAdmin);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

function positiveNumber(
  value: unknown,
  fallback: number,
  maximum: number
) {
  const number = Number(value);

  return Number.isInteger(number) && number > 0
    ? Math.min(number, maximum)
    : fallback;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function lookup(
  collection: string,
  field: string,
  alias: string,
  projection: Document
): Document[] {
  return [
    {
      $lookup: {
        from: collection,
        let: {
          reference: {
            $convert: {
              input: `$${field}`,
              to: "string",
              onError: null,
              onNull: null
            }
          }
        },
        pipeline: [
          {
            $match: {
              $expr: {
                $eq: [
                  { $toString: "$_id" },
                  "$$reference"
                ]
              }
            }
          },
          {
            $project: projection
          },
          {
            $limit: 1
          }
        ],
        as: alias
      }
    },
    {
      $unwind: {
        path: `$${alias}`,
        preserveNullAndEmptyArrays: true
      }
    }
  ];
}

const informationStages: Document[] = [
  ...lookup("users", "buyerId", "buyer", {
    name: 1,
    email: 1,
    profileImage: 1
  }),

  ...lookup("users", "sellerId", "seller", {
    name: 1,
    email: 1,
    businessName: 1,
    profileImage: 1
  }),

  ...lookup("listings", "listingId", "listing", {
    title: 1,
    images: 1,
    price: 1
  }),

  ...lookup("orders", "orderId", "order", {
    status: 1,
    paymentStatus: 1,
    refundStatus: 1,
    refundReason: 1,
    refundAdminNote: 1,
    refundRequestedAt: 1,
    refundReviewedAt: 1,
    refundedAt: 1
  }),

  {
    $project: {
      _id: 1,
      orderId: 1,
      listingId: 1,
      buyerId: 1,
      sellerId: 1,
      transactionId: 1,

      amount: {
        $convert: {
          input: "$amount",
          to: "double",
          onError: null,
          onNull: null
        }
      },

      currency: {
        $toUpper: {
          $ifNull: ["$currency", "BDT"]
        }
      },

      method: {
        $ifNull: [
          "$method",
          {
            $ifNull: ["$paymentMethod", "Unknown"]
          }
        ]
      },

      status: 1,
      createdAt: 1,
      updatedAt: 1,
      paidAt: 1,
      refundedAt: 1,
      stripeRefundId: 1,
      stripeRefundStatus: 1,

      buyer: 1,
      seller: 1,
      listing: 1,
      order: 1,

      refundStatus: {
        $ifNull: ["$order.refundStatus", "none"]
      }
    }
  }
];

router.get("/", async (req, res): Promise<void> => {
  try {
    const page = positiveNumber(req.query.page, 1, 100000);

    const limit = positiveNumber(req.query.limit, 10, 50);

    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim().slice(0, 100)
        : "";

    const status =
      typeof req.query.status === "string"
        ? req.query.status.trim().toLowerCase()
        : "all";

    const filter: Document = {};

    const allowedStatuses = [
      "paid",
      "pending",
      "failed",
      "refunded",
      "cancelled",
      "expired",
      "unpaid"
    ];

    if (status !== "all") {
      if (!allowedStatuses.includes(status)) {
        res.status(400).json({
          success: false,
          message: "Invalid payment status"
        });
        return;
      }

      filter.status = status;
    }

    if (search) {
      const conditions: Document[] = [
        {
          transactionId: {
            $regex: escapeRegex(search),
            $options: "i"
          }
        },
        {
          orderId: search
        }
      ];

      if (ObjectId.isValid(search)) {
        const id = new ObjectId(search);

        conditions.push(
          { _id: id },
          { orderId: id },
          { listingId: id },
          { buyerId: id },
          { sellerId: id }
        );
      }

      filter.$or = conditions;
    }

    const payments = getDB().collection("payments");

    const [transactions, total, statistics] = await Promise.all([
      payments
        .aggregate([
          { $match: filter },
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          ...informationStages
        ])
        .toArray(),

      payments.countDocuments(filter),

      payments
        .aggregate([
          {
            $set: {
              numericAmount: {
                $convert: {
                  input: "$amount",
                  to: "decimal",
                  onError: null,
                  onNull: null
                }
              }
            }
          },
          {
            $group: {
              _id: {
                $toUpper: {
                  $ifNull: ["$currency", "BDT"]
                }
              },

              totalTransactions: {
                $sum: 1
              },

              paidPayments: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "paid"] },
                    1,
                    0
                  ]
                }
              },

              pendingPayments: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "pending"] },
                    1,
                    0
                  ]
                }
              },

              failedPayments: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "failed"] },
                    1,
                    0
                  ]
                }
              },

              refundedPayments: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "refunded"] },
                    1,
                    0
                  ]
                }
              },

              totalPaidAmount: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "paid"] },
                    "$numericAmount",
                    0
                  ]
                }
              },

              totalRefundedAmount: {
                $sum: {
                  $cond: [
                    { $eq: ["$status", "refunded"] },
                    "$numericAmount",
                    0
                  ]
                }
              },

              invalidAmounts: {
                $sum: {
                  $cond: [
                    { $eq: ["$numericAmount", null] },
                    1,
                    0
                  ]
                }
              }
            }
          },
          {
            $project: {
              _id: 0,
              currency: "$_id",
              totalTransactions: 1,
              paidPayments: 1,
              pendingPayments: 1,
              failedPayments: 1,
              refundedPayments: 1,
              invalidAmounts: 1,

              totalPaidAmount: {
                $toDouble: "$totalPaidAmount"
              },

              totalRefundedAmount: {
                $toDouble: "$totalRefundedAmount"
              }
            }
          }
        ])
        .toArray()
    ]);

    res.status(200).json({
      success: true,
      statistics,
      transactions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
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

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid transaction ID"
      });
      return;
    }

    const [transaction] = await getDB()
      .collection("payments")
      .aggregate([
        {
          $match: {
            _id: new ObjectId(id)
          }
        },
        ...informationStages
      ])
      .toArray();

    if (!transaction) {
      res.status(404).json({
        success: false,
        message: "Transaction not found"
      });
      return;
    }

    res.status(200).json({
      success: true,
      transaction
    });
  } catch (error) {
    console.error("Transaction Details Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve transaction details"
    });
  }
});

export default router;