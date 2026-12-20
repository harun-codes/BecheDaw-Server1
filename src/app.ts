import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import type { createAuth } from "./auth.js";

import protectedRoutes from "./routes/protected.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import adminListingsRoutes from "./routes/admin-listings.routes.js";
import listingsRoutes from "./routes/listings.routes.js";

import sellerApplicationRoutes, {
  adminSellerApplicationRouter
} from "./routes/seller-applications.routes.js";

import adminDashboardRoutes from "./routes/admin-dashboard.routes.js";
import adminUsersRouter from "./routes/admin-users.routes.js";
import adminCategoriesRouter from "./routes/admin-categories.routes.js";
import categoriesRoutes from "./routes/categories.routes.js";
import adminOrdersRoutes from "./routes/admin-orders.routes.js";
import ordersRoutes from "./routes/orders.routes.js";
import adminTransactionsRoutes from "./routes/admin-transactions.routes.js";
import adminReviewsRoutes from "./routes/admin-reviews.routes.js";
import adminProfileRoutes from "./routes/admin-profile.routes.js";

import buyerDashboardRoutes from "./routes/buyer-dashboard.routes.js";
import buyerActivityRoutes from "./routes/buyer-activity.routes.js";

import sellerWorkspaceRoutes from "./routes/seller-workspace.routes.js";

import checkoutRoutes from "./routes/checkout.routes.js";
import paymentRoutes from "./routes/payment.routes.js";

import stripeVerificationRoutes, {
  stripeWebhookHandler
} from "./routes/stripe-verification.routes.js";

import paymentHistoryRoutes from "./routes/payment-history.routes.js";
import stripeRefundRoutes from "./routes/stripe-refund.routes.js";

import aiAssistantRoutes from "./routes/ai-assistant.routes.js";
import notificationRoutes from "./routes/notification.routes.js";

type Auth = ReturnType<typeof createAuth>;

export const createApp = (auth: Auth) => {
  const app = express();

  app.use(
    cors({
      origin: process.env.CLIENT_URL ?? "http://localhost:3000",
      credentials: true,
      methods: [
        "GET",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
        "OPTIONS"
      ],
      allowedHeaders: [
        "Content-Type",
        "Authorization"
      ]
    })
  );

  app.all("/api/auth/*splat", toNodeHandler(auth));

  app.post(
    "/api/payments/webhook",
    express.raw({
      type: "application/json"
    }),
    stripeWebhookHandler
  );

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.get("/api/health", (_req, res) => {
    res.status(200).json({
      success: true,
      message: "Bechedaw API is running"
    });
  });

  app.use("/api/protected", protectedRoutes);

  app.use("/api/listings", listingsRoutes);

  app.use("/api/categories", categoriesRoutes);

  app.use(
    "/api/seller-applications",
    sellerApplicationRoutes
  );

  app.use(
    "/api/admin/seller-applications",
    adminSellerApplicationRouter
  );

  app.use("/api/admin/users", adminUsersRouter);

  app.use("/api/admin/sellers", adminRoutes);

  app.use(
    "/api/admin/listings",
    adminListingsRoutes
  );

  app.use(
    "/api/admin/dashboard",
    adminDashboardRoutes
  );

  app.use(
    "/api/admin/categories",
    adminCategoriesRouter
  );

  app.use("/api/admin/orders", adminOrdersRoutes);

  app.use("/api/orders", ordersRoutes);

  app.use("/api/checkout", checkoutRoutes);

  app.use("/api/payments", paymentRoutes);

  app.use(
    "/api/payments",
    stripeVerificationRoutes
  );

  app.use(
    "/api/payment-history",
    paymentHistoryRoutes
  );

  app.use(
    "/api/admin/transactions",
    adminTransactionsRoutes
  );

  app.use(
    "/api/admin/transactions",
    stripeRefundRoutes
  );

  app.use("/api/admin/reviews", adminReviewsRoutes);

  app.use("/api/admin/profile", adminProfileRoutes);

  app.use(
    "/api/buyer/dashboard",
    buyerDashboardRoutes
  );

  app.use("/api/buyer", buyerActivityRoutes);

  app.use("/api/seller", sellerWorkspaceRoutes);

  app.use("/api/ai-assistant", aiAssistantRoutes);

  app.use("/api/notifications", notificationRoutes);

  return app;
};