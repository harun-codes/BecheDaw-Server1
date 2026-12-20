import "dotenv/config";

import { connectDB } from "./config/db.js";
import { createAuth } from "./auth.js";
import { createApp } from "./app.js";

import {
  ensureSellerApplicationIndexes
} from "./routes/seller-applications.routes.js";

import {
  initializeNotifications
} from "./services/notification.service.js";

const startServer = async () => {
  try {
    await connectDB();

    await ensureSellerApplicationIndexes();

    console.log(
      "Seller application indexes initialized"
    );

    await initializeNotifications();

    console.log(
      "Notification indexes initialized"
    );

    const auth = createAuth();

    const app = createApp(auth);

    const port = Number(process.env.PORT ?? 5000);

    app.listen(port, () => {
      console.log(
        `Bechedaw API is running on port ${port}`
      );
    });
  } catch (error) {
    console.error(
      "Failed to start Bechedaw server:",
      error
    );

    process.exit(1);
  }
};

void startServer();