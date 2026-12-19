
import { Router } from "express";
import { ObjectId, type Document } from "mongodb";

import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireBuyer } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireBuyer);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

const getReferenceIds = (id: string) => {
  return ObjectId.isValid(id)
    ? [id, new ObjectId(id)]
    : [id];
};

const listingLookup: Document[] = [
  {
    $lookup: {
      from: "listings",
      let: {
        listingReference: "$listingId"
      },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [
                { $toString: "$_id" },
                { $toString: "$$listingReference" }
              ]
            }
          }
        },
        {
          $project: {
            title: 1,
            images: 1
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
  }
];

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

router.get("/", async (req, res): Promise<void> => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    const db = getDB();

    const referenceIds = getReferenceIds(userId);

    const orderFilter = {
      buyerId: {
        $in: referenceIds
      }
    };

    const [
      orderStatistics,
      wishlistStatistics,
      recentOrders,
      recentReviews
    ] = await Promise.all([
      db.collection("orders")
        .aggregate([
          {
            $match: orderFilter
          },
          {
            $group: {
              _id: null,
              totalOrders: {
                $sum: 1
              },
              totalSpent: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        {
                          $eq: ["$paymentStatus", "paid"]
                        },
                        {
                          $ne: ["$status", "refunded"]
                        }
                      ]
                    },
                    amountExpression,
                    0
                  ]
                }
              },
              pendingOrders: {
                $sum: {
                  $cond: [
                    {
                      $in: [
                        "$status",
                        ["pending", "confirmed", "shipped"]
                      ]
                    },
                    1,
                    0
                  ]
                }
              },
              completedOrders: {
                $sum: {
                  $cond: [
                    {
                      $eq: ["$status", "delivered"]
                    },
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
              totalOrders: 1,
              totalSpent: 1,
              pendingOrders: 1,
              completedOrders: 1
            }
          }
        ])
        .toArray(),

      db.collection("wishlists")
        .aggregate([
          {
            $match: {
              userId: {
                $in: referenceIds
              }
            }
          },
          {
            $group: {
              _id: {
                $toString: "$listingId"
              }
            }
          },
          {
            $match: {
              _id: {
                $ne: null
              }
            }
          },
          {
            $count: "total"
          }
        ])
        .toArray(),

      db.collection("orders")
        .aggregate([
          {
            $match: orderFilter
          },
          {
            $sort: {
              createdAt: -1,
              _id: -1
            }
          },
          {
            $limit: 5
          },
          ...listingLookup,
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
        ])
        .toArray(),

      db.collection("reviews")
        .aggregate([
          {
            $match: {
              reviewerId: {
                $in: referenceIds
              },
              adminRemoved: {
                $ne: true
              },
              isRemoved: {
                $ne: true
              },
              isDeleted: {
                $ne: true
              },
              status: {
                $nin: ["removed", "deleted", "rejected"]
              }
            }
          },
          {
            $sort: {
              createdAt: -1,
              _id: -1
            }
          },
          {
            $limit: 3
          },
          ...listingLookup,
          {
            $project: {
              _id: 1,
              listingId: 1,
              orderId: 1,
              listingTitle: {
                $ifNull: [
                  "$listing.title",
                  "Marketplace Product"
                ]
              },
              rating: 1,
              comment: 1,
              createdAt: 1
            }
          }
        ])
        .toArray()
    ]);

    const statistics = orderStatistics[0] ?? {
      totalOrders: 0,
      totalSpent: 0,
      pendingOrders: 0,
      completedOrders: 0
    };

    res.status(200).json({
      success: true,
      statistics: {
        totalOrders: statistics.totalOrders ?? 0,
        totalSpent: statistics.totalSpent ?? 0,
        pendingOrders: statistics.pendingOrders ?? 0,
        completedOrders: statistics.completedOrders ?? 0,
        wishlistCount: wishlistStatistics[0]?.total ?? 0
      },
      recentOrders,
      recentReviews
    });
  } catch (error) {
    console.error("Buyer Dashboard Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve buyer dashboard data"
    });
  }
});

export default router;
