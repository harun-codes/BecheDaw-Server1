
import type { RequestHandler } from "express";
import type { AppRole } from "../types/auth.js";

export const requireRole = (...roles: AppRole[]): RequestHandler => {
  return (req, res, next) => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required"
      });
      return;
    }

    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        message: "You do not have permission to access this resource"
      });
      return;
    }

    next();
  };
};

export const requireAdmin = requireRole("admin");

export const requireBuyer = requireRole("user");

export const requireApprovedSeller: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({
      success: false,
      message: "Authentication required"
    });
    return;
  }

  if (
    req.user.role !== "seller" ||
    req.user.sellerStatus !== "approved"
  ) {
    res.status(403).json({
      success: false,
      message: "Approved seller access is required"
    });
    return;
  }

  next();
};

export const requirePendingSeller: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({
      success: false,
      message: "Authentication required"
    });
    return;
  }

  if (
    req.user.role !== "seller" ||
    req.user.sellerStatus !== "pending"
  ) {
    res.status(403).json({
      success: false,
      message: "Pending seller access is restricted"
    });
    return;
  }

  next();
};
