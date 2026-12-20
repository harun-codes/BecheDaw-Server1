import { Router } from "express";
import { ObjectId, type Document } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireApprovedSeller } from "../middlewares/role.middleware.js";
import { purchaseRouter } from "./buyer-activity.routes.js";
import { notifyOrderStatus } from "../services/notification-events.service.js";

const router = Router();

router.use(authenticate, requireApprovedSeller);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

const referenceIds = (id: string) =>
  ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];

const countIf = (condition: Document) => ({
  $sum: {
    $cond: [condition, 1, 0],
  },
});

const amountExpression = {
  $convert: {
    input: {
      $ifNull: ["$amount", { $ifNull: ["$totalAmount", 0] }],
    },
    to: "double",
    onError: 0,
    onNull: 0,
  },
};

const revenueExpression = {
  $sum: {
    $cond: [
      {
        $and: [
          { $eq: ["$paymentStatus", "paid"] },
          { $ne: ["$status", "refunded"] },
        ],
      },
      amountExpression,
      0,
    ],
  },
};

router.get("/overview", async (req, res): Promise<void> => {
  try {
    const db = getDB();
    const sellerIds = referenceIds(req.user!.id);

    const now = new Date();

    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + index, 1),
      );

      return {
        month: date.toISOString().slice(0, 7),
        date,
      };
    });

    const [listingResults, orderResults] = await Promise.all([
      db
        .collection("listings")
        .aggregate([
          {
            $match: {
              sellerId: { $in: sellerIds },
              sellerRemoved: { $ne: true },
              sellerDeleted: { $ne: true },
            },
          },
          {
            $addFields: {
              normalizedStatus: {
                $switch: {
                  branches: [
                    {
                      case: { $eq: ["$adminRemoved", true] },
                      then: "removed",
                    },
                    {
                      case: { $eq: ["$status", "approved"] },
                      then: "active",
                    },
                  ],
                  default: {
                    $ifNull: ["$status", "unknown"],
                  },
                },
              },
            },
          },
          {
            $facet: {
              statistics: [
                {
                  $group: {
                    _id: null,
                    totalListings: { $sum: 1 },
                    activeListings: countIf({
                      $eq: ["$normalizedStatus", "active"],
                    }),
                    pendingListings: countIf({
                      $eq: ["$normalizedStatus", "pending"],
                    }),
                    soldListings: countIf({
                      $eq: ["$normalizedStatus", "sold"],
                    }),
                    totalViews: {
                      $sum: {
                        $convert: {
                          input: "$views",
                          to: "double",
                          onError: 0,
                          onNull: 0,
                        },
                      },
                    },
                  },
                },
                { $project: { _id: 0 } },
              ],

              statusDistribution: [
                {
                  $group: {
                    _id: "$normalizedStatus",
                    count: { $sum: 1 },
                  },
                },
                {
                  $project: {
                    _id: 0,
                    status: "$_id",
                    count: 1,
                  },
                },
                { $sort: { count: -1 } },
              ],

              popularCategories: [
                {
                  $match: {
                    normalizedStatus: { $ne: "removed" },
                  },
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
                              { $toString: "$$reference" },
                            ],
                          },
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
                {
                  $group: {
                    _id: {
                      $ifNull: ["$category.name", "Uncategorized"],
                    },
                    count: { $sum: 1 },
                  },
                },
                { $sort: { count: -1 } },
                { $limit: 6 },
                {
                  $project: {
                    _id: 0,
                    name: "$_id",
                    count: 1,
                  },
                },
              ],
            },
          },
        ])
        .toArray(),

      db
        .collection("orders")
        .aggregate([
          {
            $match: {
              sellerId: { $in: sellerIds },
            },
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
                                ["pending", "approved"],
                              ],
                            },
                          ],
                        },
                      ],
                    }),
                    deliveredOrders: countIf({
                      $eq: ["$status", "delivered"],
                    }),
                  },
                },
                { $project: { _id: 0 } },
              ],

              monthlyTrends: [
                {
                  $addFields: {
                    orderDate: {
                      $convert: {
                        input: "$createdAt",
                        to: "date",
                        onError: null,
                        onNull: null,
                      },
                    },
                  },
                },
                {
                  $match: {
                    orderDate: {
                      $gte: months[0].date,
                      $lte: now,
                    },
                  },
                },
                {
                  $group: {
                    _id: {
                      $dateToString: {
                        format: "%Y-%m",
                        date: "$orderDate",
                        timezone: "UTC",
                      },
                    },
                    orders: { $sum: 1 },
                    revenue: revenueExpression,
                  },
                },
                { $sort: { _id: 1 } },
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
                              { $toString: "$$reference" },
                            ],
                          },
                        },
                      },
                      { $project: { title: 1 } },
                    ],
                    as: "listing",
                  },
                },
                {
                  $unwind: {
                    path: "$listing",
                    preserveNullAndEmptyArrays: true,
                  },
                },
                {
                  $project: {
                    _id: 1,
                    listingId: 1,
                    listingTitle: {
                      $ifNull: [
                        "$listingTitle",
                        {
                          $ifNull: ["$listing.title", "Marketplace Product"],
                        },
                      ],
                    },
                    amount: amountExpression,
                    status: 1,
                    paymentStatus: 1,
                    createdAt: 1,
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
    ]);

    const listingData = listingResults[0] ?? {};
    const orderData = orderResults[0] ?? {};

    const listingStats = listingData.statistics?.[0] ?? {};
    const orderStats = orderData.statistics?.[0] ?? {};

    const rawTrends: Document[] = orderData.monthlyTrends ?? [];

    const monthlyTrends = months.map(({ month }) => {
      const found = rawTrends.find((item) => item._id === month);

      return {
        month,
        orders: found?.orders ?? 0,
        revenue: found?.revenue ?? 0,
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
        deliveredOrders: orderStats.deliveredOrders ?? 0,
      },
      statusDistribution: listingData.statusDistribution ?? [],
      popularCategories: listingData.popularCategories ?? [],
      monthlyTrends,
      recentOrders: orderData.recentOrders ?? [],
    });
  } catch (error) {
    console.error("Seller Overview Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve seller dashboard data",
    });
  }
});

