import Fastify from "fastify";
import { createHmac, timingSafeEqual } from "node:crypto";
import { readPort, readSetting } from "../config.js";
import { extractPullRequestJob } from "./webhook-types.js";
import { analysisQueue } from "../queue/analysis-queue.js";

const app = Fastify({
  logger: true,
});

const webhookSecret = readSetting("GITHUB_WEBHOOK_SECRET");
const host = readSetting("WEBHOOK_HOST", "127.0.0.1");
const port = readPort("WEBHOOK_PORT", 3000);

app.addContentTypeParser(
  "application/json",
  { parseAs: "buffer" },
  (request, body, done) => {
    done(null, body);
  },
);

app.post("/webhooks/github", async (request, reply) => {
  const signature = request.headers["x-hub-signature-256"];

  if (typeof signature !== "string") {
    return reply.code(401).send({ error: "Missing signature" });
  }

  const rawBody = request.body as Buffer;

  const expectedSignature =
    "sha256=" +
    createHmac("sha256", webhookSecret).update(rawBody).digest("hex");

  const received = Buffer.from(signature);
  const expected = Buffer.from(expectedSignature);

  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  ) {
    return reply.code(401).send({ error: "Invalid signature" });
  }

  let payload: unknown;

  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return reply.code(400).send({
      error: "Invalid JSON payload",
    });
  }

  const event = request.headers["x-github-event"];

  if (event !== "pull_request") {
    return reply.code(200).send({
      message: "Event ignored",
    });
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    !("action" in payload) ||
    typeof payload.action !== "string"
  ) {
    return reply.code(400).send({
      error: "Invalid pull request payload",
    });
  }

  const supportedActions = new Set(["opened", "synchronize", "reopened"]);

  if (!supportedActions.has(payload.action)) {
    return reply.code(200).send({
      message: "Action ignored",
    });
  }

  const job = extractPullRequestJob(payload);

  if (!job) {
    return reply.code(400).send({
      error: "Invalid pull request metadata",
    });
  }

  app.log.info(
    {
      repository: job.repositoryFullName,
      pr: job.pullRequestNumber,
      baseSha: job.baseSha,
      headSha: job.headSha,
      installationId: job.installationId,
    },
    "Validated pull request event",
  );

  try {
    const queuedJob = await analysisQueue.add("analyze-pr", job, {
      jobId: `${job.repositoryId}-${job.pullRequestNumber}-${job.baseSha}-${job.headSha}`,
    });

    app.log.info({ jobId: queuedJob.id }, "PR analysis job queued");

    return reply.code(202).send({
      message: "Analysis queued",
      jobId: queuedJob.id,
    });
  } catch (error) {
    app.log.error(error, "Failed to enqueue PR analysis");

    return reply.code(503).send({
      error: "Analysis queue unavailable",
    });
  }
});

async function start() {
  try {
    await app.listen({ host, port });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

start();
