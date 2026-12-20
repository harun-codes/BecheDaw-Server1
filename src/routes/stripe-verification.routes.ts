import { Router, type Request, type Response } from "express";
import { ObjectId } from "mongodb";
import type Stripe from "stripe";

import { getDB } from "../config/db.js";
import { getStripe } from "../config/stripe.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { syncStripeRefund } from "../services/stripe-refund-sync.service.js";
import {
  notifySuccessfulOrder,
  notifyOrderStatus,
} from "../services/notification-events.service.js";
const router = Router();

router.use(authenticate);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

const referenceIds = (id: string) =>
  ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];

async function verifySuccessfulPayment(session: Stripe.Checkout.Session) {
  if (
    session.status !== "complete" ||
    session.payment_status !== "paid" ||
    session.mode !== "payment" ||
    session.livemode
  ) {
    throw new Error("Stripe payment is not verified");
  }

  const orderId = session.metadata?.orderId;
  const paymentId = session.metadata?.paymentId;
  const listingId = session.metadata?.listingId;
  const buyerId = session.metadata?.buyerId;
  const sellerId = session.metadata?.sellerId;
  const transactionId = session.metadata?.transactionId;

  if (
    !orderId ||
    !paymentId ||
    !listingId ||
    !buyerId ||
    !sellerId ||
    !transactionId ||
    !ObjectId.isValid(orderId) ||
    !ObjectId.isValid(paymentId) ||
    !ObjectId.isValid(listingId) ||
    session.client_reference_id !== orderId
  ) {
    throw new Error("Invalid payment metadata");
  }

  const db = getDB();

  const orders = db.collection("orders");
  const payments = db.collection("payments");
  const listings = db.collection("listings");

  const orderObjectId = new ObjectId(orderId);
  const paymentObjectId = new ObjectId(paymentId);
  const listingObjectId = new ObjectId(listingId);

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;

  if (!paymentIntentId) {
    throw new Error("Missing Stripe payment intent");
  }

  const dbSession = db.client.startSession();

  try {
    const receipt = await dbSession.withTransaction(async () => {
      const order = await orders.findOne(
        {
          _id: orderObjectId,
          stripeSessionId: session.id,
          transactionId,
          buyerId,
          sellerId,
          listingId: listingObjectId,
        },
        {
          session: dbSession,
        },
      );

      if (!order) {
        throw new Error("Matching order not found");
      }

      const payment = await payments.findOne(
        {
          _id: paymentObjectId,
          orderId: orderObjectId,
          stripeSessionId: session.id,
          transactionId,
          buyerId,
          sellerId,
          listingId: listingObjectId,
        },
        {
          session: dbSession,
        },
      );

      if (!payment) {
        throw new Error("Matching payment not found");
      }

      const expectedAmount = Math.round(
        Number(order.totalAmount ?? order.amount) * 100,
      );

      const paymentAmount = Math.round(Number(payment.amount) * 100);

      if (
        !Number.isSafeInteger(expectedAmount) ||
        expectedAmount <= 0 ||
        session.amount_total !== expectedAmount ||
        paymentAmount !== expectedAmount ||
        session.currency?.toLowerCase() !== "bdt" ||
        payment.currency !== "BDT" ||
        order.currency !== "BDT"
      ) {
        throw new Error("Payment amount or currency mismatch");
      }

      if (order.paymentStatus === "refunded" || payment.status === "refunded") {
        return;
      }

      if (
        order.paymentStatus === "paid" &&
        payment.status === "paid" &&
        payment.stripePaymentIntentId === paymentIntentId
      ) {
        return;
      }

      if (
        order.status !== "pending" ||
        order.paymentStatus !== "unpaid" ||
        payment.status !== "pending"
      ) {
        throw new Error("Order is not eligible for payment confirmation");
      }

      const now = new Date();

      const listingResult = await listings.updateOne(
        {
          _id: listingObjectId,
          checkoutOrderId: orderObjectId,
        },
        {
          $set: {
            status: "sold",
            soldAt: now,
            soldOrderId: orderObjectId,
            updatedAt: now,
          },
          $unset: {
            checkoutOrderId: "",
            checkoutExpiresAt: "",
          },
        },
        {
          session: dbSession,
        },
      );

      if (listingResult.modifiedCount !== 1) {
        throw new Error("Product reservation does not match the order");
      }

      const orderResult = await orders.updateOne(
        {
          _id: orderObjectId,
          stripeSessionId: session.id,
          paymentStatus: "unpaid",
          status: "pending",
        },
        {
          $set: {
            status: "confirmed",
            paymentStatus: "paid",
            paymentMethod: "stripe",
            stripePaymentIntentId: paymentIntentId,
            paidAt: now,
            confirmedAt: now,
            updatedAt: now,
          },
        },
        {
          session: dbSession,
        },
      );

      if (orderResult.modifiedCount !== 1) {
        throw new Error("Unable to confirm order");
      }

      const paymentResult = await payments.updateOne(
        {
          _id: paymentObjectId,
          orderId: orderObjectId,
          stripeSessionId: session.id,
          status: "pending",
        },
        {
          $set: {
            status: "paid",
            stripePaymentIntentId: paymentIntentId,
            paidAt: now,
            updatedAt: now,

            gatewayResponse: {
              sessionId: session.id,
              paymentIntentId,
              paymentStatus: session.payment_status,
              amountTotal: session.amount_total,
              currency: session.currency,
            },
          },
        },
        {
          session: dbSession,
        },
      );

      if (paymentResult.modifiedCount !== 1) {
        throw new Error("Unable to update payment");
      }

      return {
        orderId: String(order._id),
        buyerId: String(order.buyerId),
        sellerId: String(order.sellerId),
        amount: expectedAmount / 100,
      };
    });

    if (receipt) {
      await notifySuccessfulOrder(receipt);
    }
  } finally {
    await dbSession.endSession();
  }
}

