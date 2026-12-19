import { Router } from "express";
import type { Request, Response } from "express";
import { ObjectId, type Document } from "mongodb";

import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import {
  requireBuyer,
  requireApprovedSeller
} from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

type PaymentView = "buyer" | "seller";

const PAYMENT_STATUSES = [
  "pending",
  "paid",
  "failed",
  "refunded"
];

const referenceIds = (id: string) =>
  ObjectId.isValid(id)
    ? [id, new ObjectId(id)]
    : [id];

const getQueryString = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const amountExpression = {
  $convert: {
    input: "$amount",
    to: "double",
    onError: 0,
    onNull: 0
  }
};

const paymentInformationStages: Document[] = [
  {
    $lookup: {
      from: "orders",
      let: {
        reference: "$orderId"
      },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [
                { $toString: "$_id" },
                { $toString: "$$reference" }
              ]
            }
          }
        },
        {
          $project: {
            _id: 1,
            listingTitle: 1,
            status: 1,
            paymentStatus: 1,
            refundStatus: 1,
            refundRequestedAt: 1,
            refundReviewedAt: 1,
            refundedAt: 1,
            createdAt: 1,
            confirmedAt: 1,
            shippedAt: 1,
            deliveredAt: 1
          }
        }
      ],
      as: "order"
    }
  },

  {
    $unwind: {
      path: "$order",
      preserveNullAndEmptyArrays: true
    }
  },

  {
    $lookup: {
      from: "listings",
      let: {
        reference: "$listingId"
      },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [
                { $toString: "$_id" },
                { $toString: "$$reference" }
              ]
            }
          }
        },
        {
          $project: {
            _id: 1,
            title: 1,
            images: 1,
            condition: 1,
            location: 1,
            status: 1
          }
        }
      ],
      as: "listing"
    }
  },

  {
    $unwind: {
      path: "$listing",
      preserveNullAndEmptyArrays: true
    }
  },

  {
    $lookup: {
      from: "users",
      let: {
        reference: "$buyerId"
      },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [
                { $toString: "$_id" },
                { $toString: "$$reference" }
              ]
            }
          }
        },
        {
          $project: {
            _id: 1,
            name: 1,
            profileImage: 1,
            image: 1
          }
        }
      ],
      as: "buyer"
    }
  },

  {
    $unwind: {
      path: "$buyer",
      preserveNullAndEmptyArrays: true
    }
  },

  {
    $lookup: {
      from: "users",
      let: {
        reference: "$sellerId"
      },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [
                { $toString: "$_id" },
                { $toString: "$$reference" }
              ]
            }
          }
        },
        {
          $project: {
            _id: 1,
            name: 1,
            businessName: 1,
            profileImage: 1,
            image: 1
          }
        }
      ],
      as: "seller"
    }
  },

  {
    $unwind: {
      path: "$seller",
      preserveNullAndEmptyArrays: true
    }
  },

  {
    $project: {
      _id: 1,
      orderId: 1,
      listingId: 1,
      transactionId: 1,
      buyerId: 1,
      sellerId: 1,

      amount: amountExpression,

      currency: {
        $ifNull: ["$currency", "BDT"]
      },

      method: 1,
      status: 1,
      createdAt: 1,
      paidAt: 1,
      updatedAt: 1,
      refundedAt: 1,

      listingTitle: {
        $ifNull: [
          "$order.listingTitle",
          {
            $ifNull: [
              "$listing.title",
              "Marketplace Product"
            ]
          }
        ]
      },

      refundStatus: {
        $ifNull: [
          "$order.refundStatus",
          "none"
        ]
      },

      orderStatus: "$order.status",

      order: 1,
      listing: 1,
      buyer: 1,
      seller: 1
    }
  }
];

const paymentStatisticsStages: Document[] = [
  {
    $group: {
      _id: null,

      totalTransactions: {
        $sum: 1
      },

      successfulPayments: {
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
            amountExpression,
            0
          ]
        }
      },

      totalPendingAmount: {
        $sum: {
          $cond: [
            { $eq: ["$status", "pending"] },
            amountExpression,
            0
          ]
        }
      },

      totalRefundedAmount: {
        $sum: {
          $cond: [
            { $eq: ["$status", "refunded"] },
            amountExpression,
            0
          ]
        }
      }
    }
  },

  {
    $project: {
      _id: 0,
      totalTransactions: 1,
      successfulPayments: 1,
      pendingPayments: 1,
      failedPayments: 1,
      refundedPayments: 1,
      totalPaidAmount: 1,
      totalPendingAmount: 1,
      totalRefundedAmount: 1
    }
  }
];

const emptyStatistics = {
  totalTransactions: 0,
  successfulPayments: 0,
  pendingPayments: 0,
  failedPayments: 0,
  refundedPayments: 0,
  totalPaidAmount: 0,
  totalPendingAmount: 0,
  totalRefundedAmount: 0
};