router.get("/listings", async (req, res): Promise<void> => {
  try {
    const search = String(req.query.search ?? "").trim();
    const status = String(req.query.status ?? "all");
    const page = Number(req.query.page ?? 1);
    const limit = 10;

    const allowedStatuses = [
      "all",
      "active",
      "pending",
      "approved",
      "rejected",
      "sold",
      "removed",
    ];

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000 ||
      search.length > 100 ||
      !allowedStatuses.includes(status)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid filter parameters",
      });
      return;
    }

    const filter: Document = {
      sellerId: {
        $in: referenceIds(req.user!.id),
      },
      sellerRemoved: { $ne: true },
      sellerDeleted: { $ne: true },
    };

    const conditions: Document[] = [];

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      const regex = new RegExp(escaped, "i");

      conditions.push({
        $or: [{ title: regex }, { description: regex }],
      });
    }

    if (status === "removed") {
      conditions.push({
        $or: [{ adminRemoved: true }, { status: "removed" }],
      });
    } else if (status !== "all") {
      conditions.push({
        adminRemoved: { $ne: true },
        status: status === "active" ? { $in: ["approved", "active"] } : status,
      });
    }

    if (conditions.length) {
      filter.$and = conditions;
    }

    const collection = getDB().collection("listings");

    const [total, listings] = await Promise.all([
      collection.countDocuments(filter),

      collection
        .aggregate([
          { $match: filter },
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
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
                        { $toString: "$$reference" },
                      ],
                    },
                  },
                },
                { $project: { name: 1 } },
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
          {
            $project: {
              title: 1,
              images: 1,
              price: 1,
              condition: 1,
              location: 1,
              status: 1,
              views: 1,
              isFeatured: 1,
              adminRemoved: 1,
              createdAt: 1,
              category: 1,
            },
          },
        ])
        .toArray(),
    ]);

    res.json({
      success: true,
      listings,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error("Seller Listings Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve your listings",
    });
  }
});

