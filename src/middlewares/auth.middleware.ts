
import type { RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { getDB } from "../config/db.js";
import type { AppRole } from "../types/auth.js";

let remoteJWKS: ReturnType<typeof createRemoteJWKSet> | null = null;

const getJWKS = () => {
  const baseURL = process.env.BETTER_AUTH_URL;

  if (!baseURL) {
    throw new Error("BETTER_AUTH_URL is missing");
  }

  if (!remoteJWKS) {
    remoteJWKS = createRemoteJWKSet(
      new URL("/api/auth/jwks", baseURL)
    );
  }

  return remoteJWKS;
};

export const authenticate: RequestHandler = async (req, res, next): Promise<void> => {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({
      success: false,
      message: "Authentication token is required"
    });
    return;
  }

  const token = authorization.slice(7).trim();

  if (!token) {
    res.status(401).json({
      success: false,
      message: "Invalid authentication token"
    });
    return;
  }

  const baseURL = process.env.BETTER_AUTH_URL;

  if (!baseURL) {
    res.status(500).json({
      success: false,
      message: "Authentication configuration error"
    });
    return;
  }

  let payload;

  try {
    const verified = await jwtVerify(token, getJWKS(), {
      issuer: baseURL,
      audience: baseURL
    });

    payload = verified.payload;
 
  } catch (error) {
    console.error("JWT Verification Error:", error);

    console.error(
      "JWT Error Details:",
      error instanceof Error ? error.message : String(error)
    );

    res.status(401).json({
      success: false,
      message: "Invalid or expired authentication token"
    });

    return;
  }


  if (
    typeof payload.sub !== "string" ||
    typeof payload.email !== "string"
  ) {
    res.status(401).json({
      success: false,
      message: "Invalid token payload"
    });
    return;
  }

  let userDocument;

  try {
    userDocument = await getDB()
      .collection("users")
      .findOne({ email: payload.email });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to verify user account"
    });
    return;
  }

  if (!userDocument) {
    res.status(401).json({
      success: false,
      message: "User account not found"
    });
    return;
  }

  const currentUserId = String(
    userDocument._id ?? userDocument.id ?? ""
  );

  if (currentUserId !== payload.sub) {
    res.status(401).json({
      success: false,
      message: "User identity verification failed"
    });
    return;
  }

  if (userDocument.isBanned === true) {
    res.status(403).json({
      success: false,
      message: "Your account has been suspended"
    });
    return;
  }

  const role = userDocument.role;

  if (
    role !== "admin" &&
    role !== "user" &&
    role !== "seller"
  ) {
    res.status(403).json({
      success: false,
      message: "Invalid user role"
    });
    return;
  }

  req.user = {
    id: currentUserId,
    name: String(userDocument.name ?? ""),
    email: String(userDocument.email),
    role: role as AppRole,
    sellerStatus: String(userDocument.sellerStatus ?? "none"),
    isBanned: false
  };

  next();
};
