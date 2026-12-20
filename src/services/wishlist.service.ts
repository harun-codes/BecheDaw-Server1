import {
  ObjectId,
  type Document
} from "mongodb";

import { getDB } from "../config/db.js";

export function getWishlistReferenceIds(
  id: string
) {
  return ObjectId.isValid(id)
    ? [id, new ObjectId(id)]
    : [id];
}

export function getWishlistStages(
  userId: string
): Document[] {
  return [
    {
      $match: {
        userId: {
          $in: getWishlistReferenceIds(userId)
        }
      }
    },
    {
      $set: {
        normalizedListingId: {
          $convert: {
            input: "$listingId",
            to: "objectId",
            onError: null,
            onNull: null
          }
        }
      }
    },
    {
      $match: {
        normalizedListingId: {
          $ne: null
        }
      }
    },
    {
      $sort: {
        createdAt: -1,
        _id: -1
      }
    },
    {
      $group: {
        _id: "$normalizedListingId",
        wishlistId: {
          $first: "$_id"
        },
        createdAt: {
          $first: "$createdAt"
        }
      }
    },
    {
      $project: {
        _id: "$wishlistId",
        listingId: {
          $toString: "$_id"
        },
        createdAt: 1
      }
    },
    {
      $sort: {
        createdAt: -1,
        _id: -1
      }
    }
  ];
}

export async function getWishlistCount(
  userId: string
): Promise<number> {
  const result = await getDB()
    .collection("wishlists")
    .aggregate<{ total: number }>([
      ...getWishlistStages(userId),
      {
        $count: "total"
      }
    ])
    .toArray();

  return result[0]?.total ?? 0;
}