const listingConditions = ["new", "like-new", "used", "refurbished"];

const validListingImage = (value: string) => {
  try {
    const url = new URL(value);

    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      value.length <= 2048
    );
  } catch {
    return false;
  }
};

router.get("/listing-categories", async (_req, res): Promise<void> => {
  try {
    const categories = await getDB()
      .collection("categories")
      .find({ isActive: true })
      .project({ _id: 1, name: 1 })
      .sort({ name: 1 })
      .toArray();

    res.json({
      success: true,
      categories,
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to load categories",
    });
  }
});

router.post("/listings", async (req, res): Promise<void> => {
  try {
    const body = req.body ?? {};

    const title = typeof body.title === "string" ? body.title.trim() : "";

    const description =
      typeof body.description === "string" ? body.description.trim() : "";

    const location =
      typeof body.location === "string" ? body.location.trim() : "";

    const categoryId = body.categoryId;
    const condition = body.condition;
    const price = body.price;

    if (
      title.length < 3 ||
      title.length > 150 ||
      description.length < 20 ||
      description.length > 3000 ||
      location.length < 3 ||
      location.length > 200 ||
      typeof price !== "number" ||
      !Number.isFinite(price) ||
      price <= 0 ||
      price > 100000000 ||
      Math.abs(price * 100 - Math.round(price * 100)) > 0.00001 ||
      typeof categoryId !== "string" ||
      !ObjectId.isValid(categoryId) ||
      !listingConditions.includes(condition)
    ) {
      res.status(400).json({
        success: false,
        message: "Please provide valid listing information",
      });
      return;
    }

    if (
      !Array.isArray(body.images) ||
      body.images.length < 1 ||
      body.images.length > 5 ||
      !body.images.every(
        (image: unknown) =>
          typeof image === "string" && validListingImage(image.trim()),
      )
    ) {
      res.status(400).json({
        success: false,
        message: "Provide 1 to 5 valid image URLs",
      });
      return;
    }

    const images = [
      ...new Set<string>(body.images.map((image: string) => image.trim())),
    ];

    const db = getDB();

    const category = await db.collection("categories").findOne({
      _id: new ObjectId(categoryId),
      isActive: true,
    });

    if (!category) {
      res.status(400).json({
        success: false,
        message: "Selected category is unavailable",
      });
      return;
    }

    const userId = req.user!.id;
    const now = new Date();

    const result = await db.collection("listings").insertOne({
      title,
      description,
      categoryId: category._id,
      condition,
      price,
      location,
      images,
      sellerId: ObjectId.isValid(userId) ? new ObjectId(userId) : userId,
      status: "pending",
      isFeatured: false,
      adminRemoved: false,
      views: 0,
      createdAt: now,
      updatedAt: now,
    });

    res.status(201).json({
      success: true,
      message: "Listing submitted for admin approval",
      listingId: result.insertedId.toString(),
    });
  } catch (error) {
    console.error("Create Listing Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to create listing",
    });
  }
});

router.get("/listings/:id", async (req, res): Promise<void> => {
  try {
    const id = req.params.id;

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
      return;
    }

    const listing = await getDB()
      .collection("listings")
      .findOne({
        _id: new ObjectId(id),
        sellerId: { $in: referenceIds(req.user!.id) },
        sellerRemoved: { $ne: true },
        sellerDeleted: { $ne: true },
      });

    if (!listing) {
      res.status(404).json({
        success: false,
        message: "Listing not found",
      });
      return;
    }

    res.json({ success: true, listing });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to retrieve listing",
    });
  }
});

