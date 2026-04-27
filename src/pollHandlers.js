import { redis, publisher } from "./redis.js";
import { v4 as uuidv4 } from "uuid";

const RATE_LIMIT_MS = 2000;

// Keys
const pollKey = (slug) => `poll:${slug}`;
const votesKey = (slug) => `poll:${slug}:votes`;
const rateLimitKey = (slug, socketId) => `ratelimit:${slug}:${socketId}`;
const masterHistoryKey = (name) => `master:${name}:polls`;

export async function createPoll({ title, options, isMultiple, windowSecs, slug, masterName }) {
  const exists = await redis.exists(pollKey(slug));
  if (exists) return { error: "Slug already taken. Please choose another short-name." };

  const now = Date.now();
  const poll = {
    title,
    options: JSON.stringify(options),
    isMultiple: isMultiple ? "1" : "0",
    windowSecs: String(windowSecs),
    startTime: String(now),
    masterName,
    ended: "0",
  };

  await redis.hset(pollKey(slug), poll);

  // Initialize vote counts to 0 for each option
  const voteInit = {};
  options.forEach((opt) => (voteInit[opt] = "0"));
  await redis.hset(votesKey(slug), voteInit);

  // Save to master history (no expiry - permanent)
  await redis.lpush(masterHistoryKey(masterName), JSON.stringify({ slug, title, createdAt: now }));

  return { success: true };
}

export async function getPoll(slug) {
  const poll = await redis.hgetall(pollKey(slug));
  if (!poll || !poll.title) return null;
  poll.options = JSON.parse(poll.options);
  poll.isMultiple = poll.isMultiple === "1";
  poll.windowSecs = parseInt(poll.windowSecs);
  poll.startTime = parseInt(poll.startTime);
  poll.ended = poll.ended === "1";
  return poll;
}

export async function getVotes(slug) {
  return await redis.hgetall(votesKey(slug));
}

export async function getMasterHistory(masterName) {
  const items = await redis.lrange(masterHistoryKey(masterName), 0, -1);
  return items.map((i) => JSON.parse(i));
}

export async function handleVote({ slug, socketId, prevSelections, newSelections }) {
  // Rate limit check
  const rlKey = rateLimitKey(slug, socketId);
  const lastVoteTime = await redis.get(rlKey);
  const now = Date.now();

  if (lastVoteTime && now - parseInt(lastVoteTime) < RATE_LIMIT_MS) {
    return { rateLimited: true };
  }

  const poll = await getPoll(slug);
  if (!poll || poll.ended) return { error: "Poll not active" };

  // Check if poll window has elapsed
  const elapsed = now - poll.startTime;
  if (elapsed >= poll.windowSecs * 1000) {
    await endPoll(slug);
    return { error: "Poll has ended" };
  }

  // Compute diffs: options to decrement and increment
  const toRemove = (prevSelections || []).filter((o) => !(newSelections || []).includes(o));
  const toAdd = (newSelections || []).filter((o) => !(prevSelections || []).includes(o));

  const pipeline = redis.pipeline();
  toRemove.forEach((opt) => pipeline.hincrby(votesKey(slug), opt, -1));
  toAdd.forEach((opt) => pipeline.hincrby(votesKey(slug), opt, 1));
  await pipeline.exec();

  // Clamp negatives to 0 (can happen when same option voted from multiple tabs)
  const currentVotes = await getVotes(slug);
  const clampPipeline = redis.pipeline();
  let needsClamp = false;
  Object.entries(currentVotes).forEach(([opt, val]) => {
    if (parseInt(val) < 0) {
      clampPipeline.hset(votesKey(slug), opt, "0");
      needsClamp = true;
    }
  });
  if (needsClamp) await clampPipeline.exec();

  // Set rate limit timestamp
  await redis.set(rlKey, String(now), "PX", RATE_LIMIT_MS);

  const votes = await getVotes(slug);
  await publisher.publish(`poll:${slug}`, JSON.stringify({ type: "vote:update", votes }));

  return { success: true, votes };
}

export async function endPoll(slug) {
  const alreadyEnded = await redis.hget(pollKey(slug), "ended");
  if (alreadyEnded === "1") return;
  await redis.hset(pollKey(slug), "ended", "1");
  const votes = await getVotes(slug);
  await publisher.publish(`poll:${slug}`, JSON.stringify({ type: "poll:ended", votes }));
}

export function getRemainingMs(poll) {
  const elapsed = Date.now() - poll.startTime;
  return Math.max(0, poll.windowSecs * 1000 - elapsed);
}
