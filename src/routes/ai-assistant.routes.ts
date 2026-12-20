import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import {
  parseShoppingQuery,
  type AssistantIntent,
  type Language
} from "../services/ai-assistant.service.js";

import {
  findProducts
} from "../services/ai-product.service.js";

import type {
  Filters
} from "../services/ai-filter.service.js";

const aiAssistantRoutes = Router();

type Products =
  Awaited<ReturnType<typeof findProducts>>;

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

const faqAnswers = {
  buy: {
    en: [
      "How to buy a product on Bechedaw",
      "1. Sign in to your account.",
      "2. Browse listings or search for a product.",
      "3. Open the listing and check its price, condition and seller information.",
      "4. Select the purchase option and enter your shipping details.",
      "5. Complete the Stripe payment.",
      "6. Check My Orders in your dashboard for updates."
    ].join("\n"),

    bn: [
      "Bechedaw থেকে পণ্য কেনার নিয়ম",
      "১. আপনার অ্যাকাউন্টে লগইন করুন।",
      "২. Browse Listings থেকে পণ্য খুঁজুন।",
      "৩. পণ্যের দাম, অবস্থা এবং বিক্রেতার তথ্য যাচাই করুন।",
      "৪. কেনার অপশন নির্বাচন করে শিপিং তথ্য দিন।",
      "৫. Stripe-এর মাধ্যমে পেমেন্ট সম্পন্ন করুন।",
      "৬. Dashboard-এর My Orders থেকে অর্ডারের অবস্থা দেখুন।"
    ].join("\n")
  },

  sell: {
    en: [
      "How to sell on Bechedaw",
      "1. Sign in and open your dashboard.",
      "2. Select Become a Seller and submit your application.",
      "3. Wait for admin approval.",
      "4. Open your Seller Dashboard after approval.",
      "5. Create a listing with title, description, category, condition, price, location and images.",
      "6. Submit the listing and check its approval status before expecting it to appear publicly."
    ].join("\n"),

    bn: [
      "Bechedaw-এ পণ্য বিক্রির নিয়ম",
      "১. লগইন করে Dashboard-এ প্রবেশ করুন।",
      "২. Become a Seller থেকে আবেদন জমা দিন।",
      "৩. অ্যাডমিনের অনুমোদনের জন্য অপেক্ষা করুন।",
      "৪. অনুমোদনের পর Seller Dashboard খুলুন।",
      "৫. পণ্যের নাম, বিবরণ, ক্যাটাগরি, অবস্থা, দাম, লোকেশন এবং ছবি দিয়ে Listing তৈরি করুন।",
      "৬. Listing জমা দিয়ে অনুমোদনের অবস্থা যাচাই করুন।"
    ].join("\n")
  },

  payment: {
    en: [
      "How payment works",
      "1. Choose a product and proceed to checkout.",
      "2. Enter and verify your shipping information.",
      "3. Review the final amount.",
      "4. Complete payment through Stripe Checkout.",
      "5. Wait for payment verification.",
      "6. Check My Orders and Payment History for confirmation.",
      "",
      "If payment appears incomplete, check your payment history before trying again. Never share your PIN, OTP or card details in this chat."
    ].join("\n"),

    bn: [
      "পেমেন্ট করার নিয়ম",
      "১. পণ্য নির্বাচন করে Checkout-এ যান।",
      "২. শিপিং তথ্য পূরণ ও যাচাই করুন।",
      "৩. সর্বমোট মূল্য দেখে নিন।",
      "৪. Stripe Checkout-এর মাধ্যমে পেমেন্ট করুন।",
      "৫. পেমেন্ট যাচাই সম্পন্ন হওয়া পর্যন্ত অপেক্ষা করুন।",
      "৬. My Orders এবং Payment History থেকে নিশ্চিত হোন।",
      "",
      "পেমেন্ট অসম্পূর্ণ দেখালে পুনরায় চেষ্টা করার আগে Payment History দেখুন। এই চ্যাটে কখনো PIN, OTP বা কার্ডের তথ্য দেবেন না।"
    ].join("\n")
  },

  review: {
    en: [
      "How to leave a review",
      "1. Wait until your order status is Delivered.",
      "2. Open My Orders from your dashboard.",
      "3. Open the delivered order.",
      "4. Select Leave a Review.",
      "5. Choose a rating from 1 to 5 and write your feedback.",
      "6. Submit your review.",
      "",
      "Only one review is allowed per delivered order."
    ].join("\n"),

    bn: [
      "রিভিউ দেওয়ার নিয়ম",
      "১. অর্ডারের স্ট্যাটাস Delivered হওয়া পর্যন্ত অপেক্ষা করুন।",
      "২. Dashboard থেকে My Orders খুলুন।",
      "৩. ডেলিভারি সম্পন্ন হওয়া অর্ডারটি খুলুন।",
      "৪. Leave a Review নির্বাচন করুন।",
      "৫. ১ থেকে ৫ পর্যন্ত রেটিং এবং মতামত দিন।",
      "৬. রিভিউ জমা দিন।",
      "",
      "প্রতিটি Delivered অর্ডারের জন্য একবার রিভিউ দেওয়া যাবে।"
    ].join("\n")
  },

  condition: {
    en: [
      "Understanding product conditions",
      "",
      "New — The seller describes the product as unused.",
      "",
      "Like New — Previously used but with little visible wear.",
      "",
      "Used — Previously owned and may have signs of regular use.",
      "",
      "Refurbished — Previously used or returned and subsequently repaired or restored.",
      "",
      "Check the listing photos, description, warranty information and any disclosed defects before buying."
    ].join("\n"),

    bn: [
      "পণ্যের অবস্থার পার্থক্য",
      "",
      "New — বিক্রেতার বিবরণ অনুযায়ী অব্যবহৃত পণ্য।",
      "",
      "Like New — আগে ব্যবহার করা হয়েছে, তবে ব্যবহারের চিহ্ন খুবই কম।",
      "",
      "Used — আগে ব্যবহার করা হয়েছে এবং ব্যবহারের চিহ্ন থাকতে পারে।",
      "",
      "Refurbished — আগে ব্যবহৃত বা ফেরত আসা পণ্য যা মেরামত বা পুনরুদ্ধার করা হয়েছে।",
      "",
      "কেনার আগে ছবি, বিবরণ, ওয়ারেন্টি এবং কোনো ত্রুটি আছে কি না যাচাই করুন।"
    ].join("\n")
  }
};

