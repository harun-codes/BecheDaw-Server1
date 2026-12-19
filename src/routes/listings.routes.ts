
import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";

const router = Router();

const publicStatuses = ["approved", "active"];

const allowedConditions = [
  "new",
  "like-new",
  "used",
  "refurbished"
];

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getObjectId = (value: unknown): ObjectId | null => {
  if (typeof value !== "string" || !ObjectId.isValid(value)) {
    return null;
  }

  return new ObjectId(value);
};

const enrichmentStages: Document[] = [
  {
    $lookup: {
      from: "categories",
      let: { categoryId: "$categoryId" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [
                { $toString: "$_id" },
                { $toString: "$$categoryId" }
              ]
            }
          }
        },
        {
          $project: {
            name: 1,
            image: 1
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
    $lookup: {
      from: "users",
      let: { sellerId: "$sellerId" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: [
                { $toString: "$_id" },
                { $toString: "$$sellerId" }
              ]
            }
          }
        },
        {
          $project: {
            name: 1,
            profileImage: 1,
            businessName: 1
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
      title: 1,
      description: 1,
      images: 1,
      price: 1,
      categoryId: 1,
      category: 1,
      condition: 1,
      location: 1,
      sellerId: 1,
      seller: 1,
      status: 1,
      isFeatured: 1,
      views: 1,
      createdAt: 1,
      updatedAt: 1
    }
  }
];

router.get("/", async (req, res): Promise<void> => {
  try {
    const collection = getDB().collection("listings");

    const filter: Document = {
      status: { $in: publicStatuses },
      adminRemoved: { $ne: true }
    };

    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim()
        : "";

    if (search.length > 100) {
      res.status(400).json({
        success: false,
        message: "Search query cannot exceed 100 characters"
      });
      return;
    }

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");

      filter.$or = [
        { title: regex },
        { description: regex }
      ];
    }

    const categoryId =
      typeof req.query.categoryId === "string"
        ? req.query.categoryId.trim()
        : "";

    if (categoryId) {
      filter.categoryId = ObjectId.isValid(categoryId)
        ? {
            $in: [
              new ObjectId(categoryId),
              categoryId
            ]
          }
        : categoryId;
    }

    const condition =
      typeof req.query.condition === "string"
        ? req.query.condition
        : "";

    if (condition) {
      if (!allowedConditions.includes(condition)) {
        res.status(400).json({
          success: false,
          message: "Invalid listing condition"
        });
        return;
      }

      filter.condition = condition;
    }

    const location =
      typeof req.query.location === "string"
        ? req.query.location.trim()
        : "";

    if (location.length > 100) {
      res.status(400).json({
        success: false,
        message: "Location query is too long"
      });
      return;
    }

    if (location) {
      filter.location = {
        $regex: escapeRegex(location),
        $options: "i"
      };
    }

    const minPriceRaw =
      typeof req.query.minPrice === "string"
        ? req.query.minPrice.trim()
        : "";

    const maxPriceRaw =
      typeof req.query.maxPrice === "string"
        ? req.query.maxPrice.trim()
        : "";

    const minPrice = minPriceRaw
      ? Number(minPriceRaw)
      : undefined;

    const maxPrice = maxPriceRaw
      ? Number(maxPriceRaw)
      : undefined;

    if (
      (minPrice !== undefined &&
        (!Number.isFinite(minPrice) || minPrice < 0)) ||
      (maxPrice !== undefined &&
        (!Number.isFinite(maxPrice) || maxPrice < 0)) ||
      (minPrice !== undefined &&
        maxPrice !== undefined &&
        minPrice > maxPrice)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid price range"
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
      typeof req.query.featured === "string"
        ? req.query.featured
        : "";

    if (featured && !["true", "false"].includes(featured)) {
      res.status(400).json({
        success: false,
        message: "Invalid featured filter"
      });
      return;
    }

    if (featured) {
      filter.isFeatured = featured === "true";
    }

    const sortOptions: Record<string, Document> = {
      newest: { createdAt: -1, _id: -1 },
      oldest: { createdAt: 1, _id: 1 },
      "price-low": { price: 1, _id: -1 },
      "price-high": { price: -1, _id: -1 },
      popular: { views: -1, createdAt: -1 }
    };

    const sortOption =
      typeof req.query.sort === "string"
        ? req.query.sort
        : "";

    let sort: Document;

    if (sortOption) {
      if (!Object.prototype.hasOwnProperty.call(
        sortOptions,
        sortOption
      )) {
        res.status(400).json({
          success: false,
          message: "Invalid sorting option"
        });
        return;
      }

      sort = sortOptions[sortOption];
    } else {
      const sortBy =
        typeof req.query.sortBy === "string"
          ? req.query.sortBy
          : "createdAt";

      const sortOrder =
        typeof req.query.sortOrder === "string"
          ? req.query.sortOrder
          : "desc";

      const allowedSortFields = [
        "createdAt",
        "price",
        "views",
        "title"
      ];

      if (
        !allowedSortFields.includes(sortBy) ||
        !["asc", "desc"].includes(sortOrder)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid sorting configuration"
        });
        return;
      }

      sort = {
        [sortBy]: sortOrder === "asc" ? 1 : -1,
        _id: -1
      };
    }

    const page = Number(
      typeof req.query.page === "string"
        ? req.query.page
        : 1
    );

    const requestedLimit = Number(
      typeof req.query.limit === "string"
        ? req.query.limit
        : 12
    );

    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(requestedLimit) ||
      requestedLimit < 1
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid pagination parameters"
      });
      return;
    }

    const limit = Math.min(requestedLimit, 50);

    const skip = (page - 1) * limit;

    const pipeline: Document[] = [
      { $match: filter },
      { $sort: sort },
      { $skip: skip },
      { $limit: limit },
      ...enrichmentStages
    ];

    const [total, listings] = await Promise.all([
      collection.countDocuments(filter),
      collection.aggregate(pipeline).toArray()
    ]);

    res.status(200).json({
      success: true,
      count: total,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page < Math.ceil(total / limit),
        hasPrevPage: page > 1
      },
      listings
    });
  } catch (error) {
    console.error("Public Listings Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve listings"
    });
  }
});

router.get("/:id", async (req, res): Promise<void> => {
  try {
    const listingId = getObjectId(req.params.id);

    if (!listingId) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID"
      });
      return;
    }

    const collection = getDB().collection("listings");

    const publicFilter = {
      _id: listingId,
      status: { $in: publicStatuses },
      adminRemoved: { $ne: true }
    };

    const updateResult = await collection.updateOne(
      publicFilter,
      {
        $inc: { views: 1 }
      }
    );

    if (updateResult.matchedCount === 0) {
      res.status(404).json({
        success: false,
        message: "Listing not found"
      });
      return;
    }

    const [listing] = await collection
      .aggregate([
        { $match: publicFilter },
        ...enrichmentStages
      ])
      .toArray();

    if (!listing) {
      res.status(404).json({
        success: false,
        message: "Listing not found"
      });
      return;
    }

    res.status(200).json({
      success: true,
      listing
    });
  } catch (error) {
    console.error("Public Listing Details Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve listing details"
    });
  }
});

export default router;
