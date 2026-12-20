export const CONDITIONS = [
  "new",
  "like-new",
  "used",
  "refurbished"
] as const;

export type ProductCondition =
  (typeof CONDITIONS)[number];

export type Filters = {
  search?: string;
  location?: string;
  minPrice?: number;
  maxPrice?: number;
  condition?: ProductCondition;
};

export function mergeFilters(
  previous: Filters,
  raw: unknown
): Filters {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw)
  ) {
    throw new Error("Invalid filter object");
  }

  const obj = raw as Record<string, unknown>;

  const out: Filters =
    obj.mode === "refine"
      ? { ...previous }
      : {};

  for (const key of ["search", "location"] as const) {
    const value = obj[key];

    if (value === undefined) {
      continue;
    }

    if (value === null) {
      delete out[key];
    } else if (
      typeof value === "string" &&
      value.trim() &&
      value.length <= 100
    ) {
      out[key] = value.trim();
    } else {
      throw new Error("Invalid text filter");
    }
  }

  for (const key of [
    "minPrice",
    "maxPrice"
  ] as const) {
    const value = obj[key];

    if (value === undefined) {
      continue;
    }

    if (value === null) {
      delete out[key];
    } else if (
      typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= 0
    ) {
      out[key] = value;
    } else {
      throw new Error("Invalid price filter");
    }
  }

  if (obj.condition !== undefined) {
    if (obj.condition === null) {
      delete out.condition;
    } else if (
      typeof obj.condition === "string" &&
      CONDITIONS.some(
        (condition) => condition === obj.condition
      )
    ) {
      out.condition =
        obj.condition as ProductCondition;
    } else {
      throw new Error("Invalid product condition");
    }
  }

  return out;
}

export function validatePreviousFilters(
  value: unknown
): Filters {
  if (value === undefined || value === null) {
    return {};
  }

  const filters = mergeFilters({}, value);

  if (
    filters.minPrice !== undefined &&
    filters.maxPrice !== undefined &&
    filters.minPrice > filters.maxPrice
  ) {
    throw new Error("Invalid previous price range");
  }

  return filters;
}