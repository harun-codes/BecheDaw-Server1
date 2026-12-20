import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { getStripe } from "../config/stripe.js";

import {
  notifyRefundSuccess
} from "./notification-events.service.js";

export async function syncStripeRefund(
  refundId: string,
  eventId: string
): Promise<void> {
  const stripe = getStripe();
  const db = getDB();

  const payments = db.collection("payments");
  const orders = db.collection("orders");

  const events = db.collection<{
    _id: string;
    refundId: string;
    processedAt: Date;
  }>("stripe_refund_events");

  const existingEvent = await events.findOne({
    _id: eventId
  });

  if (existingEvent) {
    return;
  }

  if (
    !process.env.STRIPE_SECRET_KEY?.startsWith(
      "sk_test_"
    )
  ) {
    throw new Error("Stripe test mode required");
  }

  const refund = await stripe.refunds.retrieve(
    refundId
  );

  const paymentReference =
    refund.metadata?.paymentId;

  const orderReference =
    refund.metadata?.orderId;

  if (
    !paymentReference ||
    !orderReference ||
    !ObjectId.isValid(paymentReference) ||
    !ObjectId.isValid(orderReference)
  ) {
    return;
  }

  const paymentId = new ObjectId(paymentReference);

  const orderId = new ObjectId(orderReference);

  const [payment, order] = await Promise.all([
    payments.findOne({
      _id: paymentId
    }),

    orders.findOne({
      _id: orderId
    })
  ]);

  if (!payment || !order) {
    throw new Error(
      "Associated payment or order not found"
    );
  }

  if (
    String(payment.orderId) !== orderReference ||
    !payment.buyerId ||
    !payment.sellerId ||
    !payment.listingId ||
    String(payment.buyerId) !==
      String(order.buyerId) ||
    String(payment.sellerId) !==
      String(order.sellerId) ||
    String(payment.listingId) !==
      String(order.listingId) ||
    order.refundPaymentId !== paymentReference
  ) {
    throw new Error("Refund ownership mismatch");
  }

  if (
    payment.stripeRefundId &&
    payment.stripeRefundId !== refund.id
  ) {
    throw new Error("Refund ID mismatch");
  }

  const sessionId =
    payment.stripeSessionId ??
    payment.stripeCheckoutSessionId ??
    payment.checkoutSessionId ??
    order.stripeSessionId ??
    order.stripeCheckoutSessionId;

  if (
    typeof sessionId !== "string" ||
    !sessionId.startsWith("cs_test_")
  ) {
    throw new Error(
      "Stripe checkout session unavailable"
    );
  }

  const checkoutSession =
    await stripe.checkout.sessions.retrieve(
      sessionId
    );

  const checkoutIntent =
    typeof checkoutSession.payment_intent === "string"
      ? checkoutSession.payment_intent
      : checkoutSession.payment_intent?.id;

  const refundIntent =
    typeof refund.payment_intent === "string"
      ? refund.payment_intent
      : refund.payment_intent?.id;

  const amount = Math.round(
    Number(payment.amount) * 100
  );

  if (
    checkoutSession.livemode ||
    checkoutSession.metadata?.paymentId !==
      paymentReference ||
    checkoutSession.metadata?.orderId !==
      orderReference ||
    !checkoutIntent ||
    checkoutIntent !== refundIntent ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    refund.amount !== amount ||
    refund.currency !== "bdt" ||
    String(
      payment.currency ?? "BDT"
    ).toLowerCase() !== "bdt"
  ) {
    throw new Error(
      "Stripe refund verification failed"
    );
  }

  const session = db.client.startSession();

  try {
    const receipt = await session.withTransaction(
      async () => {
        const processed = await events.findOne(
          {
            _id: eventId
          },
          { session }
        );

        if (processed) {
          return;
        }

        const currentPayment =
          await payments.findOne(
            {
              _id: paymentId
            },
            { session }
          );

        const currentOrder = await orders.findOne(
          {
            _id: orderId
          },
          { session }
        );

        if (!currentPayment || !currentOrder) {
          throw new Error(
            "Refund records unavailable"
          );
        }

        if (
          currentOrder.refundPaymentId !==
            paymentReference ||
          (
            currentPayment.stripeRefundId &&
            currentPayment.stripeRefundId !==
              refund.id
          ) ||
          String(currentPayment.buyerId) !==
            String(currentOrder.buyerId) ||
          String(currentOrder.buyerId) !==
            String(order.buyerId)
        ) {
          throw new Error(
            "Refund association changed"
          );
        }

        const now = new Date();

        const commonFields = {
          stripeRefundId: refund.id,
          stripeRefundStatus: refund.status,
          refundSyncedAt: now,
          updatedAt: now
        };

        if (refund.status === "succeeded") {
          if (
            !["paid", "refunded"].includes(
              currentPayment.status
            ) ||
            !["approved", "completed"].includes(
              currentOrder.refundStatus
            )
          ) {
            throw new Error("Invalid refund state");
          }

          await payments.updateOne(
            {
              _id: paymentId
            },
            {
              $set: {
                ...commonFields,
                status: "refunded",
                refundedAt:
                  currentPayment.refundedAt ?? now,
                refundRequiresReview: false,
                refundFailureReason: null
              }
            },
            { session }
          );

          await orders.updateOne(
            {
              _id: orderId
            },
            {
              $set: {
                ...commonFields,
                status: "refunded",
                paymentStatus: "refunded",
                refundStatus: "completed",
                refundedAt:
                  currentOrder.refundedAt ?? now,
                refundRequiresReview: false,
                refundFailureReason: null
              }
            },
            { session }
          );
        } else if (
          refund.status === "failed" ||
          refund.status === "canceled"
        ) {
          const failureFields = {
            ...commonFields,
            refundRequiresReview: true,
            refundFailureReason:
              refund.failure_reason ??
              "Refund unsuccessful",
            refundFailedAt: now
          };

          await payments.updateOne(
            {
              _id: paymentId
            },
            {
              $set: failureFields
            },
            { session }
          );

          await orders.updateOne(
            {
              _id: orderId
            },
            {
              $set: failureFields
            },
            { session }
          );
        } else if (
          currentPayment.status !== "refunded" &&
          !currentPayment.refundRequiresReview
        ) {
          await payments.updateOne(
            {
              _id: paymentId
            },
            {
              $set: commonFields
            },
            { session }
          );

          await orders.updateOne(
            {
              _id: orderId
            },
            {
              $set: commonFields
            },
            { session }
          );
        }

        await events.insertOne(
          {
            _id: eventId,
            refundId: refund.id,
            processedAt: now
          },
          { session }
        );

        if (refund.status === "succeeded") {
          return {
            orderId: String(currentOrder._id),
            buyerId: String(currentOrder.buyerId),
            refundId: refund.id,
            amount: refund.amount / 100
          };
        }

        return;
      }
    );

    if (receipt) {
      await notifyRefundSuccess(receipt);
    }
  } finally {
    await session.endSession();
  }
}