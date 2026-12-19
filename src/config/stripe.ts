import Stripe from "stripe";

let stripeClient: Stripe | null = null;

export const getStripe = (): Stripe => {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();

  if (!secretKey) {
    throw new Error("STRIPE_SECRET_KEY is missing");
  }

  if (!secretKey.startsWith("sk_test_")) {
    throw new Error(
      "This integration currently accepts Stripe test keys only"
    );
  }

  if (!stripeClient) {
    stripeClient = new Stripe(secretKey, {
      maxNetworkRetries: 2
    });
  }

  return stripeClient;
};

export const getClientUrl = (): string => {
  const clientUrl =
    process.env.CLIENT_URL?.trim() ||
    "http://localhost:3000";

  const url = new URL(clientUrl);

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Invalid CLIENT_URL");
  }

  return url.origin;
};