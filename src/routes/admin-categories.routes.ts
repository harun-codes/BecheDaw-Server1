
import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireAdmin);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isValidImageUrl = (value: string) => {
  if (!value) return true;

  try {
    const url = new URL(value);

    return (
      url.protocol === "http:" ||
      url.protocol === "https:"
    );
  } catch {
    return false;
  }
};

const getListingCount = async (categoryId: ObjectId) => {
  return getDB()
    .collection("listings")
    .countDocuments({
      categoryId: {
        $in: [
          categoryId,
          categoryId.toHexString(),
        ],
      },
    });
};

router.get("/", async (_req, res): Promise<void> => {
  try {
    const db = getDB();

    const categoryDocuments = await db
      .collection("categories")
      .find({})
      .sort({ createdAt: -1, name: 1 })
      .toArray();

    const categories = await Promise.all(
      categoryDocuments.map(async (category) => {
        const listingCount = await getListingCount(
          category._id as ObjectId
        );

        return {
          ...category,
          listingCount,
        };
      })
    );

    res.status(200).json({
      success: true,
      count: categories.length,
      categories,
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to retrieve categories",
    });
  }
});

router.post("/", async (req, res): Promise<void> => {
  try {
    const body = req.body ?? {};

    const name =
      typeof body.name === "string"
        ? body.name.trim()
        : "";

    const description =
      typeof body.description === "string"
        ? body.description.trim()
        : "";

    const image =
      typeof body.image === "string"
        ? body.image.trim()
        : "";

    const isActive =
      typeof body.isActive === "boolean"
        ? body.isActive
        : true;

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({
        success: false,
        message: "Category name must contain 2 to 80 characters",
      });
      return;
    }

    if (description.length > 1000) {
      res.status(400).json({
        success: false,
        message: "Description cannot exceed 1000 characters",
      });
      return;
    }

    if (!isValidImageUrl(image)) {
      res.status(400).json({
        success: false,
        message: "Invalid category image URL",
      });
      return;
    }

    const categories = getDB().collection("categories");

    const duplicate = await categories.findOne({
      name: {
        $regex: `^${escapeRegex(name)}$`,
        $options: "i",
      },
    });

    if (duplicate) {
      res.status(409).json({
        success: false,
        message: "A category with this name already exists",
      });
      return;
    }

    const now = new Date();

    const result = await categories.insertOne({
      name,
      description,
      image,
      isActive,
      createdAt: now,
      updatedAt: now,
    });

    const category = await categories.findOne({
      _id: result.insertedId,
    });

    res.status(201).json({
      success: true,
      message: "Category created successfully",
      category: {
        ...category,
        listingCount: 0,
      },
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to create category",
    });
  }
});

router.patch("/:id", async (req, res): Promise<void> => {
  try {
    const { id } = req.params;

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid category ID",
      });
      return;
    }

    const categoryId = new ObjectId(id);
    const body = req.body ?? {};

    const updates: Record<string, unknown> = {};

    if ("name" in body) {
      if (
        typeof body.name !== "string" ||
        body.name.trim().length < 2 ||
        body.name.trim().length > 80
      ) {
        res.status(400).json({
          success: false,
          message: "Category name must contain 2 to 80 characters",
        });
        return;
      }

      const name = body.name.trim();

      const duplicate = await getDB()
        .collection("categories")
        .findOne({
          name: {
            $regex: `^${escapeRegex(name)}$`,
            $options: "i",
          },
          _id: { $ne: categoryId },
        });

      if (duplicate) {
        res.status(409).json({
          success: false,
          message: "A category with this name already exists",
        });
        return;
      }

      updates.name = name;
    }

    if ("description" in body) {
      if (
        typeof body.description !== "string" ||
        body.description.trim().length > 1000
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid category description",
        });
        return;
      }

      updates.description = body.description.trim();
    }

    if ("image" in body) {
      if (typeof body.image !== "string") {
        res.status(400).json({
          success: false,
          message: "Invalid category image",
        });
        return;
      }

      const image = body.image.trim();

      if (!isValidImageUrl(image)) {
        res.status(400).json({
          success: false,
          message: "Invalid category image URL",
        });
        return;
      }

      updates.image = image;
    }

    if ("isActive" in body) {
      if (typeof body.isActive !== "boolean") {
        res.status(400).json({
          success: false,
          message: "isActive must be true or false",
        });
        return;
      }

      updates.isActive = body.isActive;
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({
        success: false,
        message: "No valid fields provided",
      });
      return;
    }

    updates.updatedAt = new Date();

    const categories = getDB().collection("categories");

    const result = await categories.updateOne(
      { _id: categoryId },
      {
        $set: updates,
      }
    );

    if (result.matchedCount === 0) {
      res.status(404).json({
        success: false,
        message: "Category not found",
      });
      return;
    }

    const category = await categories.findOne({
      _id: categoryId,
    });

    const listingCount = await getListingCount(categoryId);

    res.status(200).json({
      success: true,
      message: "Category updated successfully",
      category: {
        ...category,
        listingCount,
      },
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to update category",
    });
  }
});

router.delete("/:id", async (req, res): Promise<void> => {
  try {
    const { id } = req.params;

    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      res.status(400).json({
        success: false,
        message: "Invalid category ID",
      });
      return;
    }

    const categoryId = new ObjectId(id);

    const categories = getDB().collection("categories");

    const category = await categories.findOne({
      _id: categoryId,
    });

    if (!category) {
      res.status(404).json({
        success: false,
        message: "Category not found",
      });
      return;
    }

    const listingCount = await getListingCount(categoryId);

    if (listingCount > 0) {
      res.status(409).json({
        success: false,
        message: "Cannot delete a category with attached listings",
        listingCount,
      });
      return;
    }

    const result = await categories.deleteOne({
      _id: categoryId,
    });

    if (result.deletedCount === 0) {
      res.status(404).json({
        success: false,
        message: "Category not found",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Category deleted successfully",
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to delete category",
    });
  }
});

export default router;