router.patch("/listings/:id", async (req, res): Promise<void> => {
  try {
    const id = req.params.id;
    const body = req.body ?? {};

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
      return;
    }

    const title = typeof body.title === "string" ? body.title.trim() : "";

    const description =
      typeof body.description === "string" ? body.description.trim() : "";

    const location =
      typeof body.location === "string" ? body.location.trim() : "";

    const { categoryId, condition, price } = body;

    if (
      title.length < 3 ||
      title.length > 150 ||
      description.length < 20 ||
      description.length > 3000 ||
      location.length < 3 ||
      location.length > 200 ||
      typeof categoryId !== "string" ||
      !ObjectId.isValid(categoryId) ||
      !listingConditions.includes(condition) ||
      typeof price !== "number" ||
      !Number.isFinite(price) ||
      price <= 0 ||
      price > 100000000 ||
      Math.abs(price * 100 - Math.round(price * 100)) > 0.00001
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid product information",
      });
      return;
    }

    if (
      !Array.isArray(body.images) ||
      body.images.length < 1 ||
      body.images.length > 5 ||
      !body.images.every(
        (image: unknown) =>
          typeof image === "string" && validListingImage(image.trim()),
      )
    ) {
      res.status(400).json({
        success: false,
        message: "Provide 1 to 5 valid image URLs",
      });
      return;
    }

    const db = getDB();

    const filter = {
      _id: new ObjectId(id),
      sellerId: { $in: referenceIds(req.user!.id) },
      sellerRemoved: { $ne: true },
      sellerDeleted: { $ne: true },
      adminRemoved: { $ne: true },
      status: {
        $in: ["pending", "approved", "active", "rejected"],
      },
    };

    const listing = await db.collection("listings").findOne(filter);

    if (!listing) {
      res.status(404).json({
        success: false,
        message: "Listing not found or cannot be edited",
      });
      return;
    }

    const existingOrder = await db.collection("orders").findOne({
      listingId: { $in: referenceIds(id) },
    });

    if (existingOrder) {
      res.status(409).json({
        success: false,
        message: "Listings with existing orders cannot be edited",
      });
      return;
    }

    const category = await db.collection("categories").findOne({
      _id: new ObjectId(categoryId),
      isActive: true,
    });

    if (!category) {
      res.status(400).json({
        success: false,
        message: "Selected category is unavailable",
      });
      return;
    }

    const result = await db.collection("listings").updateOne(filter, {
      $set: {
        title,
        description,
        categoryId: category._id,
        condition,
        price,
        location,
        images: [
          ...new Set<string>(body.images.map((image: string) => image.trim())),
        ],
        status: "pending",
        isFeatured: false,
        updatedAt: new Date(),
      },
      $unset: {
        rejectionReason: "",
        reviewedAt: "",
        reviewedBy: "",
      },
    });

    if (!result.matchedCount) {
      res.status(409).json({
        success: false,
        message: "Listing is no longer editable",
      });
      return;
    }

    res.json({
      success: true,
      message: "Listing updated and submitted for approval",
    });
  } catch (error) {
    console.error("Update Listing Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to update listing",
    });
  }
});

router.delete("/listings/:id", async (req, res): Promise<void> => {
  try {
    const id = req.params.id;

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
      return;
    }

    const db = getDB();

    const filter = {
      _id: new ObjectId(id),
      sellerId: { $in: referenceIds(req.user!.id) },
      sellerRemoved: { $ne: true },
      sellerDeleted: { $ne: true },
    };

    const listing = await db.collection("listings").findOne(filter);

    if (!listing) {
      res.status(404).json({
        success: false,
        message: "Listing not found",
      });
      return;
    }

    const unfinishedOrder = await db.collection("orders").findOne({
      listingId: { $in: referenceIds(id) },
      status: {
        $nin: ["delivered", "cancelled", "refunded"],
      },
    });

    if (unfinishedOrder) {
      res.status(409).json({
        success: false,
        message: "Cannot remove a listing with unfinished orders",
      });
      return;
    }

    const result = await db.collection("listings").updateOne(filter, {
      $set: {
        status: "removed",
        sellerRemoved: true,
        isFeatured: false,
        sellerRemovedAt: new Date(),
        updatedAt: new Date(),
      },
    });

    if (!result.matchedCount) {
      res.status(404).json({
        success: false,
        message: "Listing not found",
      });
      return;
    }

    res.json({
      success: true,
      message: "Listing removed successfully",
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to remove listing",
    });
  }
});

