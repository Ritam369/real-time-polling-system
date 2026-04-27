import Redis from "ioredis";
import "dotenv/config";

const redisConfig = process.env.REDIS_URL;

export const redis = new Redis(redisConfig);
export const publisher = new Redis(redisConfig);
export const subscriber = new Redis(redisConfig);

redis.on("error", (err) => console.error("[Redis] main client error:", err));
publisher.on("error", (err) => console.error("[Redis] publisher error:", err));
subscriber.on("error", (err) => console.error("[Redis] subscriber error:", err));