async function getPaymentHistory(
  req: Request,
  res: Response,
  view: PaymentView
): Promise<void> {
  try {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    const page = Number(req.query.page ?? 1);

    const limit = Number(req.query.limit ?? 10);

    const status = getQueryString(
      req.query.status
    );

    const search = getQueryString(
      req.query.search
    );

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid page number"
      });
      return;
    }

    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 50
    ) {
      res.status(400).json({
        success: false,
        message: "Limit must be between 1 and 50"
      });
      return;
    }

    if (
      status &&
      status !== "all" &&
      !PAYMENT_STATUSES.includes(status)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid payment status"
      });
      return;
    }

    if (search.length > 100) {
      res.status(400).json({
        success: false,
        message: "Search cannot exceed 100 characters"
      });
      return;
    }

    const ownershipFilter: Document =
      view === "buyer"
        ? {
            buyerId: {
              $in: referenceIds(userId)
            }
          }
        : {
            sellerId: {
              $in: referenceIds(userId)
            }
          };

    const filter: Document = {
      ...ownershipFilter
    };

    if (status && status !== "all") {
      filter.status = status;
    }

    if (search) {
      const escapedSearch = escapeRegex(search);

      const conditions: Document[] = [
        {
          transactionId: {
            $regex: escapedSearch,
            $options: "i"
          }
        }
      ];

      if (ObjectId.isValid(search)) {
        conditions.push(
          {
            _id: new ObjectId(search)
          },
          {
            orderId: {
              $in: referenceIds(search)
            }
          },
          {
            listingId: {
              $in: referenceIds(search)
            }
          }
        );
      }

      filter.$or = conditions;
    }

    const paymentsCollection =
      getDB().collection("payments");

    const skip = (page - 1) * limit;

    const [
      total,
      payments,
      statisticsResult
    ] = await Promise.all([
      paymentsCollection.countDocuments(filter),

      paymentsCollection
        .aggregate([
          {
            $match: filter
          },
          {
            $sort: {
              createdAt: -1,
              _id: -1
            }
          },
          {
            $skip: skip
          },
          {
            $limit: limit
          },
          ...paymentInformationStages
        ])
        .toArray(),

      paymentsCollection
        .aggregate([
          {
            $match: ownershipFilter
          },
          ...paymentStatisticsStages
        ])
        .toArray()
    ]);

    const statistics =
      statisticsResult[0] ?? emptyStatistics;

    res.status(200).json({
      success: true,

      message:
        view === "buyer"
          ? "Payment history retrieved successfully"
          : "Sales payment history retrieved successfully",

      view,

      statistics: {
        ...statistics,

        totalSpent:
          view === "buyer"
            ? statistics.totalPaidAmount
            : 0,

        totalSalesAmount:
          view === "seller"
            ? statistics.totalPaidAmount
            : 0
      },

      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(
          1,
          Math.ceil(total / limit)
        )
      },

      payments
    });
  } catch (error) {
    console.error(
      "Payment History Error:",
      error
    );

    res.status(500).json({
      success: false,
      message: "Unable to retrieve payment history"
    });
  }
}

async function getPaymentDetails(
  req: Request,
  res: Response,
  view: PaymentView
): Promise<void> {
  try {
    const userId = req.user?.id;

    const { id } = req.params;

    if (!userId) {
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
        message: "Invalid payment ID"
      });
      return;
    }

    const ownershipFilter: Document =
      view === "buyer"
        ? {
            buyerId: {
              $in: referenceIds(userId)
            }
          }
        : {
            sellerId: {
              $in: referenceIds(userId)
            }
          };

    const [payment] = await getDB()
      .collection("payments")
      .aggregate([
        {
          $match: {
            _id: new ObjectId(id),
            ...ownershipFilter
          }
        },
        ...paymentInformationStages
      ])
      .toArray();

    if (!payment) {
      res.status(404).json({
        success: false,
        message: "Payment record not found"
      });
      return;
    }

    res.status(200).json({
      success: true,
      payment
    });
  } catch (error) {
    console.error(
      "Payment Details Error:",
      error
    );

    res.status(500).json({
      success: false,
      message: "Unable to retrieve payment details"
    });
  }
}

router.get(
  "/buyer",
  requireBuyer,
  async (req, res): Promise<void> => {
    await getPaymentHistory(
      req,
      res,
      "buyer"
    );
  }
);

router.get(
  "/buyer/:id",
  requireBuyer,
  async (req, res): Promise<void> => {
    await getPaymentDetails(
      req,
      res,
      "buyer"
    );
  }
);

router.get(
  "/seller",
  requireApprovedSeller,
  async (req, res): Promise<void> => {
    await getPaymentHistory(
      req,
      res,
      "seller"
    );
  }
);

router.get(
  "/seller/purchases",
  requireApprovedSeller,
  async (req, res): Promise<void> => {
    await getPaymentHistory(
      req,
      res,
      "buyer"
    );
  }
);

router.get(
  "/seller/purchases/:id",
  requireApprovedSeller,
  async (req, res): Promise<void> => {
    await getPaymentDetails(
      req,
      res,
      "buyer"
    );
  }
);

router.get(
  "/seller/:id",
  requireApprovedSeller,
  async (req, res): Promise<void> => {
    await getPaymentDetails(
      req,
      res,
      "seller"
    );
  }
);

export default router;