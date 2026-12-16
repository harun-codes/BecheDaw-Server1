
import { Router } from "express";
import { authenticate } from "../middlewares/auth.middleware.js";

import {
  requireAdmin,
  requireBuyer,
  requireApprovedSeller,
  requirePendingSeller
} from "../middlewares/role.middleware.js";

const router = Router();

router.get("/me", authenticate, (req, res) => {
  res.status(200).json({
    success: true,
    user: req.user
  });
});

router.get("/admin", authenticate, requireAdmin, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Admin access granted",
    role: req.user?.role
  });
});

router.get("/buyer", authenticate, requireBuyer, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Buyer access granted",
    role: req.user?.role
  });
});

router.get("/seller", authenticate, requireApprovedSeller, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Approved seller access granted",
    role: req.user?.role
  });
});

router.get("/seller/pending", authenticate, requirePendingSeller, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Pending seller access granted",
    role: req.user?.role,
    sellerStatus: req.user?.sellerStatus
  });
});

export default router;
