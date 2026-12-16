
export type AppRole = "admin" | "user" | "seller";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: AppRole;
  sellerStatus: string;
  isBanned: boolean;
}
