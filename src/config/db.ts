
import { MongoClient, type Db } from "mongodb";

let client: MongoClient | null = null;
let database: Db | null = null;

export const connectDB = async (): Promise<Db> => {
  if (database) {
    return database;
  }

  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME;

  if (!uri || !dbName) {
    throw new Error("MongoDB environment variables are missing");
  }

  client = new MongoClient(uri);

  await client.connect();

  database = client.db(dbName);

  await database.command({ ping: 1 });

  console.log("MongoDB connected successfully");

  return database;
};

export const getDB = (): Db => {
  if (!database) {
    throw new Error("Database is not connected");
  }

  return database;
};

export const getMongoClient = (): MongoClient => {
  if (!client) {
    throw new Error("MongoDB client is not initialized");
  }

  return client;
};
