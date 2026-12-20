import { createHash } from "node:crypto";
import { getDB } from "../config/db.js";

export type NotificationType =
  | "listing-approved"
  | "listing-rejected"
  | "seller-approved"
  | "seller-rejected"
  | "new-order"
  | "payment-success"
  | "order-status";

type NotificationDocument = {
  _id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  read: boolean;
  createdAt: Date;
  readAt: Date | null;
};

type CreateNotificationInput = {
  userId: string;
  type: NotificationType;
  eventId: string;
  title: string;
  message: string;
};

const notifications = () =>
  getDB().collection<NotificationDocument>(
    "notifications"
  );

export async function initializeNotifications() {
  await notifications().createIndex({
    userId: 1,
    createdAt: -1
  });

  await notifications().createIndex({
    userId: 1,
    read: 1
  });
}

export async function createNotification(
  input: CreateNotificationInput
) {
  const userId = input.userId.trim();
  const eventId = input.eventId.trim();

  if (
    !userId ||
    !eventId ||
    !input.title.trim() ||
    !input.message.trim()
  ) {
    throw new Error("Invalid notification data");
  }

  const id = createHash("sha256")
    .update(
      JSON.stringify([
        userId,
        input.type,
        eventId
      ])
    )
    .digest("hex");

  const notification: NotificationDocument = {
    _id: id,
    userId,
    type: input.type,
    title: input.title.trim().slice(0, 150),
    message: input.message.trim().slice(0, 500),
    read: false,
    createdAt: new Date(),
    readAt: null
  };

  try {
    await notifications().updateOne(
      { _id: id },
      {
        $setOnInsert: notification
      },
      {
        upsert: true
      }
    );
  } catch (error) {
    if (
      !error ||
      typeof error !== "object" ||
      !("code" in error) ||
      error.code !== 11000
    ) {
      throw error;
    }
  }

  return id;
}

export async function notifySafely(
  input: CreateNotificationInput
) {
  try {
    await createNotification(input);
  } catch (error) {
    console.error(
      "Notification creation failed:",
      error instanceof Error
        ? error.name
        : "Unknown error"
    );
  }
}

export async function getUserNotifications(
  userId: string
) {
  const [items, unreadCount] = await Promise.all([
    notifications()
      .find({ userId })
      .sort({
        createdAt: -1,
        _id: -1
      })
      .limit(30)
      .toArray(),

    notifications().countDocuments({
      userId,
      read: false
    })
  ]);

  return {
    items: items.map((item) => ({
      _id: item._id,
      type: item.type,
      title: item.title,
      message: item.message,
      read: item.read,
      createdAt: item.createdAt,
      readAt: item.readAt
    })),
    unreadCount
  };
}

export async function markNotificationAsRead(
  id: string,
  userId: string
) {
  if (!/^[a-f0-9]{64}$/i.test(id)) {
    return false;
  }

  const result = await notifications().updateOne(
    {
      _id: id,
      userId,
      read: false
    },
    {
      $set: {
        read: true,
        readAt: new Date()
      }
    }
  );

  if (result.matchedCount > 0) {
    return true;
  }

  const existing = await notifications().findOne(
    {
      _id: id,
      userId
    },
    {
      projection: {
        _id: 1
      }
    }
  );

  return Boolean(existing);
}

export async function markAllNotificationsAsRead(
  userId: string
) {
  const result = await notifications().updateMany(
    {
      userId,
      read: false
    },
    {
      $set: {
        read: true,
        readAt: new Date()
      }
    }
  );

  return result.modifiedCount;
}