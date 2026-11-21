import { PrismaPg } from "@prisma/adapter-pg";
import { readSetting } from "../config.js";
import { PrismaClient } from "../generated/prisma/client.js";

const connectionString = readSetting("DATABASE_URL");

export const database = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});
