
import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireAdmin);

const REVIEW_STATUSES = [
  "all",
  "active",
  "removed"
];

const VALID_RATINGS = [1, 2, 3, 4, 5];

const getQueryString = (value: unknown): string => {
  return typeof value === "string"
    ? value.trim()
    : "";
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

const escapeRegex = (value: string): string => {
  return value.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );
};

const toObjectIdExpression = (
  input: unknown
): Document => ({
  $convert: {
    input,
    to: "objectId",
    onError: null,
    onNull: null
  }
});

const getReviewStatusExpression = (): Document => ({
  $cond: [
    {
      $eq: [
        "$moderationStatus",
        "removed"
      ]
    },
    "removed",
    "active"
  ]
});

const buildReviewPipeline = (): Document[] => [
  {
    $addFields: {
      reviewerReference: toObjectIdExpression({
        $ifNull: [
          "$buyerId",
          {
            $ifNull: [
              "$reviewerId",
              "$userId"
            ]
          }
        ]
      }),

      listingReference: toObjectIdExpression(
        "$listingId"
      ),

      moderationStatus:
        getReviewStatusExpression()
    }
  },

  {
    $lookup: {
      from: "users",
      localField: "reviewerReference",
      foreignField: "_id",
      as: "reviewerData"
    }
  },

  {
    $lookup: {
      from: "listings",
      localField: "listingReference",
      foreignField: "_id",
      as: "listingData"
    }
  },

  {
    $addFields: {
      reviewer: {
        $arrayElemAt: [
          "$reviewerData",
          0
        ]
      },

      listing: {
        $arrayElemAt: [
          "$listingData",
          0
        ]
      }
    }
  },

  {
    $addFields: {
      sellerReference: toObjectIdExpression({
        $ifNull: [
          "$sellerId",
          "$listing.sellerId"
        ]
      })
    }
  },

  {
    $lookup: {
      from: "users",
      localField: "sellerReference",
      foreignField: "_id",
      as: "sellerData"
    }
  },

  {
    $addFields: {
      seller: {
        $arrayElemAt: [
          "$sellerData",
          0
        ]
      }
    }
  },

  {
    $project: {
      _id: 1,
      buyerId: 1,
      sellerId: 1,
      listingId: 1,
      orderId: 1,
      rating: 1,

      comment: {
        $ifNull: [
          "$comment",
          {
            $ifNull: [
              "$review",
              ""
            ]
          }
        ]
      },

      moderationStatus: 1,
      removalReason: 1,
      removedBy: 1,
      removedAt: 1,
      createdAt: 1,
      updatedAt: 1,

      reviewer: {
        $cond: [
          {
            $ne: [
              {
                $ifNull: [
                  "$reviewer._id",
                  null
                ]
              },
              null
            ]
          },
          {
            _id: "$reviewer._id",
            name: "$reviewer.name",
            email: "$reviewer.email",
            profileImage:
              "$reviewer.profileImage"
          },
          null
        ]
      },

      seller: {
        $cond: [
          {
            $ne: [
              {
                $ifNull: [
                  "$seller._id",
                  null
                ]
              },
              null
            ]
          },
          {
            _id: "$seller._id",
            name: "$seller.name",
            email: "$seller.email",
            businessName:
              "$seller.businessName",
            profileImage:
              "$seller.profileImage"
          },
          null
        ]
      },

      listing: {
        $cond: [
          {
            $ne: [
              {
                $ifNull: [
                  "$listing._id",
                  null
                ]
              },
              null
            ]
          },
          {
            _id: "$listing._id",
            title: "$listing.title",
            images: "$listing.images",
            price: "$listing.price",
            condition: "$listing.condition",
            status: "$listing.status"
          },
          null
        ]
      }
    }
  }
];

