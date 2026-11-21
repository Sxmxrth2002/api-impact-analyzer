import { Redis } from "ioredis";
import { readPort, readSetting } from "../config.js";

export const redisConnection = new Redis({
  host: readSetting("REDIS_HOST", "127.0.0.1"),
  port: readPort("REDIS_PORT", 6379),
  maxRetriesPerRequest: null,
});
