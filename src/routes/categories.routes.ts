
import { Router } from "express";
import { getDB } from "../config/db.js";

const router = Router();

router.get("/", async (_req, res): Promise<void> => {
  try {
    const categories = await getDB()
      .collection("categories")
      .find({
        isActive: true
      })
      .project({
        name: 1,
        description: 1,
        image: 1,
        createdAt: 1
      })
      .sort({
        name: 1
      })
      .toArray();

    res.setHeader("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      count: categories.length,
      categories
    });

  } catch (error) {
    console.error("Public Categories Error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve categories"
    });
  }
});

export default router;
