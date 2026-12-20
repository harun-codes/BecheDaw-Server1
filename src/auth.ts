import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { getDB, getMongoClient } from "./config/db.js";

export const createAuth = () => {
  const baseURL = process.env.BETTER_AUTH_URL
    ?.trim()
    .replace(/\/+$/, "");

  const secret = process.env.BETTER_AUTH_SECRET;

  const clientURL = process.env.CLIENT_URL
    ?.trim()
    .replace(/\/+$/, "");

  const isProduction = process.env.NODE_ENV === "production";

  if (!baseURL || !secret || !clientURL) {
    throw new Error("BetterAuth environment variables are missing");
  }

  if (
    isProduction &&
    (
      !baseURL.startsWith("https://") ||
      !clientURL.startsWith("https://")
    )
  ) {
    throw new Error("Production URLs must use HTTPS");
  }

  return betterAuth({
    database: mongodbAdapter(getDB(), {
      client: getMongoClient()
    }),

    baseURL,

    secret,

    trustedOrigins: [clientURL],

    advanced: {
      useSecureCookies: isProduction,

      defaultCookieAttributes: {
        httpOnly: true,
        secure: isProduction,
        sameSite: "lax",
        path: "/"
      }
    },

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      maxPasswordLength: 128
    },

    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,

      cookieCache: {
        enabled: false
      }
    },

    user: {
      modelName: "users",

      fields: {
        image: "profileImage"
      },

      additionalFields: {
        registrationType: {
          type: "string",
          required: false,
          defaultValue: "buy",
          input: true,
          returned: false
        },

        role: {
          type: "string",
          required: false,
          defaultValue: "user",
          input: false
        },

        sellerStatus: {
          type: "string",
          required: false,
          defaultValue: "none",
          input: false
        },

        phone: {
          type: "string",
          required: false
        },

        address: {
          type: "string",
          required: false
        },

        businessName: {
          type: "string",
          required: false,
          input: false
        },

        businessDescription: {
          type: "string",
          required: false,
          input: false
        },

        isBanned: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false
        }
      }
    },

    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const {
              registrationType,
              ...userData
            } = user as typeof user & {
              registrationType?: string;
            };

            const role =
              registrationType === "sell"
                ? "seller"
                : "user";

            return {
              data: {
                ...userData,
                role,
                sellerStatus:
                  role === "seller" ? "pending" : "none",
                isBanned: false
              }
            };
          }
        }
      }
    },

    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") {
          return;
        }

        const password = ctx.body?.password;

        const registrationType =
          ctx.body?.registrationType;

        if (
          typeof password !== "string" ||
          password.length < 6 ||
          !/[A-Z]/.test(password) ||
          !/[a-z]/.test(password)
        ) {
          throw new APIError("BAD_REQUEST", {
            message:
              "Password must contain at least 6 characters, one uppercase and one lowercase letter"
          });
        }

        if (
          registrationType !== "buy" &&
          registrationType !== "sell"
        ) {
          throw new APIError("BAD_REQUEST", {
            message: "Please select Buy or Sell"
          });
        }
      })
    },

    plugins: [
      jwt({
        jwt: {
          issuer: baseURL,
          audience: baseURL,
          expirationTime: "15m",

          definePayload: ({ user }) => ({
            id: user.id,
            email: user.email
          })
        }
      })
    ]
  });
};