function formatPrice(
  amount: number,
  language: Language
): string {
  return `৳${amount.toLocaleString(
    language === "bn" ? "bn-BD" : "en-BD",
    {
      maximumFractionDigits: 2
    }
  )}`;
}

function getCategoryMessage(
  category: string | null,
  language: Language
): string {
  if (!category) {
    return language === "bn"
      ? "সঠিক ক্যাটাগরি নির্ধারণ করতে পারিনি। পণ্যের নাম বলুন অথবা Categories পেজ থেকে বর্তমানে উপলব্ধ ক্যাটাগরিগুলো দেখুন।"
      : "I couldn't identify a suitable category. Tell me the product name or explore the available categories on the Categories page.";
  }

  return language === "bn"
    ? `এই পণ্যের জন্য "${category}" ক্যাটাগরি উপযুক্ত হতে পারে। Categories পেজ থেকে এই ক্যাটাগরির পণ্যগুলো দেখতে পারেন।`
    : `The "${category}" category may be a good match for this product. Explore it from the Categories page.`;
}

function getFAQMessage(
  intent: AssistantIntent,
  language: Language,
  category: string | null
): string | null {
  if (intent === "category") {
    return getCategoryMessage(category, language);
  }

  if (
    intent === "buy" ||
    intent === "sell" ||
    intent === "payment" ||
    intent === "review" ||
    intent === "condition"
  ) {
    return faqAnswers[intent][language];
  }

  return null;
}

function getNoResultsMessage(
  filters: Filters,
  language: Language
): string {
  const hasBudget =
    filters.minPrice !== undefined ||
    filters.maxPrice !== undefined;

  const constraints: string[] = [];

  if (filters.condition) {
    constraints.push(
      language === "bn" ? "পণ্যের অবস্থা" : "condition"
    );
  }

  if (filters.location) {
    constraints.push(
      language === "bn" ? "লোকেশন" : "location"
    );
  }

  if (hasBudget) {
    constraints.push(
      language === "bn" ? "বাজেট" : "budget"
    );
  }

  if (!constraints.length) {
    return language === "bn"
      ? "বর্তমানে এই পণ্যটি পাওয়া যায়নি। অন্য কোনো নাম বা ব্র্যান্ড দিয়ে চেষ্টা করুন।"
      : "I couldn't find any matching products. Try another name or brand.";
  }

  return language === "bn"
    ? `আপনার চাহিদা অনুযায়ী কোনো পণ্য পাওয়া যায়নি। ${constraints.join(", ")} পরিবর্তন করে আবার চেষ্টা করতে পারেন।`
    : `I couldn't find a matching product. Try adjusting your ${constraints.join(", ")}.`;
}