async function releaseExpiredCheckout(
  session: Stripe.Checkout.Session,
  expectedOrderId?: string,
): Promise<boolean> {
  if (
    session.status !== "expired" ||
    session.payment_status !== "unpaid" ||
    session.livemode
  ) {
    return false;
  }

  const orderId = session.metadata?.orderId;

  if (
    !orderId ||
    !ObjectId.isValid(orderId) ||
    (expectedOrderId && orderId.toLowerCase() !== expectedOrderId.toLowerCase())
  ) {
    return false;
  }

  const db = getDB();

  const orders = db.collection("orders");
  const payments = db.collection("payments");
  const listings = db.collection("listings");

  const orderObjectId = new ObjectId(orderId);

  const dbSession = db.client.startSession();

  try {
    const receipt = await dbSession.withTransaction(async () => {
      const order = await orders.findOne(
        {
          _id: orderObjectId,
          stripeSessionId: session.id,
        },
        {
          session: dbSession,
        },
      );

      if (!order) {
        return null;
      }

      if (order.status === "cancelled") {
        return {
          orderId: String(order._id),
          buyerId: null,
        };
      }

      if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
        return null;
      }

      const now = new Date();

      const orderResult = await orders.updateOne(
        {
          _id: orderObjectId,
          stripeSessionId: session.id,
          status: "pending",
          paymentStatus: "unpaid",
        },
        {
          $set: {
            status: "cancelled",
            paymentStatus: "failed",
            cancelledAt: now,
            updatedAt: now,
            cancellationReason: "Checkout cancelled or expired",
          },
        },
        {
          session: dbSession,
        },
      );

      if (orderResult.modifiedCount !== 1) {
        throw new Error("Unable to cancel pending order");
      }

      const paymentResult = await payments.updateOne(
        {
          orderId: orderObjectId,
          stripeSessionId: session.id,
          status: "pending",
        },
        {
          $set: {
            status: "failed",
            updatedAt: now,
            failureReason: "Checkout cancelled or expired",
          },
        },
        {
          session: dbSession,
        },
      );

      if (paymentResult.modifiedCount !== 1) {
        throw new Error("Unable to close pending payment");
      }

      await listings.updateOne(
        {
          _id: order.listingId,
          checkoutOrderId: orderObjectId,
        },
        {
          $unset: {
            checkoutOrderId: "",
            checkoutExpiresAt: "",
          },
          $set: {
            updatedAt: now,
          },
        },
        {
          session: dbSession,
        },
      );

      return {
        orderId: String(order._id),
        buyerId: order.buyerId ? String(order.buyerId) : null,
      };
    });

    if (receipt?.buyerId) {
      await notifyOrderStatus({
        orderId: receipt.orderId,
        buyerId: receipt.buyerId,
        status: "cancelled",
        eventId: "checkout-cancelled",
      });
    }

    return Boolean(receipt);
  } finally {
    await dbSession.endSession();
  }
}

