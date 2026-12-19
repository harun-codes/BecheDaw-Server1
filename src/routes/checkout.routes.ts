import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { authenticate } from "../middlewares/auth.middleware.js";

const router = Router();

router.use(authenticate);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

type CheckoutUser = {
  _id: ObjectId | string;
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  profileImage?: string | null;
  businessName?: string;
  role?: string;
  sellerStatus?: string;
  isBanned?: boolean;
};

type ShippingAddress = {
  fullName: string;
  phone: string;
  address: string;
  city: string;
  district: string;
  postalCode: string;
};

const referenceIds = (id: string) =>
  ObjectId.isValid(id)
    ? [id, new ObjectId(id)]
    : [id];

const getIdString = (value: unknown): string => {
  if (value instanceof ObjectId) {
    return value.toHexString();
  }

  return typeof value === "string"
    ? value.trim()
    : "";
};

const getText = (value: unknown): string => {
  return typeof value === "string"
    ? value.trim()
    : "";
};

const getCheckoutInformation = async (
  listingId: string,
  userId: string
) => {
  const db = getDB();

  const users = db.collection<CheckoutUser>("users");

  const buyer = await users.findOne(
    {
      _id: {
        $in: referenceIds(userId)
      },
      isBanned: {
        $ne: true
      },
      $or: [
        {
          role: "user"
        },
        {
          role: "seller",
          sellerStatus: "approved"
        }
      ]
    },
    {
      projection: {
        name: 1,
        email: 1,
        phone: 1,
        address: 1,
        profileImage: 1,
        role: 1,
        sellerStatus: 1
      }
    }
  );

  if (!buyer) {
    return {
      success: false as const,
      status: 403,
      message:
        "Your account is not eligible to purchase products"
    };
  }

  const listing = await db.collection("listings").findOne(
    {
      _id: new ObjectId(listingId)
    },
    {
      projection: {
        title: 1,
        description: 1,
        price: 1,
        images: 1,
        condition: 1,
        location: 1,
        categoryId: 1,
        sellerId: 1,
        status: 1,
        adminRemoved: 1
      }
    }
  );

  if (!listing) {
    return {
      success: false as const,
      status: 404,
      message: "Product not found"
    };
  }

  if (listing.adminRemoved === true) {
    return {
      success: false as const,
      status: 409,
      message: "This product is no longer available"
    };
  }

  if (listing.status === "sold") {
    return {
      success: false as const,
      status: 409,
      message: "This product has already been sold"
    };
  }

  if (
    !["approved", "active"].includes(listing.status)
  ) {
    return {
      success: false as const,
      status: 409,
      message:
        "This product is not available for purchase"
    };
  }

  const sellerId = getIdString(listing.sellerId);

  if (!sellerId) {
    return {
      success: false as const,
      status: 409,
      message: "Product seller information is unavailable"
    };
  }

  if (
    sellerId === getIdString(buyer._id) ||
    sellerId === userId
  ) {
    return {
      success: false as const,
      status: 403,
      message: "You cannot purchase your own product"
    };
  }

  const seller = await users.findOne(
    {
      _id: {
        $in: referenceIds(sellerId)
      },
      role: "seller",
      sellerStatus: "approved",
      isBanned: {
        $ne: true
      }
    },
    {
      projection: {
        name: 1,
        businessName: 1,
        profileImage: 1
      }
    }
  );

  if (!seller) {
    return {
      success: false as const,
      status: 409,
      message:
        "This seller is currently unavailable"
    };
  }

  const amount = Number(listing.price);

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isSafeInteger(Math.round(amount * 100)) ||
    Math.abs(amount * 100 - Math.round(amount * 100)) >
      0.000001
  ) {
    return {
      success: false as const,
      status: 409,
      message: "Invalid product price"
    };
  }

  return {
    success: true as const,

    listing: {
      _id: listing._id.toString(),
      title: listing.title,
      description: listing.description,
      images: listing.images ?? [],
      condition: listing.condition,
      location: listing.location,
      categoryId: listing.categoryId,
      price: amount,
      status: listing.status
    },

    buyer: {
      _id: buyer._id.toString(),
      name: buyer.name ?? "",
      email: buyer.email ?? "",
      phone: buyer.phone ?? "",
      address: buyer.address ?? "",
      profileImage: buyer.profileImage ?? "",
      role: buyer.role
    },

    seller: {
      _id: seller._id.toString(),
      name: seller.name ?? "",
      businessName: seller.businessName ?? "",
      profileImage: seller.profileImage ?? ""
    },

    summary: {
      subtotal: amount,
      shippingFee: 0,
      totalAmount: amount,
      currency: "BDT"
    }
  };
};

