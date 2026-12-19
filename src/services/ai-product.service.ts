import { getDB } from "../config/db.js";
import type { Document } from "mongodb";
import type { Filters } from "./ai-filter.service.js";

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const keywordAliases: Record<string, string> = {
  phone: "phone|mobile|ফোন|মোবাইল",
  laptop: "laptop|notebook|ল্যাপটপ",
  bicycle: "bicycle|cycle|সাইকেল",
  headphone: "headphone|headset|হেডফোন",
  television: "television|\\btv\\b|টিভি",
  sofa: "sofa|couch|সোফা",
  refrigerator: "refrigerator|fridge|ফ্রিজ",
  camera: "camera|ক্যামেরা",
  watch: "watch|ঘড়ি",
  monitor: "monitor|মনিটর"
};

const normalizeKeyword = (word: string) => {
  if (
    /^(smartphones?|phones?|mobiles?|ফোন|মোবাইল)$/.test(
      word
    )
  ) {
    return "phone";
  }

  if (
    /^(laptops?|notebooks?|ল্যাপটপ)$/.test(word)
  ) {
    return "laptop";
  }

  if (
    /^(bicycles?|cycles?|সাইকেল)$/.test(word)
  ) {
    return "bicycle";
  }

  if (
    /^(headphones?|headsets?|হেডফোন)$/.test(word)
  ) {
    return "headphone";
  }

  if (
    /^(tv|televisions?|টিভি)$/.test(word)
  ) {
    return "television";
  }

  if (
    /^(sofas?|couches|couch|সোফা)$/.test(word)
  ) {
    return "sofa";
  }

  if (
    /^(fridges?|refrigerators?|ফ্রিজ)$/.test(word)
  ) {
    return "refrigerator";
  }

  if (/^(cameras?|ক্যামেরা)$/.test(word)) {
    return "camera";
  }

  if (/^(watches|watch|ঘড়ি)$/.test(word)) {
    return "watch";
  }

  if (/^(monitors?|মনিটর)$/.test(word)) {
    return "monitor";
  }

  return word;
};

const getKeywordPatterns = (search: string) => {
  const words = search
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(normalizeKeyword);

  const uniqueWords = [...new Set(words)];

  return uniqueWords.map((word) => {
    const pattern =
      Object.prototype.hasOwnProperty.call(
        keywordAliases,
        word
      )
        ? keywordAliases[word]!
        : escapeRegex(word);

    return new RegExp(pattern, "i");
  });
};

const getLocationPattern = (location: string) => {
  const normalized = location.toLowerCase().trim();

  const locations: Record<string, string> = {
    dhaka: "dhaka|ঢাকা",
    dinajpur: "dinajpur|দিনাজপুর",
    chattogram: "chattogram|chittagong|চট্টগ্রাম",
    chittagong: "chattogram|chittagong|চট্টগ্রাম",
    khulna: "khulna|খুলনা",
    rajshahi: "rajshahi|রাজশাহী",
    rangpur: "rangpur|রংপুর",
    sylhet: "sylhet|সিলেট",
    barishal: "barishal|barisal|বরিশাল",
    barisal: "barishal|barisal|বরিশাল",
    mymensingh: "mymensingh|ময়মনসিংহ"
  };

  const pattern =
    Object.prototype.hasOwnProperty.call(
      locations,
      normalized
    )
      ? locations[normalized]!
      : escapeRegex(normalized);

  return new RegExp(pattern, "i");
};

export async function findProducts(
  filters: Filters
) {
  const {
    search,
    location,
    minPrice,
    maxPrice
  } = filters;

  if (!search?.trim()) {
    return [];
  }

  const patterns = getKeywordPatterns(search);

  if (!patterns.length) {
    return [];
  }

  const price: Document = {
    $gte: minPrice ?? 0
  };

  if (maxPrice !== undefined) {
    price.$lte = maxPrice;
  }

  const match: Document = {
    status: {
      $in: ["approved", "active"]
    },
    adminRemoved: {
      $ne: true
    },
    price,
    $and: patterns.map((regex) => ({
      $or: [
        { title: regex },
        { description: regex }
      ]
    }))
  };

  if (location?.trim()) {
    match.location = getLocationPattern(location);
  }

  const exactPattern = new RegExp(
    escapeRegex(search.trim()),
    "i"
  );

  const rows = await getDB()
    .collection("listings")
    .aggregate(
      [
        {
          $match: match
        },
        {
          $addFields: {
            score: {
              $add: [
                {
                  $cond: [
                    {
                      $regexMatch: {
                        input: {
                          $ifNull: ["$title", ""]
                        },
                        regex: exactPattern
                      }
                    },
                    10,
                    0
                  ]
                },
                ...patterns.map((regex) => ({
                  $cond: [
                    {
                      $regexMatch: {
                        input: {
                          $ifNull: ["$title", ""]
                        },
                        regex
                      }
                    },
                    3,
                    0
                  ]
                }))
              ]
            }
          }
        },
        {
          $sort: {
            score: -1,
            createdAt: -1,
            _id: -1
          }
        },
        {
          $limit: 6
        },
        {
          $project: {
            title: 1,
            price: 1,
            location: 1,
            condition: 1,
            images: 1
          }
        }
      ],
      {
        maxTimeMS: 5000
      }
    )
    .toArray();

  return rows.map((row) => ({
    _id: String(row._id),
    title: row.title,
    price: row.price,
    location: row.location,
    condition: row.condition,
    image: Array.isArray(row.images)
      ? row.images[0] ?? null
      : null,
    detailsUrl:
      "/api/listings/" +
      encodeURIComponent(String(row._id))
  }));
}