router.get(
  "/stats",
  async (_req, res): Promise<void> => {
    try {
      const reviewsCollection =
        getDB().collection("reviews");

      const activeRatingCondition = {
        $and: [
          {
            $ne: [
              "$moderationStatus",
              "removed"
            ]
          },
          {
            $in: [
              "$rating",
              VALID_RATINGS
            ]
          }
        ]
      };

      const [result] = await reviewsCollection
        .aggregate([
          {
            $group: {
              _id: null,

              totalReviews: {
                $sum: 1
              },

              activeReviews: {
                $sum: {
                  $cond: [
                    {
                      $eq: [
                        "$moderationStatus",
                        "removed"
                      ]
                    },
                    0,
                    1
                  ]
                }
              },

              removedReviews: {
                $sum: {
                  $cond: [
                    {
                      $eq: [
                        "$moderationStatus",
                        "removed"
                      ]
                    },
                    1,
                    0
                  ]
                }
              },

              averageRating: {
                $avg: {
                  $cond: [
                    activeRatingCondition,
                    "$rating",
                    null
                  ]
                }
              },

              fiveStarReviews: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        activeRatingCondition,
                        {
                          $eq: ["$rating", 5]
                        }
                      ]
                    },
                    1,
                    0
                  ]
                }
              },

              fourStarReviews: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        activeRatingCondition,
                        {
                          $eq: ["$rating", 4]
                        }
                      ]
                    },
                    1,
                    0
                  ]
                }
              },

              threeStarReviews: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        activeRatingCondition,
                        {
                          $eq: ["$rating", 3]
                        }
                      ]
                    },
                    1,
                    0
                  ]
                }
              },

              twoStarReviews: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        activeRatingCondition,
                        {
                          $eq: ["$rating", 2]
                        }
                      ]
                    },
                    1,
                    0
                  ]
                }
              },

              oneStarReviews: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        activeRatingCondition,
                        {
                          $eq: ["$rating", 1]
                        }
                      ]
                    },
                    1,
                    0
                  ]
                }
              }
            }
          }
        ])
        .toArray();

      res.status(200).json({
        success: true,

        statistics: {
          totalReviews:
            result?.totalReviews ?? 0,

          activeReviews:
            result?.activeReviews ?? 0,

          removedReviews:
            result?.removedReviews ?? 0,

          averageRating:
            typeof result?.averageRating ===
            "number"
              ? Number(
                  result.averageRating.toFixed(2)
                )
              : null,

          ratingDistribution: {
            five:
              result?.fiveStarReviews ?? 0,

            four:
              result?.fourStarReviews ?? 0,

            three:
              result?.threeStarReviews ?? 0,

            two:
              result?.twoStarReviews ?? 0,

            one:
              result?.oneStarReviews ?? 0
          }
        }
      });

    } catch (error) {
      console.error(
        "Admin Review Statistics Error:",
        error
      );

      res.status(500).json({
        success: false,
        message:
          "Unable to retrieve review statistics"
      });
    }
  }
);

router.get(
  "/",
  async (req, res): Promise<void> => {
    try {
      const reviewsCollection =
        getDB().collection("reviews");

      const search =
        getQueryString(req.query.search);

      const status =
        getQueryString(req.query.status) ||
        "all";

      const rating =
        getQueryString(req.query.rating) ||
        "all";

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
        !REVIEW_STATUSES.includes(status)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid review status"
        });

        return;
      }

      if (
        rating !== "all" &&
        !["1", "2", "3", "4", "5"].includes(
          rating
        )
      ) {
        res.status(400).json({
          success: false,
          message:
            "Rating must be between 1 and 5"
        });

        return;
      }

      if (search.length > 200) {
        res.status(400).json({
          success: false,
          message:
            "Search cannot exceed 200 characters"
        });

        return;
      }

      const initialFilter: Document = {};

      if (status === "active") {
        initialFilter.moderationStatus = {
          $ne: "removed"
        };
      }

      if (status === "removed") {
        initialFilter.moderationStatus =
          "removed";
      }

      if (rating !== "all") {
        initialFilter.rating = Number(rating);
      }

      const pipeline: Document[] = [
        {
          $match: initialFilter
        },

        ...buildReviewPipeline()
      ];

      if (search) {
        const escapedSearch =
          escapeRegex(search);

        const searchConditions: Document[] = [
          {
            comment: {
              $regex: escapedSearch,
              $options: "i"
            }
          },
          {
            "reviewer.name": {
              $regex: escapedSearch,
              $options: "i"
            }
          },
          {
            "reviewer.email": {
              $regex: escapedSearch,
              $options: "i"
            }
          },
          {
            "seller.name": {
              $regex: escapedSearch,
              $options: "i"
            }
          },
          {
            "seller.email": {
              $regex: escapedSearch,
              $options: "i"
            }
          },
          {
            "seller.businessName": {
              $regex: escapedSearch,
              $options: "i"
            }
          },
          {
            "listing.title": {
              $regex: escapedSearch,
              $options: "i"
            }
          }
        ];

        if (
          ObjectId.isValid(search)
        ) {
          const referenceId =
            new ObjectId(search);

          searchConditions.push(
            {
              _id: referenceId
            },
            {
              orderId: {
                $in: [
                  referenceId,
                  search
                ]
              }
            },
            {
              listingId: {
                $in: [
                  referenceId,
                  search
                ]
              }
            }
          );
        }

        pipeline.push({
          $match: {
            $or: searchConditions
          }
        });
      }

      const skip = (page - 1) * limit;

      pipeline.push({
        $facet: {
          reviews: [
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
            }
          ],

          metadata: [
            {
              $count: "total"
            }
          ]
        }
      });

      const [result] =
        await reviewsCollection
          .aggregate(pipeline)
          .toArray();

      const reviews =
        result?.reviews ?? [];

      const total =
        result?.metadata?.[0]?.total ?? 0;

      res.status(200).json({
        success: true,
        count: reviews.length,
        total,
        page,
        limit,
        totalPages: Math.ceil(
          total / limit
        ),
        reviews
      });

    } catch (error) {
      console.error(
        "Admin Reviews Error:",
        error
      );

      res.status(500).json({
        success: false,
        message:
          "Unable to retrieve reviews"
      });
    }
  }
);