const validateShippingAddress = (
  value: unknown
): {
  valid: boolean;
  message?: string;
  address?: ShippingAddress;
} => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return {
      valid: false,
      message: "Shipping information is required"
    };
  }

  const input = value as Record<string, unknown>;

  const fullName = getText(input.fullName);
  const phone = getText(input.phone);
  const address = getText(input.address);
  const city = getText(input.city);
  const district = getText(input.district);
  const postalCode = getText(input.postalCode);

  if (fullName.length < 2 || fullName.length > 100) {
    return {
      valid: false,
      message:
        "Full name must contain 2 to 100 characters"
    };
  }

  if (
    !/^\+?[0-9\s()-]{7,20}$/.test(phone) ||
    phone.replace(/\D/g, "").length < 7 ||
    phone.replace(/\D/g, "").length > 15
  ) {
    return {
      valid: false,
      message: "Please provide a valid phone number"
    };
  }

  if (
    address.length < 5 ||
    address.length > 500
  ) {
    return {
      valid: false,
      message:
        "Address must contain 5 to 500 characters"
    };
  }

  if (
    city.length < 2 ||
    city.length > 100
  ) {
    return {
      valid: false,
      message: "Please provide a valid city"
    };
  }

  if (
    district.length < 2 ||
    district.length > 100
  ) {
    return {
      valid: false,
      message: "Please provide a valid district"
    };
  }

  if (
    postalCode &&
    !/^[0-9]{4,10}$/.test(postalCode)
  ) {
    return {
      valid: false,
      message: "Please provide a valid postal code"
    };
  }

  return {
    valid: true,
    address: {
      fullName,
      phone,
      address,
      city,
      district,
      postalCode
    }
  };
};

router.get(
  "/:listingId",
  async (req, res): Promise<void> => {
    try {
      const userId = req.user?.id;

      const { listingId } = req.params;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required"
        });
        return;
      }

      if (
        typeof listingId !== "string" ||
        !ObjectId.isValid(listingId)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid listing ID"
        });
        return;
      }

      const checkout = await getCheckoutInformation(
        listingId,
        userId
      );

      if (!checkout.success) {
        res.status(checkout.status).json({
          success: false,
          message: checkout.message
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: "Checkout information retrieved",
        listing: checkout.listing,
        buyer: checkout.buyer,
        seller: checkout.seller,
        summary: checkout.summary
      });
    } catch (error) {
      console.error("Checkout Details Error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to retrieve checkout information"
      });
    }
  }
);

router.post(
  "/:listingId/confirm",
  async (req, res): Promise<void> => {
    try {
      const userId = req.user?.id;

      const { listingId } = req.params;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required"
        });
        return;
      }

      if (
        typeof listingId !== "string" ||
        !ObjectId.isValid(listingId)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid listing ID"
        });
        return;
      }

      const shipping = validateShippingAddress(
        req.body?.shippingAddress
      );

      if (!shipping.valid || !shipping.address) {
        res.status(400).json({
          success: false,
          message:
            shipping.message ||
            "Invalid shipping information"
        });
        return;
      }

      const checkout = await getCheckoutInformation(
        listingId,
        userId
      );

      if (!checkout.success) {
        res.status(checkout.status).json({
          success: false,
          message: checkout.message
        });
        return;
      }

      res.status(200).json({
        success: true,
        message:
          "Checkout information verified successfully",

        listing: checkout.listing,
        buyer: checkout.buyer,
        seller: checkout.seller,
        shippingAddress: shipping.address,
        summary: checkout.summary
      });
    } catch (error) {
      console.error("Checkout Confirmation Error:", error);

      res.status(500).json({
        success: false,
        message: "Unable to confirm checkout information"
      });
    }
  }
);

export {
  getCheckoutInformation,
  validateShippingAddress
};

export default router;