export async function stripeWebhookHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const signature = req.headers["stripe-signature"];

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();

  if (!webhookSecret) {
    res.status(500).json({
      success: false,
      message: "Webhook secret is not configured",
    });
    return;
  }

  if (typeof signature !== "string" || !Buffer.isBuffer(req.body)) {
    res.status(400).json({
      success: false,
      message: "Invalid webhook request",
    });
    return;
  }

  let event: Stripe.Event;

  try {
    event = getStripe().webhooks.constructEvent(
      req.body,
      signature,
      webhookSecret,
    );
  } catch {
    res.status(400).json({
      success: false,
      message: "Invalid webhook signature",
    });
    return;
  }

  try {
    if (event.livemode) {
      res.status(400).json({
        success: false,
        message: "Live payments are not enabled",
      });
      return;
    }

    switch (event.type) {
      case "refund.created":
      case "refund.updated":
      case "refund.failed": {
        try {
          const refund = event.data.object;

          await syncStripeRefund(refund.id, event.id);

          res.status(200).json({
            received: true,
            message: "Refund synchronized successfully",
          });

          return;
        } catch (error) {
          console.error("Stripe Refund Webhook Error:", error);

          res.status(500).json({
            received: false,
            message: "Refund synchronization failed",
          });

          return;
        }
      }
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const eventSession = event.data.object as Stripe.Checkout.Session;

        if (!eventSession.metadata?.transactionId?.startsWith("BDW-")) {
          break;
        }

        const session = await getStripe().checkout.sessions.retrieve(
          eventSession.id,
        );

        if (session.payment_status === "paid") {
          await verifySuccessfulPayment(session);
        }

        break;
      }

      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;

        await releaseExpiredCheckout(session);

        break;
      }

      default:
        break;
    }

    res.status(200).json({
      received: true,
    });
  } catch (error) {
    console.error(
      "Stripe Webhook Processing Error:",
      error instanceof Error ? error.message : "Unknown webhook error",
    );

    res.status(500).json({
      success: false,
      message: "Webhook processing failed",
    });
  }
}

