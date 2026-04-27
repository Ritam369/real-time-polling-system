import "dotenv/config";
import express from "express";
import http from "http";
import { Server } from "socket.io";
import path from "path";
import { fileURLToPath } from "url";
import { subscriber } from "./redis.js";
import {
  createPoll,
  getPoll,
  getVotes,
  getMasterHistory,
  handleVote,
  endPoll,
  getRemainingMs,
} from "./pollHandlers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const isDev = process.env.NODE_ENV !== "production";
const BASE_URL = isDev
  ? `http://localhost:${PORT}`
  : process.env.PROD_BASE_URL;

app.use(express.json());
app.use(express.static(path.join(__dirname, "../public")));

// REST: Create poll
app.post("/api/poll", async (req, res) => {
  const { title, options, isMultiple, windowSecs, slug, masterName } = req.body;
  const result = await createPoll({ title, options, isMultiple, windowSecs, slug, masterName });
  if (result.error) return res.status(409).json(result);
  res.json({ liveLink: `${BASE_URL}/${slug}` });
});

// REST: Get master history
app.get("/api/history/:masterName", async (req, res) => {
  const history = await getMasterHistory(req.params.masterName);
  res.json(history);
});

// REST: Get poll meta (for initial page load)
app.get("/api/poll/:slug", async (req, res) => {
  const poll = await getPoll(req.params.slug);
  if (!poll) return res.status(404).json({ error: "Poll not found" });
  const votes = await getVotes(req.params.slug);
  const remainingMs = getRemainingMs(poll);
  res.json({ poll, votes, remainingMs });
});

// Serve poll page for any slug route
app.get("/:slug", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/poll.html"));
});

// Track which slugs this server instance is subscribed to
const subscribedSlugs = new Set();

function ensureSubscribed(slug) {
  if (subscribedSlugs.has(slug)) return;
  subscribedSlugs.add(slug);
  subscriber.subscribe(`poll:${slug}`, (err) => {
    if (err) console.error(`[Redis] subscribe error for poll:${slug}`, err);
  });
}

// Handle incoming pub/sub messages and broadcast to room
subscriber.on("message", (channel, message) => {
  const slug = channel.replace("poll:", "");
  const data = JSON.parse(message);
  if (data.type === "vote:update") {
    io.to(slug).emit("vote:update", data.votes);
  } else if (data.type === "poll:ended") {
    io.to(slug).emit("poll:ended", data.votes);
  }
});

// Socket.io
io.on("connection", (socket) => {
  socket.on("poll:join", async (slug) => {
    socket.join(slug);
    ensureSubscribed(slug);

    const poll = await getPoll(slug);
    if (!poll) return socket.emit("poll:error", "Poll not found");

    const votes = await getVotes(slug);
    const remainingMs = getRemainingMs(poll);

    socket.emit("poll:init", { poll, votes, remainingMs });

    // If poll already ended, immediately notify
    if (poll.ended || remainingMs <= 0) {
      await endPoll(slug);
      socket.emit("poll:ended", votes);
      return;
    }

    // Schedule end on this server instance if not already scheduled
    scheduleEnd(slug, remainingMs);
  });

  socket.on("vote", async ({ slug, prevSelections, newSelections }) => {
    const result = await handleVote({ slug, socketId: socket.id, prevSelections, newSelections });
    if (result.rateLimited) {
      socket.emit("vote:ratelimited");
    } else if (result.error) {
      socket.emit("poll:error", result.error);
    }
    // vote:update is broadcast via pub/sub to all instances
  });

  socket.on("disconnect", () => {});
});

// Per-slug end timers (per server instance, avoids duplicate publishes via Redis ended flag)
const endTimers = new Map();
function scheduleEnd(slug, remainingMs) {
  if (endTimers.has(slug)) return;
  const timer = setTimeout(async () => {
    await endPoll(slug);
    endTimers.delete(slug);
  }, remainingMs);
  endTimers.set(slug, timer);
}

server.listen(PORT, () => {
  console.log(`[Server] running in ${isDev ? "development" : "production"} mode`);
  console.log(`[Server] listening on ${BASE_URL}`);
});
