import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { getStripe } from "../config/stripe.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/role.middleware.js";

const router = Router();

router.use(authenticate, requireAdmin);

router.post(
  "/:id/process-refund",
  async (req, res): Promise<void> => {
    try {
      const { id } = req.params;
      const adminId = req.user?.id;

      if (!adminId) {
        res.status(401).json({
          success: false,
          message: "Authentication required"
        });
        return;
      }

      if (typeof id !== "string" || !ObjectId.isValid(id)) {
        res.status(400).json({
          success: false,
          message: "Invalid payment ID"
        });
        return;
      }

      if (!process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) {
        res.status(403).json({
          success: false,
          message: "Refund processing is restricted to test mode"
        });
        return;
      }

      const db = getDB();
      const stripe = getStripe();

      const payments = db.collection("payments");
      const orders = db.collection("orders");

      const paymentId = new ObjectId(id);

      const payment = await payments.findOne({
        _id: paymentId
      });

      if (!payment) {
        res.status(404).json({
          success: false,
          message: "Payment not found"
        });
        return;
      }

      if (payment.status === "refunded") {
        res.status(200).json({
          success: true,
          message: "Payment has already been refunded",
          refundStatus: "succeeded"
        });
        return;
      }

      if (payment.status !== "paid") {
        res.status(409).json({
          success: false,
          message: "Only paid transactions can be refunded"
        });
        return;
      }

      const orderReference = String(payment.orderId ?? "");

      if (!ObjectId.isValid(orderReference)) {
        res.status(400).json({
          success: false,
          message: "Invalid associated order"
        });
        return;
      }

      const orderId = new ObjectId(orderReference);

      const order = await orders.findOne({
        _id: orderId
      });

      if (!order) {
        res.status(404).json({
          success: false,
          message: "Associated order not found"
        });
        return;
      }

      if (order.refundStatus !== "approved") {
        res.status(409).json({
          success: false,
          message: "Approve the refund request first"
        });
        return;
      }

      if (
        order.paymentStatus !== "paid" ||
        !order.buyerId ||
        !order.sellerId ||
        !order.listingId ||
        String(order.buyerId) !== String(payment.buyerId) ||
        String(order.sellerId) !== String(payment.sellerId) ||
        String(order.listingId) !== String(payment.listingId) ||
        (order.paymentId &&
          String(order.paymentId) !== id)
      ) {
        res.status(409).json({
          success: false,
          message: "Order and payment information do not match"
        });
        return;
      }

      const sessionId =
        payment.stripeSessionId ??
        payment.stripeCheckoutSessionId ??
        payment.checkoutSessionId ??
        order.stripeSessionId ??
        order.stripeCheckoutSessionId;

      let paymentIntentId =
        payment.stripePaymentIntentId ??
        payment.paymentIntentId ??
        order.stripePaymentIntentId;

      if (
        typeof sessionId === "string" &&
        sessionId.startsWith("cs_test_")
      ) {
        const checkoutSession =
          await stripe.checkout.sessions.retrieve(sessionId);

        const sessionIntent =
          typeof checkoutSession.payment_intent === "string"
            ? checkoutSession.payment_intent
            : checkoutSession.payment_intent?.id;

        if (
          checkoutSession.livemode ||
          checkoutSession.payment_status !== "paid" ||
          checkoutSession.metadata?.orderId !== orderReference ||
          checkoutSession.metadata?.paymentId !== id ||
          !sessionIntent ||
          (paymentIntentId && paymentIntentId !== sessionIntent)
        ) {
          res.status(409).json({
            success: false,
            message: "Stripe checkout verification failed"
          });
          return;
        }

        paymentIntentId = sessionIntent;
      } else {
        res.status(409).json({
          success: false,
          message: "Verified Stripe Checkout session ID is required"
        });
        return;
      }

      if (
        typeof paymentIntentId !== "string" ||
        !paymentIntentId.startsWith("pi_")
      ) {
        res.status(409).json({
          success: false,
          message: "Stripe PaymentIntent ID not found"
        });
        return;
      }

      const intent =
        await stripe.paymentIntents.retrieve(paymentIntentId);

      const amount = Number(payment.amount);
      const expectedAmount = Math.round(amount * 100);

      const currency = String(
        payment.currency ?? "BDT"
      ).toLowerCase();

      if (
        intent.livemode ||
        intent.status !== "succeeded" ||
        currency !== "bdt" ||
        intent.currency !== currency ||
        !Number.isSafeInteger(expectedAmount) ||
        expectedAmount <= 0 ||
        intent.amount_received !== expectedAmount
      ) {
        res.status(409).json({
          success: false,
          message: "Stripe payment amount or currency mismatch"
        });
        return;
      }

      const reservation = await orders.updateOne(
        {
          _id: orderId,
          paymentStatus: "paid",
          refundStatus: "approved",
          $or: [
            { refundPaymentId: { $exists: false } },
            { refundPaymentId: id }
          ]
        },
        {
          $set: {
            refundPaymentId: id,
            refundProcessingAt: new Date(),
            updatedAt: new Date()
          }
        }
      );

      if (reservation.matchedCount !== 1) {
        res.status(409).json({
          success: false,
          message: "Refund eligibility has changed"
        });
        return;
      }

      const refund = payment.stripeRefundId
        ? await stripe.refunds.retrieve(
            String(payment.stripeRefundId)
          )
        : await stripe.refunds.create(
            {
              payment_intent: paymentIntentId,
              amount: expectedAmount,
              reason: "requested_by_customer",
              metadata: {
                orderId: orderReference,
                paymentId: id
              }
            },
            {
              idempotencyKey: `bechedaw-full-refund-${id}`
            }
          );

      const refundIntent =
        typeof refund.payment_intent === "string"
          ? refund.payment_intent
          : refund.payment_intent?.id;

      if (
        refundIntent !== paymentIntentId ||
        refund.amount !== expectedAmount ||
        refund.currency !== currency ||
        refund.metadata?.paymentId !== id ||
        refund.metadata?.orderId !== orderReference
      ) {
        res.status(409).json({
          success: false,
          message: "Refund verification failed"
        });
        return;
      }

      const now = new Date();

      const refundFields = {
        stripeRefundId: refund.id,
        stripeRefundStatus: refund.status,
        refundProcessedBy: adminId,
        updatedAt: now
      };

      const session = db.client.startSession();

      try {
        await session.withTransaction(async () => {
          const paymentResult = await payments.updateOne(
            {
              _id: paymentId,
              status: "paid"
            },
            {
              $set: {
                ...refundFields,
                ...(refund.status === "succeeded"
                  ? {
                      status: "refunded",
                      refundedAt: now
                    }
                  : {})
              }
            },
            { session }
          );

          const orderResult = await orders.updateOne(
            {
              _id: orderId,
              refundPaymentId: id,
              refundStatus: "approved",
              paymentStatus: "paid"
            },
            {
              $set: {
                ...refundFields,
                ...(refund.status === "succeeded"
                  ? {
                      status: "refunded",
                      paymentStatus: "refunded",
                      refundStatus: "completed",
                      refundedAt: now
                    }
                  : {})
              }
            },
            { session }
          );

          if (
            paymentResult.matchedCount !== 1 ||
            orderResult.matchedCount !== 1
          ) {
            throw new Error(
              "Refund database synchronization conflict"
            );
          }
        });
      } finally {
        await session.endSession();
      }

      if (
        refund.status === "failed" ||
        refund.status === "canceled"
      ) {
        res.status(409).json({
          success: false,
          message: "Stripe refund requires manual review",
          refundStatus: refund.status
        });
        return;
      }

      res.status(
        refund.status === "succeeded" ? 200 : 202
      ).json({
        success: true,
        message:
          refund.status === "succeeded"
            ? "Refund completed successfully"
            : "Refund submitted. Check its status again shortly.",
        refundId: refund.id,
        refundStatus: refund.status,
        amount
      });
    } catch (error) {
      console.error("Stripe Refund Error:", error);

      res.status(500).json({
        success: false,
        message:
          "Unable to confirm refund. Check Stripe before retrying."
      });
    }
  }
);

export default router;