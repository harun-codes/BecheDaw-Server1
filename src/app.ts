
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import type { createAuth } from "./auth.js";
import protectedRoutes from "./routes/protected.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import sellerApplicationRoutes, {
  adminSellerApplicationRouter
} from "./routes/seller-applications.routes.js";

type Auth = ReturnType<typeof createAuth>;

export const createApp = (auth: Auth) => {
  const app = express();

  app.use(
    cors({
      origin: process.env.CLIENT_URL ?? "http://localhost:3000",
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"]
    })
  );

  app.all("/api/auth/*splat", toNodeHandler(auth));

  app.use("/api/seller-applications", sellerApplicationRoutes);

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.get("/api/health", (_req, res) => {
    res.status(200).json({
      success: true,
      message: "Bechedaw API is running"
    });
  });

  app.use("/api/protected", protectedRoutes);

  app.use(
    "/api/admin/seller-applications",
    adminSellerApplicationRouter
  );

  app.use("/api/admin/sellers", adminRoutes);

  return app;
};
