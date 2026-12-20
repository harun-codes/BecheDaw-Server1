import { getDB } from "../config/db.js";
import type { Document } from "mongodb";
import type { Filters } from "./ai-filter.service.js";

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const keywordAliases: Record<string, string> = {
  phone:
    "\\b(?:smartphones?|phones?|mobiles?|iphones?)\\b|ফোন|মোবাইল",
  laptop:
    "laptop|notebook|macbook|ল্যাপটপ",
  bicycle:
    "bicycle|\\bcycle\\b|সাইকেল",
  headphone:
    "headphone|headset|হেডফোন",
  television:
    "television|\\btv\\b|টিভি",
  sofa:
    "sofa|couch|সোফা",
  refrigerator:
    "refrigerator|fridge|ফ্রিজ",
  camera:
    "camera|ক্যামেরা",
  watch:
    "watch|ঘড়ি",
  monitor:
    "monitor|মনিটর",
  computer:
    "computer|desktop|কম্পিউটার",
  book:
    "\\bbooks?\\b|বই",
  motorcycle:
    "motorcycle|motorbike|মোটরসাইকেল",
  furniture:
    "furniture|ফার্নিচার",
  tablet:
    "\\btablets?\\b|ipad|ট্যাবলেট"
};

const normalizeKeyword = (word: string) => {
  const aliases: Record<string, string[]> = {
    phone: [
      "phone",
      "phones",
      "smartphone",
      "smartphones",
      "mobile",
      "mobiles",
      "ফোন",
      "মোবাইল"
    ],
    laptop: [
      "laptops",
      "notebook",
      "notebooks",
      "ল্যাপটপ"
    ],
    bicycle: [
      "bicycles",
      "cycle",
      "cycles",
      "সাইকেল"
    ],
    headphone: [
      "headphones",
      "headset",
      "headsets",
      "হেডফোন"
    ],
    television: [
      "tv",
      "televisions",
      "টিভি"
    ],
    sofa: [
      "sofas",
      "couch",
      "couches",
      "সোফা"
    ],
    refrigerator: [
      "fridge",
      "fridges",
      "refrigerators",
      "ফ্রিজ"
    ],
    camera: ["cameras", "ক্যামেরা"],
    watch: ["watches", "ঘড়ি"],
    monitor: ["monitors", "মনিটর"],
    computer: ["computers", "কম্পিউটার"],
    book: ["books", "বই"],
    motorcycle: [
      "motorcycles",
      "motorbike",
      "মোটরসাইকেল"
    ],
    tablet: ["tablets", "ট্যাবলেট"]
  };

  for (const [key, values] of Object.entries(aliases)) {
    if (values.includes(word)) {
      return key;
    }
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
    mymensingh: "mymensingh|ময়মনসিংহ",
    cumilla: "cumilla|comilla|কুমিল্লা",
    gazipur: "gazipur|গাজীপুর",
    narayanganj: "narayanganj|নারায়ণগঞ্জ",
    bogura: "bogura|bogra|বগুড়া"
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

export async function getActiveCategories(): Promise<
  string[]
> {
  const rows = await getDB()
    .collection("categories")
    .find(
      {
        isActive: true
      },
      {
        projection: {
          _id: 0,
          name: 1
        },
        maxTimeMS: 3000
      }
    )
    .sort({ name: 1 })
    .limit(100)
    .toArray();

  const names = rows
    .map((row) =>
      typeof row.name === "string"
        ? row.name.trim()
        : ""
    )
    .filter(
      (name) =>
        name.length > 0 && name.length <= 100
    );

  return [...new Set(names)];
}

export async function findProducts(
  filters: Filters
) {
  const {
    search,
    location,
    minPrice,
    maxPrice,
    condition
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

  if (condition) {
    match.condition = condition;
  }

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

  return rows
    .filter(
      (row) =>
        typeof row.title === "string" &&
        typeof row.price === "number" &&
        Number.isFinite(row.price) &&
        row.price >= 0
    )
    .map((row) => ({
      _id: String(row._id),
      title: String(row.title),
      price: Number(row.price),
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