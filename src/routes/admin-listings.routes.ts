import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";
import { notifyListingDecision } from "../services/notification-events.service.js";

const router = Router();

router.use(authenticate, requireAdmin);

const listingStatuses = ["pending", "approved", "rejected", "sold", "active"];

const getObjectId = (value: unknown): ObjectId | null => {
  if (typeof value !== "string" || !ObjectId.isValid(value)) {
    return null;
  }

  return new ObjectId(value);
};

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const enrichmentStages: Document[] = [
  {
    $lookup: {
      from: "users",
      let: { sellerId: "$sellerId" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [{ $toString: "$_id" }, { $toString: "$$sellerId" }],
            },
          },
        },
        {
          $project: {
            name: 1,
            email: 1,
            profileImage: 1,
            businessName: 1,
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
      from: "categories",
      let: { categoryId: "$categoryId" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [{ $toString: "$_id" }, { $toString: "$$categoryId" }],
            },
          },
        },
        {
          $project: {
            name: 1,
            image: 1,
          },
        },
      ],
      as: "category",
    },
  },
  {
    $unwind: {
      path: "$category",
      preserveNullAndEmptyArrays: true,
    },
  },
];

router.get("/", async (req, res): Promise<void> => {
  try {
    const collection = getDB().collection("listings");

    const status =
      typeof req.query.status === "string" ? req.query.status : "all";

    if (status !== "all" && !listingStatuses.includes(status)) {
      res.status(400).json({
        success: false,
        message: "Invalid listing status",
      });
      return;
    }

    const filter: Document = {};

    if (status !== "all") {
      filter.status = status;
    }

    const search =
      typeof req.query.search === "string" ? req.query.search.trim() : "";

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");

      filter.$or = [
        { title: regex },
        { description: regex },
        { location: regex },
      ];
    }

    const categoryId =
      typeof req.query.categoryId === "string" ? req.query.categoryId : "";

    if (categoryId) {
      filter.categoryId = ObjectId.isValid(categoryId)
        ? {
            $in: [new ObjectId(categoryId), categoryId],
          }
        : categoryId;
    }

    const condition =
      typeof req.query.condition === "string" ? req.query.condition : "";

    if (condition) {
      const allowedConditions = ["new", "like-new", "used", "refurbished"];

      if (!allowedConditions.includes(condition)) {
        res.status(400).json({
          success: false,
          message: "Invalid listing condition",
        });
        return;
      }

      filter.condition = condition;
    }

    const minPrice =
      typeof req.query.minPrice === "string"
        ? Number(req.query.minPrice)
        : undefined;

    const maxPrice =
      typeof req.query.maxPrice === "string"
        ? Number(req.query.maxPrice)
        : undefined;

    if (
      (minPrice !== undefined && !Number.isFinite(minPrice)) ||
      (maxPrice !== undefined && !Number.isFinite(maxPrice)) ||
      (minPrice !== undefined && minPrice < 0) ||
      (maxPrice !== undefined && maxPrice < 0) ||
      (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid price range",
      });
      return;
    }

    if (minPrice !== undefined || maxPrice !== undefined) {
      const priceFilter: Document = {};

      if (minPrice !== undefined) {
        priceFilter.$gte = minPrice;
      }

      if (maxPrice !== undefined) {
        priceFilter.$lte = maxPrice;
      }

      filter.price = priceFilter;
    }

    const featured =
      typeof req.query.featured === "string" ? req.query.featured : "";

    if (featured === "true" || featured === "false") {
      filter.isFeatured = featured === "true";
    }

    const pageValue =
      typeof req.query.page === "string"
        ? Number.parseInt(req.query.page, 10)
        : 1;

    const limitValue =
      typeof req.query.limit === "string"
        ? Number.parseInt(req.query.limit, 10)
        : 10;

    const page = Number.isFinite(pageValue) && pageValue > 0 ? pageValue : 1;

    const limit =
      Number.isFinite(limitValue) && limitValue > 0
        ? Math.min(limitValue, 50)
        : 10;

    const allowedSortFields = ["createdAt", "price", "views", "title"];

    const requestedSort =
      typeof req.query.sortBy === "string" ? req.query.sortBy : "createdAt";

    const sortBy = allowedSortFields.includes(requestedSort)
      ? requestedSort
      : "createdAt";

    const sortOrder = req.query.sortOrder === "asc" ? 1 : -1;

    const pipeline: Document[] = [
      { $match: filter },
      { $sort: { [sortBy]: sortOrder } },
      { $skip: (page - 1) * limit },
      { $limit: limit },
      ...enrichmentStages,
    ];

    const [
      total,
      listings,
      totalListings,
      pending,
      approved,
      rejected,
      sold,
      active,
      featuredCount,
    ] = await Promise.all([
      collection.countDocuments(filter),
      collection.aggregate(pipeline).toArray(),
      collection.countDocuments({}),
      collection.countDocuments({ status: "pending" }),
      collection.countDocuments({ status: "approved" }),
      collection.countDocuments({ status: "rejected" }),
      collection.countDocuments({ status: "sold" }),
      collection.countDocuments({ status: "active" }),
      collection.countDocuments({ isFeatured: true }),
    ]);

    res.status(200).json({
      success: true,
      count: total,
      pagination: {
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
      statistics: {
        totalListings,
        pending,
        approved,
        rejected,
        sold,
        active,
        featured: featuredCount,
      },
      listings,
    });
  } catch (error) {
    console.error("Admin Listings Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve listings",
    });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const listingId = getObjectId(req.params.id);

    if (!listingId) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
      return;
    }

    const db = getDB();

    const [listing] = await db
      .collection("listings")
      .aggregate([{ $match: { _id: listingId } }, ...enrichmentStages])
      .toArray();

    if (!listing) {
      res.status(404).json({
        success: false,
        message: "Listing not found",
      });
      return;
    }

    const ordersCount = await db.collection("orders").countDocuments({
      listingId: {
        $in: [listingId, listingId.toString()],
      },
    });

    res.status(200).json({
      success: true,
      listing,
      statistics: {
        ordersCount,
      },
    });
  } catch (error) {
    console.error("Listing Details Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve listing details",
    });
  }
});
router.patch("/:id/status", async (req, res): Promise<void> => {
  try {
    const listingId = getObjectId(req.params.id);

    const { status } = req.body ?? {};

    if (!listingId) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });

      return;
    }

    if (status !== "approved" && status !== "rejected") {
      res.status(400).json({
        success: false,
        message: "Status must be approved or rejected",
      });

      return;
    }

    const collection = getDB().collection("listings");

    const listing = await collection.findOne({
      _id: listingId,
    });

    if (!listing) {
      res.status(404).json({
        success: false,
        message: "Listing not found",
      });

      return;
    }

    if (listing.status !== "pending") {
      res.status(409).json({
        success: false,
        message: "Only pending listings can be approved or rejected",
      });

      return;
    }

    const now = new Date();

    const result = await collection.updateOne(
      {
        _id: listingId,
        status: "pending",
      },
      {
        $set: {
          status,
          isFeatured: false,
          updatedAt: now,
        },
      },
    );

    if (result.matchedCount !== 1) {
      res.status(409).json({
        success: false,
        message: "Listing status could not be updated",
      });

      return;
    }

    if (listing.sellerId) {
      await notifyListingDecision({
        sellerId: String(listing.sellerId),
        listingId: String(listingId),
        title: String(listing.title || "Your product"),
        status,
        decisionId: now.toISOString(),
      });
    }

    res.status(200).json({
      success: true,
      message: `Listing ${status} successfully`,
      listingId,
      status,
    });
  } catch (error) {
    console.error("Listing Status Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to update listing status",
    });
  }
});