router.get("/sales", async (req, res): Promise<void> => {
  try {
    const page = Number(req.query.page ?? 1);
    const limit = 10;
    const status = String(req.query.status ?? "all");
    const search = String(req.query.search ?? "").trim();

    const statuses = [
      "all",
      "pending",
      "confirmed",
      "shipped",
      "delivered",
      "cancelled",
      "refunded",
    ];

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000 ||
      search.length > 100 ||
      !statuses.includes(status)
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid filter parameters",
      });
      return;
    }

    const filter: Document = {
      sellerId: { $in: referenceIds(req.user!.id) },
    };

    if (status !== "all") filter.status = status;

    const pipeline: Document[] = [
      { $match: filter },
      {
        $lookup: {
          from: "listings",
          let: { reference: "$listingId" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $eq: [{ $toString: "$_id" }, { $toString: "$$reference" }],
                },
              },
            },
            { $project: { title: 1, images: 1 } },
          ],
          as: "listing",
        },
      },
      {
        $unwind: {
          path: "$listing",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $lookup: {
          from: "users",
          let: { reference: "$buyerId" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $eq: [{ $toString: "$_id" }, { $toString: "$$reference" }],
                },
              },
            },
            { $project: { name: 1 } },
          ],
          as: "buyer",
        },
      },
      {
        $unwind: {
          path: "$buyer",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          orderId: { $toString: "$_id" },
          listingTitle: {
            $ifNull: [
              "$listingTitle",
              { $ifNull: ["$listing.title", "Marketplace Product"] },
            ],
          },
        },
      },
    ];

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      const regex = new RegExp(escaped, "i");

      pipeline.push({
        $match: {
          $or: [
            { orderId: regex },
            { listingTitle: regex },
            { "buyer.name": regex },
          ],
        },
      });
    }

    pipeline.push({
      $facet: {
        metadata: [{ $count: "total" }],
        orders: [
          { $sort: { createdAt: -1, _id: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 1,
              listingId: 1,
              listingTitle: 1,
              listing: 1,
              buyer: 1,
              amount: amountExpression,
              status: 1,
              paymentStatus: 1,
              refundStatus: 1,
              shippingAddress: {
                $cond: [
                  { $eq: ["$paymentStatus", "paid"] },
                  "$shippingAddress",
                  "$$REMOVE",
                ],
              },
              createdAt: 1,
              shippedAt: 1,
              deliveredAt: 1,
            },
          },
        ],
      },
    });

    const [result] = await getDB()
      .collection("orders")
      .aggregate(pipeline)
      .toArray();

    const total = result?.metadata?.[0]?.total ?? 0;

    res.json({
      success: true,
      orders: result?.orders ?? [],
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    console.error("Seller Sales Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve sales",
    });
  }
});

router.patch("/sales/:id/ship", async (req, res): Promise<void> => {
  try {
    const id = req.params.id;

    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });

      return;
    }

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });

      return;
    }

    const now = new Date();

    const orders = getDB().collection("orders");

    const order = await orders.findOneAndUpdate(
      {
        _id: new ObjectId(id),
        sellerId: {
          $in: referenceIds(req.user.id),
        },
        status: "confirmed",
        paymentStatus: "paid",
        refundStatus: {
          $nin: ["pending", "approved"],
        },
      },
      {
        $set: {
          status: "shipped",
          shippedAt: now,
          updatedAt: now,
        },
      },
      {
        returnDocument: "after",
        includeResultMetadata: false,
        projection: {
          _id: 1,
          buyerId: 1,
        },
      },
    );

    if (!order) {
      res.status(409).json({
        success: false,
        message: "Order is not eligible for shipment",
      });

      return;
    }

    if (order.buyerId) {
      await notifyOrderStatus({
        orderId: String(order._id),
        buyerId: String(order.buyerId),
        status: "shipped",
        eventId: "shipped",
      });
    }

    res.status(200).json({
      success: true,
      message: "Order marked as shipped successfully",
    });
  } catch (error) {
    console.error("Ship Order Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to update shipment",
    });
  }
});