function getProductMessage(
  products: Products,
  filters: Filters,
  language: Language,
  category: string | null,
  explainPrices: boolean
): string {
  if (!products.length) {
    const noResults = getNoResultsMessage(
      filters,
      language
    );

    return category
      ? `${noResults}\n\n${getCategoryMessage(
          category,
          language
        )}`
      : noResults;
  }

  const prices = products.map(
    (product) => product.price
  );

  const lowest = Math.min(...prices);
  const highest = Math.max(...prices);

  const lines: string[] = [];

  if (language === "bn") {
    lines.push(
      `আপনার চাহিদা অনুযায়ী ${products.length.toLocaleString("bn-BD")}টি পণ্য দেখাচ্ছি।`
    );
  } else {
    lines.push(
      products.length === 1
        ? "I found one matching product."
        : `Here are ${products.length} matching products.`
    );
  }

  if (category) {
    lines.push(
      language === "bn"
        ? `প্রস্তাবিত ক্যাটাগরি: ${category}`
        : `Suggested category: ${category}`
    );
  }

  if (filters.condition) {
    lines.push(
      language === "bn"
        ? `পণ্যের অবস্থা: ${filters.condition}`
        : `Condition: ${filters.condition}`
    );
  }

  if (lowest === highest) {
    lines.push(
      language === "bn"
        ? `তালিকাভুক্ত মূল্য: ${formatPrice(lowest, language)}`
        : `Listed price: ${formatPrice(lowest, language)}`
    );
  } else {
    lines.push(
      language === "bn"
        ? `দেখানো পণ্যের মূল্যসীমা: ${formatPrice(lowest, language)} – ${formatPrice(highest, language)}`
        : `Price range shown: ${formatPrice(lowest, language)} – ${formatPrice(highest, language)}`
    );
  }

  if (filters.minPrice !== undefined) {
    lines.push(
      language === "bn"
        ? `সর্বনিম্ন বাজেট: ${formatPrice(filters.minPrice, language)}`
        : `Minimum budget: ${formatPrice(filters.minPrice, language)}`
    );
  }

  if (filters.maxPrice !== undefined) {
    const difference = filters.maxPrice - lowest;

    lines.push(
      language === "bn"
        ? `আপনার সর্বোচ্চ বাজেট: ${formatPrice(filters.maxPrice, language)}`
        : `Your maximum budget: ${formatPrice(filters.maxPrice, language)}`
    );

    if (difference > 0) {
      lines.push(
        language === "bn"
          ? `দেখানো পণ্যগুলোর মধ্যে সর্বনিম্ন দামটি আপনার সর্বোচ্চ বাজেটের চেয়ে ${formatPrice(difference, language)} কম।`
          : `The lowest displayed price is ${formatPrice(difference, language)} below your maximum budget.`
      );
    } else {
      lines.push(
        language === "bn"
          ? "সর্বনিম্ন দামটি আপনার সর্বোচ্চ বাজেটের সমান।"
          : "The lowest displayed price matches your maximum budget."
      );
    }
  }

  if (explainPrices) {
    lines.push("");

    products.forEach((product, index) => {
      const difference =
        filters.maxPrice !== undefined
          ? filters.maxPrice - product.price
          : undefined;

      const comparison =
        difference !== undefined
          ? language === "bn"
            ? ` — সর্বোচ্চ বাজেট থেকে ${formatPrice(difference, language)} অবশিষ্ট`
            : ` — ${formatPrice(difference, language)} remaining`
          : "";

      lines.push(
        `${index + 1}. ${product.title} — ${formatPrice(product.price, language)}${comparison}`
      );
    });
  }

  lines.push(
    language === "bn"
      ? "\nকেনার আগে পণ্যের বিস্তারিত ও Checkout-এর চূড়ান্ত মূল্য যাচাই করুন।"
      : "\nCheck the listing details and final checkout amount before buying."
  );

  return lines.join("\n");
}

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
        language,
        intent,
        category
      } = result;

      const faqMessage = getFAQMessage(
        intent,
        language,
        category
      );

      if (faqMessage) {
        res.status(200).json({
          success: true,
          message: faqMessage,
          data: {
            intent,
            filters,
            language,
            category,
            products: [],
            total: 0
          }
        });

        return;
      }

      if (intent === "price" && !filters.search) {
        res.status(200).json({
          success: true,
          message:
            language === "bn"
              ? "পণ্যের দাম তুলনা করতে পণ্যের নাম ও বাজেট বলুন। আমি বর্তমান লিস্টিংয়ের আসল দাম এবং আপনার বাজেটের পার্থক্য দেখাতে পারব।"
              : "Tell me the product name and your budget. I can compare actual listing prices with your budget.",
          data: {
            intent,
            filters,
            language,
            category,
            products: [],
            total: 0
          }
        });

        return;
      }

      const products = await findProducts(filters);

      const message = getProductMessage(
        products,
        filters,
        language,
        category,
        intent === "price"
      );

      res.status(200).json({
        success: true,
        message,
        data: {
          intent,
          filters,
          language,
          category,
          products,
          total: products.length
        }
      });
    } catch (error) {
      console.error(
        "AI Shopping Assistant Error:",
        error instanceof Error
          ? error.name
          : "Unknown error"
      );

      const isBangla =
        typeof req.body?.message === "string" &&
        /[\u0980-\u09FF]/.test(req.body.message);

      res.status(500).json({
        success: false,
        message: isBangla
          ? "অনুরোধ সম্পন্ন করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।"
          : "Unable to process your request. Please try again."
      });
    }
  }
);

export default aiAssistantRoutes;