router.patch("/:id/featured", async (req, res): Promise<void> => {
  try {
    const listingId = getObjectId(req.params.id);
    const { isFeatured } = req.body ?? {};

    if (!listingId) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
      return;
    }

    if (typeof isFeatured !== "boolean") {
      res.status(400).json({
        success: false,
        message: "isFeatured must be a boolean",
      });
      return;
    }

    const collection = getDB().collection("listings");

    const listing = await collection.findOne({
      _id: listingId,
    });

    if (!listing) {
      res.status(404).json({
        success: false,
        message: "Listing not found",
      });
      return;
    }

    if (!["approved", "active"].includes(listing.status)) {
      res.status(409).json({
        success: false,
        message: "Only approved or active listings can be featured",
      });
      return;
    }

    await collection.updateOne(
      { _id: listingId },
      {
        $set: {
          isFeatured,
          updatedAt: new Date(),
        },
      },
    );

    res.status(200).json({
      success: true,
      message: isFeatured
        ? "Listing featured successfully"
        : "Listing removed from featured listings",
      listingId,
      isFeatured,
    });
  } catch (error) {
    console.error("Listing Featured Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to update featured status",
    });
  }
});

router.delete("/:id", async (req, res): Promise<void> => {
  try {
    const listingId = getObjectId(req.params.id);

    if (!listingId) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
      return;
    }

    const db = getDB();
    const listings = db.collection("listings");

    const listing = await listings.findOne({
      _id: listingId,
    });

    if (!listing) {
      res.status(404).json({
        success: false,
        message: "Listing not found",
      });
      return;
    }

    const ordersCount = await db.collection("orders").countDocuments({
      listingId: {
        $in: [listingId, listingId.toString()],
      },
    });

    if (ordersCount > 0) {
      await listings.updateOne(
        { _id: listingId },
        {
          $set: {
            status: "rejected",
            isFeatured: false,
            adminRemoved: true,
            removedAt: new Date(),
            updatedAt: new Date(),
          },
        },
      );

      res.status(200).json({
        success: true,
        message: "Listing hidden and retained because it has order history",
        retainedForOrderHistory: true,
      });
      return;
    }

    await listings.deleteOne({
      _id: listingId,
    });

    res.status(200).json({
      success: true,
      message: "Listing removed successfully",
      retainedForOrderHistory: false,
    });
  } catch (error) {
    console.error("Listing Removal Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to remove listing",
    });
  }
});

export default router;