router.get("/purchases", async (req, res) => {
  try {
    const db = getDB();
    const userId = req.user!.id;

    const orders = await db
      .collection("orders")
      .aggregate([
        {
          $match: {
            buyerId: {
              $in: referenceIds(userId),
            },
          },
        },
        {
          $sort: {
            createdAt: -1,
            _id: -1,
          },
        },
        {
          $lookup: {
            from: "listings",
            let: {
              listingId: "$listingId",
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: [{ $toString: "$_id" }, { $toString: "$$listingId" }],
                  },
                },
              },
              {
                $project: {
                  title: 1,
                  images: 1,
                  image: 1,
                  price: 1,
                  condition: 1,
                  location: 1,
                  category: 1,
                  status: 1,
                },
              },
            ],
            as: "listing",
          },
        },
        {
          $unwind: {
            path: "$listing",
            preserveNullAndEmptyArrays: true,
          },
        },
        {
          $lookup: {
            from: "users",
            let: {
              sellerId: "$sellerId",
            },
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
                  image: 1,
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
          $project: {
            _id: 1,
            orderId: 1,
            listingId: 1,
            buyerId: 1,
            sellerId: 1,
            title: 1,
            listingTitle: 1,
            listingImage: 1,
            price: 1,
            amount: 1,
            totalAmount: 1,
            quantity: 1,
            status: 1,
            paymentStatus: 1,
            paymentMethod: 1,
            deliveryStatus: 1,
            refundStatus: 1,
            reviewId: 1,
            isReviewed: 1,
            createdAt: 1,
            updatedAt: 1,
            deliveredAt: 1,
            listing: 1,
            seller: 1,
          },
        },
      ])
      .toArray();

    res.setHeader("Cache-Control", "private, no-store");

    return res.status(200).json({
      success: true,
      message: "Purchases retrieved successfully.",
      total: orders.length,
      orders,
    });
  } catch (error) {
    console.error("Seller purchases error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve purchases.",
    });
  }
});

type SellerProfileDocument = {
  _id: ObjectId | string;
  name?: string;
  email?: string;
  profileImage?: string | null;
  image?: string | null;
  phone?: string;
  address?: string;
  businessName?: string;
  businessDescription?: string;
  role?: string;
  sellerStatus?: string;
  isBanned?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
};

const sellerProfileProjection = {
  _id: 1,
  name: 1,
  email: 1,
  profileImage: 1,
  image: 1,
  phone: 1,
  address: 1,
  businessName: 1,
  businessDescription: 1,
  role: 1,
  sellerStatus: 1,
  createdAt: 1,
  updatedAt: 1,
};

