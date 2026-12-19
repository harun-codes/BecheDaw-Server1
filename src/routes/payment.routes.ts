import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { getStripe, getClientUrl } from "../config/stripe.js";
import { authenticate } from "../middlewares/auth.middleware.js";

import {
  getCheckoutInformation,
  validateShippingAddress
} from "./checkout.routes.js";

const router = Router();

router.use(authenticate);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

class CheckoutConflictError extends Error {}

router.post(
  "/create-checkout-session",
  async (req, res): Promise<void> => {
    let createdSessionId: string | null = null;
    let orderSaved = false;

    try {
      const userId = req.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required"
        });
        return;
      }

      const listingId = req.body?.listingId;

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

      const shippingAddress = shipping.address;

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

      const stripe = getStripe();

      const db = getDB();

      const orders = db.collection("orders");

      const payments = db.collection("payments");

      const listings = db.collection("listings");

      const clientUrl = getClientUrl();

      const listingObjectId = new ObjectId(
        checkout.listing._id
      );

      const buyerId = checkout.buyer._id;

      const sellerId = checkout.seller._id;

      const amount = checkout.summary.totalAmount;

      const unitAmount = Math.round(amount * 100);

      if (
        !Number.isFinite(amount) ||
        amount <= 0 ||
        !Number.isSafeInteger(unitAmount)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid payment amount"
        });
        return;
      }

      const existingListing = await listings.findOne(
        {
          _id: listingObjectId
        },
        {
          projection: {
            checkoutOrderId: 1
          }
        }
      );

      if (existingListing?.checkoutOrderId) {
        const existingOrder = await orders.findOne({
          _id: existingListing.checkoutOrderId,
          buyerId,
          status: "pending",
          paymentStatus: "unpaid"
        });

        if (
          existingOrder?.stripeSessionId &&
          existingOrder.amount === amount &&
          JSON.stringify(existingOrder.shippingAddress) ===
            JSON.stringify(shippingAddress)
        ) {
          const existingSession =
            await stripe.checkout.sessions.retrieve(
              existingOrder.stripeSessionId
            );

          if (
            existingSession.status === "open" &&
            existingSession.payment_status === "unpaid" &&
            existingSession.url
          ) {
            res.status(200).json({
              success: true,
              message: "Existing checkout session retrieved",
              checkoutUrl: existingSession.url,
              orderId: existingOrder._id.toString(),
              sessionId: existingSession.id
            });
            return;
          }
        }

        res.status(409).json({
          success: false,
          message:
            "This product already has an active checkout or is awaiting payment verification."
        });
        return;
      }

      const orderId = new ObjectId();

      const paymentId = new ObjectId();

      const transactionId =
        `BDW-${paymentId.toHexString().toUpperCase()}`;

      const now = new Date();

      const expiresAt =
        Math.floor(Date.now() / 1000) + 35 * 60;

      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",

          customer_email:
            checkout.buyer.email || undefined,

          client_reference_id: orderId.toHexString(),

          line_items: [
            {
              price_data: {
                currency: "bdt",

                unit_amount: unitAmount,

                product_data: {
                  name: String(
                    checkout.listing.title
                  ).slice(0, 250)
                }
              },

              quantity: 1
            }
          ],

          metadata: {
            orderId: orderId.toHexString(),
            paymentId: paymentId.toHexString(),
            listingId: listingObjectId.toHexString(),
            buyerId,
            sellerId,
            transactionId
          },

          payment_intent_data: {
            metadata: {
              orderId: orderId.toHexString(),
              paymentId: paymentId.toHexString(),
              listingId: listingObjectId.toHexString(),
              transactionId
            }
          },

          expires_at: expiresAt,

          success_url:
            `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,

          cancel_url:
            `${clientUrl}/payment/cancel?order_id=${orderId.toHexString()}`
        },
        {
          idempotencyKey:
            `bechedaw-checkout-${orderId.toHexString()}`
        }
      );

      createdSessionId = session.id;

      if (!session.url) {
        throw new Error(
          "Stripe checkout URL is unavailable"
        );
      }

      const dbSession = db.client.startSession();

      try {
        await dbSession.withTransaction(async () => {
          const reservedListing =
            await listings.updateOne(
              {
                _id: listingObjectId,

                status: {
                  $in: ["approved", "active"]
                },

                adminRemoved: {
                  $ne: true
                },

                checkoutOrderId: null,

                $expr: {
                  $and: [
                    {
                      $eq: [
                        {
                          $toString: "$sellerId"
                        },
                        sellerId
                      ]
                    },
                    {
                      $eq: [
                        {
                          $convert: {
                            input: "$price",
                            to: "double",
                            onError: null,
                            onNull: null
                          }
                        },
                        checkout.listing.price
                      ]
                    }
                  ]
                }
              },
              {
                $set: {
                  checkoutOrderId: orderId,
                  checkoutExpiresAt:
                    new Date(expiresAt * 1000),
                  updatedAt: now
                }
              },
              {
                session: dbSession
              }
            );

          if (reservedListing.modifiedCount !== 1) {
            throw new CheckoutConflictError(
              "Product availability or price has changed. Please refresh and try again."
            );
          }

          await orders.insertOne(
            {
              _id: orderId,

              buyerId,
              sellerId,

              listingId: listingObjectId,

              listingTitle: checkout.listing.title,

              amount,
              totalAmount: amount,

              shippingFee: checkout.summary.shippingFee,

              quantity: 1,

              currency: "BDT",

              status: "pending",

              paymentStatus: "unpaid",

              paymentMethod: "stripe",

              shippingAddress,

              refundStatus: "none",

              stripeSessionId: session.id,

              transactionId,

              createdAt: now,

              updatedAt: now
            },
            {
              session: dbSession
            }
          );

          await payments.insertOne(
            {
              _id: paymentId,

              orderId,

              listingId: listingObjectId,

              buyerId,
              sellerId,

              transactionId,

              amount,

              currency: "BDT",

              method: "stripe",

              status: "pending",

              stripeSessionId: session.id,

              stripePaymentIntentId: null,

              gatewayResponse: {
                sessionId: session.id,
                paymentStatus: session.payment_status
              },

              createdAt: now,

              updatedAt: now
            },
            {
              session: dbSession
            }
          );
        });

        orderSaved = true;
      } finally {
        await dbSession.endSession();
      }

      res.status(201).json({
        success: true,
        message: "Stripe checkout session created",
        checkoutUrl: session.url,
        orderId: orderId.toHexString(),
        sessionId: session.id,
        transactionId
      });
    } catch (error) {
      if (createdSessionId && !orderSaved) {
        try {
          await getStripe().checkout.sessions.expire(
            createdSessionId
          );
        } catch {
          console.error(
            "Unable to expire unused Stripe session"
          );
        }
      }

      if (error instanceof CheckoutConflictError) {
        res.status(409).json({
          success: false,
          message: error.message
        });
        return;
      }

      console.error(
        "Stripe Checkout Error:",
        error instanceof Error
          ? error.message
          : "Unknown error"
      );

      res.status(500).json({
        success: false,
        message:
          "Unable to initiate payment. Please try again."
      });
    }
  }
);

export default router;