import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireApprovedSeller } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireApprovedSeller);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

const referenceIds = (id: string) =>
  ObjectId.isValid(id)
    ? [id, new ObjectId(id)]
    : [id];

const countIf = (condition: Document) => ({
  $sum: {
    $cond: [condition, 1, 0]
  }
});

const amountExpression = {
  $convert: {
    input: {
      $ifNull: [
        "$amount",
        { $ifNull: ["$totalAmount", 0] }
      ]
    },
    to: "double",
    onError: 0,
    onNull: 0
  }
};

const revenueExpression = {
  $sum: {
    $cond: [
      {
        $and: [
          { $eq: ["$paymentStatus", "paid"] },
          { $ne: ["$status", "refunded"] }
        ]
      },
      amountExpression,
      0
    ]
  }
};

router.get("/overview", async (req, res): Promise<void> => {
  try {
    const db = getDB();
    const sellerIds = referenceIds(req.user!.id);

    const now = new Date();

    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(
        Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth() - 5 + index,
          1
        )
      );

      return {
        month: date.toISOString().slice(0, 7),
        date
      };
    });

    const [listingResults, orderResults] = await Promise.all([
      db.collection("listings").aggregate([
        {
          $match: {
            sellerId: { $in: sellerIds },
            sellerRemoved: { $ne: true },
            sellerDeleted: { $ne: true }
          }
        },
        {
          $addFields: {
            normalizedStatus: {
              $switch: {
                branches: [
                  {
                    case: { $eq: ["$adminRemoved", true] },
                    then: "removed"
                  },
                  {
                    case: { $eq: ["$status", "approved"] },
                    then: "active"
                  }
                ],
                default: {
                  $ifNull: ["$status", "unknown"]
                }
              }
            }
          }
        },
        {
          $facet: {
            statistics: [
              {
                $group: {
                  _id: null,
                  totalListings: { $sum: 1 },
                  activeListings: countIf({
                    $eq: ["$normalizedStatus", "active"]
                  }),
                  pendingListings: countIf({
                    $eq: ["$normalizedStatus", "pending"]
                  }),
                  soldListings: countIf({
                    $eq: ["$normalizedStatus", "sold"]
                  }),
                  totalViews: {
                    $sum: {
                      $convert: {
                        input: "$views",
                        to: "double",
                        onError: 0,
                        onNull: 0
                      }
                    }
                  }
                }
              },
              { $project: { _id: 0 } }
            ],

            statusDistribution: [
              {
                $group: {
                  _id: "$normalizedStatus",
                  count: { $sum: 1 }
                }
              },
              {
                $project: {
                  _id: 0,
                  status: "$_id",
                  count: 1
                }
              },
              { $sort: { count: -1 } }
            ],

            popularCategories: [
              {
                $match: {
                  normalizedStatus: { $ne: "removed" }
                }
              },
              {
                $lookup: {
                  from: "categories",
                  let: { reference: "$categoryId" },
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
                    }
                  ],
                  as: "category"
                }
              },
              {
                $unwind: {
                  path: "$category",
                  preserveNullAndEmptyArrays: true
                }
              },
              {
                $group: {
                  _id: {
                    $ifNull: [
                      "$category.name",
                      "Uncategorized"
                    ]
                  },
                  count: { $sum: 1 }
                }
              },
              { $sort: { count: -1 } },
              { $limit: 6 },
              {
                $project: {
                  _id: 0,
                  name: "$_id",
                  count: 1
                }
              }
            ]
          }
        }
      ]).toArray(),

      db.collection("orders").aggregate([
        {
          $match: {
            sellerId: { $in: sellerIds }
          }
        },
        {
          $facet: {
            statistics: [
              {
                $group: {
                  _id: null,
                  totalOrders: { $sum: 1 },
                  totalRevenue: revenueExpression,
                  pendingShipments: countIf({
                    $and: [
                      { $eq: ["$status", "confirmed"] },
                      { $eq: ["$paymentStatus", "paid"] },
                      {
                        $not: [
                          {
                            $in: [
                              { $ifNull: ["$refundStatus", ""] },
                              ["pending", "approved"]
                            ]
                          }
                        ]
                      }
                    ]
                  }),
                  deliveredOrders: countIf({
                    $eq: ["$status", "delivered"]
                  })
                }
              },
              { $project: { _id: 0 } }
            ],

            monthlyTrends: [
              {
                $addFields: {
                  orderDate: {
                    $convert: {
                      input: "$createdAt",
                      to: "date",
                      onError: null,
                      onNull: null
                    }
                  }
                }
              },
              {
                $match: {
                  orderDate: {
                    $gte: months[0].date,
                    $lte: now
                  }
                }
              },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format: "%Y-%m",
                      date: "$orderDate",
                      timezone: "UTC"
                    }
                  },
                  orders: { $sum: 1 },
                  revenue: revenueExpression
                }
              },
              { $sort: { _id: 1 } }
            ],

            recentOrders: [
              { $sort: { createdAt: -1, _id: -1 } },
              { $limit: 5 },
              {
                $lookup: {
                  from: "listings",
                  let: { reference: "$listingId" },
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
                    { $project: { title: 1 } }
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
                $project: {
                  _id: 1,
                  listingId: 1,
                  listingTitle: {
                    $ifNull: [
                      "$listingTitle",
                      {
                        $ifNull: [
                          "$listing.title",
                          "Marketplace Product"
                        ]
                      }
                    ]
                  },
                  amount: amountExpression,
                  status: 1,
                  paymentStatus: 1,
                  createdAt: 1
                }
              }
            ]
          }
        }
      ]).toArray()
    ]);

    const listingData = listingResults[0] ?? {};
    const orderData = orderResults[0] ?? {};

    const listingStats = listingData.statistics?.[0] ?? {};
    const orderStats = orderData.statistics?.[0] ?? {};

    const rawTrends: Document[] =
      orderData.monthlyTrends ?? [];

    const monthlyTrends = months.map(({ month }) => {
      const found = rawTrends.find(
        (item) => item._id === month
      );

      return {
        month,
        orders: found?.orders ?? 0,
        revenue: found?.revenue ?? 0
      };
    });

    res.status(200).json({
      success: true,
      statistics: {
        totalListings: listingStats.totalListings ?? 0,
        activeListings: listingStats.activeListings ?? 0,
        pendingListings: listingStats.pendingListings ?? 0,
        soldListings: listingStats.soldListings ?? 0,
        totalViews: listingStats.totalViews ?? 0,
        totalOrders: orderStats.totalOrders ?? 0,
        totalRevenue: orderStats.totalRevenue ?? 0,
        pendingShipments: orderStats.pendingShipments ?? 0,
        deliveredOrders: orderStats.deliveredOrders ?? 0
      },
      statusDistribution: listingData.statusDistribution ?? [],
      popularCategories: listingData.popularCategories ?? [],
      monthlyTrends,
      recentOrders: orderData.recentOrders ?? []
    });
  } catch (error) {
    console.error("Seller Overview Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve seller dashboard data"
    });
  }
});

export default router;