import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import {
  parseShoppingQuery
} from "../services/ai-assistant.service.js";

import {
  findProducts
} from "../services/ai-product.service.js";

import type {
  Filters
} from "../services/ai-filter.service.js";

const aiAssistantRoutes = Router();

const assistantLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    const isBangla =
      typeof req.body?.message === "string" &&
      /[\u0980-\u09FF]/.test(req.body.message);

    res.status(429).json({
      success: false,
      message: isBangla
        ? "আপনি অল্প সময়ে অনেকগুলো অনুরোধ করেছেন। এক মিনিট পরে আবার চেষ্টা করুন।"
        : "Too many requests. Please try again in a minute."
    });
  }
});

const getSuccessMessage = (
  count: number,
  language: "bn" | "en"
) => {
  if (language === "bn") {
    const number = count.toLocaleString("bn-BD");

    return `আপনার চাহিদা অনুযায়ী ${number}টি পণ্য খুঁজে পেয়েছি।`;
  }

  return count === 1
    ? "I found one product matching your requirements."
    : `I found ${count} products matching your requirements.`;
};

const getNoResultsMessage = (
  filters: Filters,
  language: "bn" | "en"
) => {
  const hasBudget =
    filters.minPrice !== undefined ||
    filters.maxPrice !== undefined;

  const hasLocation = Boolean(filters.location);

  if (language === "bn") {
    if (hasBudget && hasLocation) {
      return "এই বাজেট এবং লোকেশনে কোনো পণ্য পাওয়া যায়নি। বাজেট পরিবর্তন করে অথবা অন্য লোকেশনে খুঁজে দেখতে পারেন।";
    }

    if (hasBudget) {
      return "এই বাজেটের মধ্যে কোনো পণ্য পাওয়া যায়নি। অন্য বাজেট দিয়ে চেষ্টা করতে পারেন।";
    }

    if (hasLocation) {
      return "এই লোকেশনে কোনো পণ্য পাওয়া যায়নি। অন্য লোকেশনে অথবা সব লোকেশনে খুঁজে দেখতে পারেন।";
    }

    return "এই পণ্যটি বর্তমানে খুঁজে পাওয়া যায়নি। অন্য কোনো নাম বা ব্র্যান্ড দিয়ে চেষ্টা করুন।";
  }

  if (hasBudget && hasLocation) {
    return "I couldn't find any matching products within this budget and location. Try changing your budget or searching in another location.";
  }

  if (hasBudget) {
    return "I couldn't find any matching products within your budget. Try a different price range.";
  }

  if (hasLocation) {
    return "I couldn't find any matching products in this location. Try another location or search everywhere.";
  }

  return "I couldn't find any matching products. Try a different product name or brand.";
};

aiAssistantRoutes.post(
  "/chat",
  assistantLimiter,
  async (req, res): Promise<void> => {
    try {
      const result = await parseShoppingQuery(
        req.body?.message,
        req.body?.previousFilters
      );

      if (result.status !== 200) {
        res.status(result.status).json({
          success: false,
          message: result.message
        });

        return;
      }

      const {
        filters,
        language
      } = result;

      const products = await findProducts(filters);

      const message =
        products.length > 0
          ? getSuccessMessage(
              products.length,
              language
            )
          : getNoResultsMessage(
              filters,
              language
            );

      res.status(200).json({
        success: true,
        message,
        data: {
          filters,
          language,
          products,
          total: products.length
        }
      });
    } catch (error) {
      console.error(
        "AI Shopping Assistant Error:",
        error
      );

      const isBangla =
        typeof req.body?.message === "string" &&
        /[\u0980-\u09FF]/.test(req.body.message);

      res.status(500).json({
        success: false,
        message: isBangla
          ? "পণ্য খুঁজতে সমস্যা হয়েছে। আবার চেষ্টা করুন।"
          : "Unable to retrieve product recommendations. Please try again."
      });
    }
  }
);

export default aiAssistantRoutes;