router.post("/verify", async (req, res): Promise<void> => {
  try {
    const buyerId = req.user?.id;

    const sessionId = req.body?.sessionId;

    if (!buyerId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    if (
      typeof sessionId !== "string" ||
      !sessionId.startsWith("cs_test_") ||
      sessionId.length > 255
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid checkout session ID",
      });
      return;
    }

    const db = getDB();

    const order = await db.collection("orders").findOne({
      stripeSessionId: sessionId,
      buyerId: {
        $in: referenceIds(buyerId),
      },
    });

    if (!order) {
      res.status(404).json({
        success: false,
        message: "Order not found",
      });
      return;
    }

    if (order.paymentStatus === "refunded") {
      res.status(409).json({
        success: false,
        message: "This payment has been refunded",
      });
      return;
    }

    const session = await getStripe().checkout.sessions.retrieve(sessionId);

    if (session.payment_status !== "paid" || session.status !== "complete") {
      if (session.status === "expired") {
        await releaseExpiredCheckout(session);
      }

      res.status(200).json({
        success: true,
        verified: false,
        status: session.status,
        message: "Payment has not been completed",
      });
      return;
    }

    await verifySuccessfulPayment(session);

    const updatedOrder = await db.collection("orders").findOne({
      _id: order._id,
      buyerId: {
        $in: referenceIds(buyerId),
      },
    });

    if (!updatedOrder || updatedOrder.paymentStatus !== "paid") {
      res.status(409).json({
        success: false,
        message: "Payment confirmation unavailable",
      });
      return;
    }

    const user = await db.collection("users").findOne(
      {
        _id: {
          $in: referenceIds(buyerId),
        },
      } as any,
      {
        projection: {
          role: 1,
        },
      },
    );

    res.status(200).json({
      success: true,
      verified: true,
      message: "Payment verified successfully",

      order: {
        _id: updatedOrder._id.toString(),
        listingTitle: updatedOrder.listingTitle,
        amount: updatedOrder.totalAmount ?? updatedOrder.amount,
        transactionId: updatedOrder.transactionId,
        paymentStatus: updatedOrder.paymentStatus,
        status: updatedOrder.status,
        paymentMethod: updatedOrder.paymentMethod,
        paidAt: updatedOrder.paidAt,
        currency: updatedOrder.currency,
      },

      role: user?.role ?? "user",
    });
  } catch (error) {
    console.error(
      "Payment Verification Error:",
      error instanceof Error ? error.message : "Unknown verification error",
    );

    res.status(500).json({
      success: false,
      message:
        "Unable to verify payment. Please check your order history before paying again.",
    });
  }
});

router.post("/cancel-checkout", async (req, res): Promise<void> => {
  try {
    const buyerId = req.user?.id;

    const orderId = req.body?.orderId;

    if (!buyerId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    if (typeof orderId !== "string" || !ObjectId.isValid(orderId)) {
      res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
      return;
    }

    const order = await getDB()
      .collection("orders")
      .findOne({
        _id: new ObjectId(orderId),
        buyerId: {
          $in: referenceIds(buyerId),
        },
      });

    if (!order || !order.stripeSessionId) {
      res.status(404).json({
        success: false,
        message: "Checkout order not found",
      });
      return;
    }

    if (order.status === "cancelled") {
      res.status(200).json({
        success: true,
        message: "Checkout already cancelled",
        listingId: String(order.listingId),
      });
      return;
    }

    if (order.paymentStatus !== "unpaid" || order.status !== "pending") {
      res.status(409).json({
        success: false,
        message: "This order cannot be cancelled through checkout",
      });
      return;
    }

    const stripe = getStripe();

    let session = await stripe.checkout.sessions.retrieve(
      order.stripeSessionId,
    );

    if (session.status === "open" && session.payment_status === "unpaid") {
      try {
        session = await stripe.checkout.sessions.expire(session.id);
      } catch {
        session = await stripe.checkout.sessions.retrieve(session.id);
      }
    }

    if (session.status === "complete" && session.payment_status === "paid") {
      await verifySuccessfulPayment(session);

      res.status(409).json({
        success: false,
        message:
          "Payment has already been completed. Please check your orders.",
      });
      return;
    }

    if (session.status !== "expired" || session.payment_status !== "unpaid") {
      res.status(409).json({
        success: false,
        message: "Checkout cannot be cancelled while payment is processing.",
      });
      return;
    }

    const cancelled = await releaseExpiredCheckout(session, orderId);

    if (!cancelled) {
      res.status(409).json({
        success: false,
        message:
          "Checkout could not be cancelled. Please check your order status.",
      });

      return;
    }

    res.status(200).json({
      success: true,
      message: "Checkout cancelled successfully",
      listingId: String(order.listingId),
    });
  } catch (error) {
    console.error(
      "Cancel Checkout Error:",
      error instanceof Error ? error.message : "Unknown cancellation error",
    );

    res.status(500).json({
      success: false,
      message: "Unable to cancel checkout",
    });
  }
});

export default router;