const formatSellerProfile = (user: SellerProfileDocument) => ({
  _id: user._id.toString(),
  name: user.name ?? "",
  email: user.email ?? "",
  profileImage: user.profileImage ?? user.image ?? "",
  phone: user.phone ?? "",
  address: user.address ?? "",
  businessName: user.businessName ?? "",
  businessDescription: user.businessDescription ?? "",
  role: user.role ?? "seller",
  sellerStatus: user.sellerStatus ?? "",
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const isValidSellerImage = (value: string) => {
  if (!value) return true;

  try {
    const url = new URL(value);

    return (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
};

router.get("/profile", async (req, res): Promise<void> => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const db = getDB();

    const seller = await db.collection<SellerProfileDocument>("users").findOne(
      {
        _id: {
          $in: referenceIds(userId),
        },
        role: "seller",
        sellerStatus: "approved",
        isBanned: { $ne: true },
      },
      {
        projection: sellerProfileProjection,
      },
    );

    if (!seller) {
      res.status(404).json({
        success: false,
        message: "Approved seller profile not found",
      });
      return;
    }

    const profile = formatSellerProfile(seller);

    if (!profile.businessName || seller.businessDescription == null) {
      const application = await db.collection("seller_applications").findOne(
        {
          userId: {
            $in: referenceIds(userId),
          },
          status: "approved",
        },
        {
          sort: {
            updatedAt: -1,
            _id: -1,
          },
          projection: {
            businessName: 1,
            businessDescription: 1,
          },
        },
      );

      if (application) {
        profile.businessName =
          profile.businessName || application.businessName || "";

        profile.businessDescription =
          seller.businessDescription ?? application.businessDescription ?? "";
      }
    }

    res.status(200).json({
      success: true,
      profile,
    });
  } catch (error) {
    console.error("Seller Profile Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve seller profile",
    });
  }
});

router.patch("/profile", async (req, res): Promise<void> => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const body = req.body ?? {};

    if (
      typeof body.name !== "string" ||
      typeof body.businessName !== "string" ||
      typeof body.businessDescription !== "string" ||
      typeof body.phone !== "string" ||
      typeof body.address !== "string" ||
      typeof body.profileImage !== "string"
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid seller profile information",
      });
      return;
    }

    const name = body.name.trim();
    const businessName = body.businessName.trim();

    const businessDescription = body.businessDescription.trim();

    const phone = body.phone.trim();
    const address = body.address.trim();
    const profileImage = body.profileImage.trim();

    if (name.length < 2 || name.length > 100) {
      res.status(400).json({
        success: false,
        message: "Name must contain 2 to 100 characters",
      });
      return;
    }

    if (businessName.length < 2 || businessName.length > 150) {
      res.status(400).json({
        success: false,
        message: "Business name must contain 2 to 150 characters",
      });
      return;
    }

    if (businessDescription.length > 1500) {
      res.status(400).json({
        success: false,
        message: "Business description cannot exceed 1500 characters",
      });
      return;
    }

    if (
      phone &&
      (!/^\+?[0-9\s()-]{7,20}$/.test(phone) ||
        phone.replace(/\D/g, "").length < 7 ||
        phone.replace(/\D/g, "").length > 15)
    ) {
      res.status(400).json({
        success: false,
        message: "Please provide a valid phone number",
      });
      return;
    }

    if (address.length > 500) {
      res.status(400).json({
        success: false,
        message: "Address cannot exceed 500 characters",
      });
      return;
    }

    if (profileImage.length > 2048 || !isValidSellerImage(profileImage)) {
      res.status(400).json({
        success: false,
        message: "Please provide a valid profile image URL",
      });
      return;
    }

    const users = getDB().collection<SellerProfileDocument>("users");

    const filter = {
      _id: {
        $in: referenceIds(userId),
      },
      role: "seller",
      sellerStatus: "approved",
      isBanned: { $ne: true },
    };

    const result = await users.updateOne(filter, {
      $set: {
        name,
        businessName,
        businessDescription,
        phone,
        address,
        profileImage,
        updatedAt: new Date(),
      },
    });

    if (!result.matchedCount) {
      res.status(404).json({
        success: false,
        message: "Approved seller profile not found",
      });
      return;
    }

    const updatedSeller = await users.findOne(filter, {
      projection: sellerProfileProjection,
    });

    if (!updatedSeller) {
      res.status(404).json({
        success: false,
        message: "Updated seller profile not found",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Seller profile updated successfully",
      profile: formatSellerProfile(updatedSeller),
    });
  } catch (error) {
    console.error("Seller Profile Update Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to update seller profile",
    });
  }
});

router.use(purchaseRouter);

export default router;