router.get(
  "/:id",
  async (req, res): Promise<void> => {
    try {
      const { id } = req.params;

      if (
        typeof id !== "string" ||
        !ObjectId.isValid(id)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid review ID"
        });

        return;
      }

      const reviewsCollection =
        getDB().collection("reviews");

      const [review] =
        await reviewsCollection
          .aggregate([
            {
              $match: {
                _id: new ObjectId(id)
              }
            },

            ...buildReviewPipeline(),

            {
              $limit: 1
            }
          ])
          .toArray();

      if (!review) {
        res.status(404).json({
          success: false,
          message: "Review not found"
        });

        return;
      }

      res.status(200).json({
        success: true,
        review
      });

    } catch (error) {
      console.error(
        "Admin Review Details Error:",
        error
      );

      res.status(500).json({
        success: false,
        message:
          "Unable to retrieve review details"
      });
    }
  }
);

router.patch(
  "/:id/remove",
  async (req, res): Promise<void> => {
    try {
      const { id } = req.params;

      const adminId = req.user?.id;

      if (!adminId) {
        res.status(401).json({
          success: false,
          message:
            "Authentication required"
        });

        return;
      }

      if (
        typeof id !== "string" ||
        !ObjectId.isValid(id)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid review ID"
        });

        return;
      }

      const reason =
        getQueryString(req.body?.reason);

      if (reason.length < 3) {
        res.status(400).json({
          success: false,
          message:
            "Please provide a valid removal reason"
        });

        return;
      }

      if (reason.length > 500) {
        res.status(400).json({
          success: false,
          message:
            "Removal reason cannot exceed 500 characters"
        });

        return;
      }

      const reviewsCollection =
        getDB().collection("reviews");

      const reviewId = new ObjectId(id);

      const now = new Date();

      const result =
        await reviewsCollection.updateOne(
          {
            _id: reviewId,

            moderationStatus: {
              $ne: "removed"
            }
          },
          {
            $set: {
              moderationStatus: "removed",
              removalReason: reason,
              removedBy: adminId,
              removedAt: now,
              updatedAt: now
            }
          }
        );

      if (result.modifiedCount !== 1) {
        const existingReview =
          await reviewsCollection.findOne({
            _id: reviewId
          });

        if (!existingReview) {
          res.status(404).json({
            success: false,
            message: "Review not found"
          });

          return;
        }

        if (
          existingReview.moderationStatus ===
          "removed"
        ) {
          res.status(409).json({
            success: false,
            message:
              "This review has already been removed"
          });

          return;
        }

        res.status(409).json({
          success: false,
          message:
            "Unable to update review status"
        });

        return;
      }

      res.status(200).json({
        success: true,
        message:
          "Review removed successfully",

        reviewId: id,

        moderationStatus: "removed",

        removalReason: reason,

        removedBy: adminId,

        removedAt: now
      });

    } catch (error) {
      console.error(
        "Admin Review Removal Error:",
        error
      );

      res.status(500).json({
        success: false,
        message:
          "Unable to remove review"
      });
    }
  }
);

export default router;
