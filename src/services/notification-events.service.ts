import { notifySafely } from "./notification.service.js";

type ListingDecision = {
  sellerId: string;
  listingId: string;
  title: string;
  status: "approved" | "rejected";
  reason?: string;
  decisionId: string;
};

type SellerDecision = {
  userId: string;
  applicationId: string;
  status: "approved" | "rejected";
  reason?: string;
};

type OrderNotification = {
  orderId: string;
  sellerId: string;
  buyerId: string;
  listingTitle?: string;
  amount: number;
};

type OrderStatusNotification = {
  orderId: string;
  buyerId: string;
  status: string;
  eventId: string;
};

type RefundDecision = {
  orderId: string;
  buyerId: string;
  status: "approved" | "rejected";
  decisionId: string;
};

type RefundSuccess = {
  orderId: string;
  buyerId: string;
  refundId: string;
  amount: number;
};

function formatAmount(amount: number) {
  return `৳${amount.toLocaleString("en-BD", {
    maximumFractionDigits: 2
  })}`;
}

function formatOrderId(orderId: string) {
  return `#${orderId.slice(-8).toUpperCase()}`;
}

export async function notifyListingDecision(
  input: ListingDecision
) {
  const approved = input.status === "approved";

  const reason = input.reason?.trim();

  await notifySafely({
    userId: input.sellerId,
    type: approved
      ? "listing-approved"
      : "listing-rejected",
    eventId: `${input.listingId}:${input.decisionId}`,
    title: approved
      ? "Listing approved"
      : "Listing rejected",
    message: approved
      ? `Your listing "${input.title}" has been approved and is ready for buyers.`
      : `Your listing "${input.title}" was rejected.${
          reason ? ` Reason: ${reason}` : ""
        }`
  });
}

export async function notifySellerDecision(
  input: SellerDecision
) {
  const approved = input.status === "approved";

  const reason = input.reason?.trim();

  await notifySafely({
    userId: input.userId,
    type: approved
      ? "seller-approved"
      : "seller-rejected",
    eventId: input.applicationId,
    title: approved
      ? "Seller application approved"
      : "Seller application rejected",
    message: approved
      ? "Congratulations! Your seller application has been approved. You can now create listings from your Seller Dashboard."
      : `Your seller application was rejected.${
          reason ? ` Reason: ${reason}` : ""
        }`
  });
}

export async function notifySuccessfulOrder(
  input: OrderNotification
) {
  const amount = formatAmount(input.amount);

  const orderNumber = formatOrderId(input.orderId);

  const product = input.listingTitle?.trim();

  await Promise.all([
    notifySafely({
      userId: input.sellerId,
      type: "new-order",
      eventId: input.orderId,
      title: "New order received",
      message: product
        ? `You received a new order for "${product}". Check your Sales dashboard for details.`
        : `You received a new order ${orderNumber}. Check your Sales dashboard for details.`
    }),

    notifySafely({
      userId: input.buyerId,
      type: "payment-success",
      eventId: input.orderId,
      title: "Payment successful",
      message: `Your payment of ${amount} for order ${orderNumber} has been verified successfully.`
    })
  ]);
}

export async function notifyOrderStatus(
  input: OrderStatusNotification
) {
  const statusLabels: Record<string, string> = {
    pending: "Pending",
    confirmed: "Confirmed",
    processing: "Processing",
    shipped: "Shipped",
    delivered: "Delivered",
    cancelled: "Cancelled",
    canceled: "Cancelled",
    refunded: "Refunded"
  };

  if (
    !Object.prototype.hasOwnProperty.call(
      statusLabels,
      input.status
    )
  ) {
    return;
  }

  const status = statusLabels[input.status];

  await notifySafely({
    userId: input.buyerId,
    type: "order-status",
    eventId: `${input.orderId}:${input.eventId}`,
    title: "Order status updated",
    message: `Your order ${formatOrderId(input.orderId)} is now ${status}.`
  });
}

export async function notifyRefundDecision(
  input: RefundDecision
) {
  const approved = input.status === "approved";

  const orderNumber = formatOrderId(input.orderId);

  await notifySafely({
    userId: input.buyerId,
    type: "order-status",
    eventId: `refund-review:${input.orderId}:${input.decisionId}`,
    title: approved
      ? "Refund request approved"
      : "Refund request rejected",
    message: approved
      ? `Your refund request for order ${orderNumber} has been approved. You will receive another update when the refund is completed.`
      : `Your refund request for order ${orderNumber} has been rejected. Check your order details for more information.`
  });
}

export async function notifyRefundSuccess(
  input: RefundSuccess
) {
  const orderNumber = formatOrderId(input.orderId);

  const amount = formatAmount(input.amount);

  await notifySafely({
    userId: input.buyerId,
    type: "order-status",
    eventId: `refund-success:${input.refundId}`,
    title: "Refund successful",
    message: `Your refund of ${amount} for order ${orderNumber} has been processed successfully.`
  });
}