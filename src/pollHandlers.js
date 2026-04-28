import { redis, publisher } from "./redis.js";

const RATE_LIMIT_MS = 2000;

// Keys
const pollKey = (slug) => `poll:${slug}`;
const votesKey = (slug) => `poll:${slug}:votes`;
const rateLimitKey = (slug, socketId) => `ratelimit:${slug}:${socketId}`;
const socketSelectionsKey = (slug, socketId) => `poll:${slug}:socket:${socketId}`;
const masterHistoryKey = (name) => `master:${name}:polls`;

export async function createPoll({ title, options, isMultiple, windowSecs, slug, masterName }) {
  const exists = await redis.exists(pollKey(slug));
  if (exists) return { error: "This short-name is already taken. Please choose another short-name." };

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

export async function getSocketSelections(slug, socketId) {
  const raw = await redis.get(socketSelectionsKey(slug, socketId));
  return raw ? JSON.parse(raw) : [];
}

async function publishVoteUpdate(slug) {
  const votes = await getVotes(slug);
  await publisher.publish(`poll:${slug}`, JSON.stringify({ type: "vote:update", votes }));
  return votes;
}

export async function handleMCQVote({ slug, socketId, option, windowSecs }) {
  const selections = await getSocketSelections(slug, socketId);
  const isSelected = selections.includes(option);

  const pipeline = redis.pipeline();
  if (isSelected) {
    pipeline.hincrby(votesKey(slug), option, -1);
    pipeline.set(socketSelectionsKey(slug, socketId), JSON.stringify(selections.filter((o) => o !== option)), "EX", windowSecs + 60);
  } else {
    pipeline.hincrby(votesKey(slug), option, 1);
    pipeline.set(socketSelectionsKey(slug, socketId), JSON.stringify([...selections, option]), "EX", windowSecs + 60);
  }
  await pipeline.exec();

  await publishVoteUpdate(slug);
  return { success: true, action: isSelected ? "remove" : "add" };
}

export async function handleSingleVote({ slug, socketId, option, windowSecs }) {
  const rlKey = rateLimitKey(slug, socketId);
  const lastVoteTime = await redis.get(rlKey);
  const now = Date.now();

  if (lastVoteTime && now - parseInt(lastVoteTime) < RATE_LIMIT_MS) {
    return { rateLimited: true };
  }

  const selections = await getSocketSelections(slug, socketId);
  const prev = selections[0] || null;

  if (prev === option) return { noChange: true };

  const pipeline = redis.pipeline();
  if (prev) pipeline.hincrby(votesKey(slug), prev, -1);
  pipeline.hincrby(votesKey(slug), option, 1);
  pipeline.set(socketSelectionsKey(slug, socketId), JSON.stringify([option]), "EX", windowSecs + 60);
  pipeline.set(rlKey, String(now), "PX", RATE_LIMIT_MS);
  await pipeline.exec();

  await publishVoteUpdate(slug);
  return { success: true };
}

export async function cleanupSocketVotes(slug, socketId, windowSecs) {
  const selections = await getSocketSelections(slug, socketId);
  if (selections.length === 0) return;

  const pipeline = redis.pipeline();
  selections.forEach((opt) => pipeline.hincrby(votesKey(slug), opt, -1));
  pipeline.del(socketSelectionsKey(slug, socketId));
  await pipeline.exec();

  await publishVoteUpdate(slug);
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
