import { Router } from "express";
import { authenticate } from "../middlewares/auth.middleware.js";

import {
  getUserNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead
} from "../services/notification.service.js";

const router = Router();

router.use(authenticate);

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

router.get("/", async (req, res): Promise<void> => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({
        success: false,
        message: "Authentication required."
      });

      return;
    }

    const data = await getUserNotifications(userId);

    res.status(200).json({
      success: true,
      data
    });
  } catch (error) {
    console.error("Get notifications error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to retrieve notifications."
    });
  }
});

router.patch(
  "/read-all",
  async (req, res): Promise<void> => {
    try {
      const userId = req.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required."
        });

        return;
      }

      const modifiedCount =
        await markAllNotificationsAsRead(userId);

      res.status(200).json({
        success: true,
        message: "All notifications marked as read.",
        data: {
          modifiedCount
        }
      });
    } catch (error) {
      console.error(
        "Read all notifications error:",
        error
      );

      res.status(500).json({
        success: false,
        message: "Unable to update notifications."
      });
    }
  }
);

router.patch(
  "/:id/read",
  async (req, res): Promise<void> => {
    try {
      const userId = req.user?.id;

      if (!userId) {
        res.status(401).json({
          success: false,
          message: "Authentication required."
        });

        return;
      }

      const id = req.params.id;

      if (
        typeof id !== "string" ||
        !/^[a-f0-9]{64}$/i.test(id)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid notification ID."
        });

        return;
      }

      const updated = await markNotificationAsRead(
        id,
        userId
      );

      if (!updated) {
        res.status(404).json({
          success: false,
          message: "Notification not found."
        });

        return;
      }

      res.status(200).json({
        success: true,
        message: "Notification marked as read."
      });
    } catch (error) {
      console.error(
        "Read notification error:",
        error
      );

      res.status(500).json({
        success: false,
        message: "Unable to update notification."
      });
    }
  }
);

export default router;