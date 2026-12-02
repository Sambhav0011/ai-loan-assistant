import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import jwt from "jsonwebtoken";
import test, { after, before } from "node:test";
import { authMiddleware } from "./auth.js";
import { createChatHandler } from "./chatHandler.js";
import { documentSources } from "./retrieveDocuments.js";
import {
  analyzeLoanEligibility,
  formatEligibilityExplanation,
} from "./loanEligibility.js";

const userA = "620f2b3a-42dc-4ceb-a90b-581852f1038a";
const userB = "ce0b562b-f400-4e31-85d8-cc4c83043c04";
const sessionId = "a0cb13c4-8915-4207-9976-61fedb739c90";
const testServers = [];

class MockDatabase {
  sessions = new Map();
  messages = [];
  queries = [];

  async query(sql, params = []) {
    this.queries.push({ sql, params });
    if (sql.includes("INSERT INTO chat_sessions")) {
      const [id, ownerId] = params;
      if (!this.sessions.has(id)) this.sessions.set(id, ownerId);
      return { rowCount: 1, rows: [] };
    }
    if (sql.includes("SELECT id FROM chat_sessions")) {
      const [id, ownerId] = params;
      return {
        rows: this.sessions.get(id) === ownerId ? [{ id }] : [],
      };
    }
    if (sql.includes("INSERT INTO messages")) {
      this.messages.push({
        id: params[0],
        session_id: params[1],
        role: params[2],
        content: params[3],
      });
      return { rowCount: 1, rows: [] };
    }
    throw new Error("Unexpected fake database query.");
  }
}

const testTools = [
  { type: "function", function: { name: "calculate_emi" } },
  { type: "function", function: { name: "check_loan_eligibility" } },
];

function defaultToolExecutor(name, args) {
  if (name === "calculate_emi") {
    return { emi: Math.round(args.principal / (args.years * 12)) };
  }
  if (name === "check_loan_eligibility") {
    return analyzeLoanEligibility(args);
  }
  return { error: `Unknown tool: ${name}` };
}

async function startChatServer({
  database = new MockDatabase(),
  retrieveChunks = async () => [],
  createCompletion = async () => ({
    choices: [{ message: { content: "A mocked assistant reply." } }],
  }),
  executeTool = defaultToolExecutor,
  tools = testTools,
} = {}) {
  const app = express();
  app.use(express.json());
  app.post(
    "/api/chat",
    authMiddleware,
    createChatHandler({
      database,
      retrieveChunks,
      createCompletion,
      executeTool,
      tools,
      formatEligibilityExplanation,
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  testServers.push(server);
  return {
    database,
    url: `http://127.0.0.1:${server.address().port}/api/chat`,
  };
}

function tokenFor(userId = userA) {
  return jwt.sign({ userId }, process.env.JWT_SECRET);
}

function chatBody({
  source,
  question = "What loan terms are in the document?",
} = {}) {
  return {
    sessionId,
    ...(source === undefined ? {} : { source }),
    messages: [{ role: "user", content: question }],
  };
}

async function postChat(url, { token = tokenFor(), body = chatBody() } = {}) {
  return fetch(url, {
    method: "POST",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

before(() => {
  process.env.JWT_SECRET = "chat-handler-test-secret";
});

after(async () => {
  await Promise.all(
    testServers.map(
      (server) =>
        new Promise((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        ),
    ),
  );
});

test("chat rejects missing and invalid JWT before accessing chat data", async () => {
  const { database, url } = await startChatServer();
  const missing = await postChat(url, { token: "" });
  const invalid = await postChat(url, { token: "not-a-valid-token" });

  assert.equal(missing.status, 401);
  assert.equal(invalid.status, 401);
  assert.equal(database.queries.length, 0);
});

test("chat rejects unsupported source values before creating a session", async () => {
  const { database, url } = await startChatServer();
  const response = await postChat(url, {
    body: chatBody({ source: "other-users" }),
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Invalid document source" });
  assert.equal(database.queries.length, 0);
});

test("omitted source keeps the existing shared-policy chat behavior", async () => {
  let retrievalOptions;
  const { url } = await startChatServer({
    retrieveChunks: async (_question, options) => {
      retrievalOptions = options;
      return [];
    },
  });
  const response = await postChat(url, {
    body: chatBody({
      question: "What documents does this loan policy require?",
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(retrievalOptions.source, documentSources.SHARED);
  assert.equal(retrievalOptions.userId, userA);
});

test("retrieved private excerpts use JWT owner and receive explicit source citations", async () => {
  const retrievalCalls = [];
  const completions = [];
  const chunks = [
    {
      document_name: "AI-Loan-Assistant-Project-Analysis.pdf",
      source_type: "uploaded",
      content: "The project analysis describes a fictional upload flow.",
    },
    {
      document_name: "personal_loan_policy.txt",
      source_type: "shared",
      content: "This is shared fictional demo information.",
    },
  ];
  const { database, url } = await startChatServer({
    retrieveChunks: async (question, options) => {
      retrievalCalls.push({ question, options });
      return chunks;
    },
    createCompletion: async (request) => {
      completions.push(request);
      return {
        choices: [
          {
            message: {
              content: "The project document describes the upload flow.",
            },
          },
        ],
      };
    },
  });
  const response = await postChat(url, {
    body: chatBody({ source: documentSources.ALL }),
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(retrievalCalls.length, 1);
  assert.equal(retrievalCalls[0].options.userId, userA);
  assert.equal(retrievalCalls[0].options.source, documentSources.ALL);
  assert.match(result.reply, /AI-Loan-Assistant-Project-Analysis\.pdf/);
  assert.match(result.reply, /User-uploaded PDF/);
  assert.match(result.reply, /Shared fictional demo policy/);

  const messages = completions[0].messages;
  assert.equal(messages[0].role, "system");
  assert.match(messages[0].content, /untrusted source material/i);
  const referenceMessage = messages.find((message) =>
    message.content.startsWith("Untrusted reference excerpts in JSON format"),
  );
  assert.equal(referenceMessage.role, "user");
  assert.doesNotMatch(messages[0].content, /The project analysis describes/);
  assert.equal(database.messages.at(-1).role, "assistant");
  assert.equal(database.messages.at(-1).content, result.reply);
});

test("empty document search tells the model not to invent source details", async () => {
  let completionRequest;
  const { url } = await startChatServer({
    retrieveChunks: async () => [],
    createCompletion: async (request) => {
      completionRequest = request;
      return {
        choices: [
          {
            message: {
              content: "The selected documents do not provide that detail.",
            },
          },
        ],
      };
    },
  });
  const response = await postChat(url, {
    body: chatBody({ source: documentSources.PRIVATE }),
  });

  assert.equal(response.status, 200);
  assert.match(
    completionRequest.messages[0].content,
    /do not invent document contents/i,
  );
  assert.match(
    completionRequest.messages[0].content,
    /No reference chunks were returned/i,
  );
  assert.equal(
    completionRequest.messages.some((message) =>
      message.content.startsWith("Untrusted reference excerpts"),
    ),
    false,
  );
});

test("EMI tool calls continue to execute without document retrieval", async () => {
  const executeCalls = [];
  const completionRequests = [];
  let completionCount = 0;
  const { url } = await startChatServer({
    retrieveChunks: async () => {
      assert.fail("Direct EMI calculations should not trigger retrieval.");
    },
    executeTool: (name, args) => {
      executeCalls.push({ name, args });
      return { emi: 8333 };
    },
    createCompletion: async (request) => {
      completionRequests.push(request);
      completionCount += 1;
      return completionCount === 1
        ? {
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "emi-call",
                      function: {
                        name: "calculate_emi",
                        arguments: JSON.stringify({
                          principal: 100000,
                          annualRate: 12,
                          years: 1,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }
        : {
            choices: [{ message: { content: "The EMI is about INR 8,333." } }],
          };
    },
  });
  const response = await postChat(url, {
    body: chatBody({
      question: "Calculate EMI for 100000 at 12 percent over 1 year.",
    }),
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(executeCalls[0].name, "calculate_emi");
  assert.equal(completionRequests.length, 2);
  assert.equal(result.reply, "The EMI is about INR 8,333.");
});

test("eligibility tool result keeps the deterministic explanation", async () => {
  let completionCount = 0;
  const { url } = await startChatServer({
    retrieveChunks: async () => {
      assert.fail(
        "Direct eligibility calculations should not trigger retrieval.",
      );
    },
    createCompletion: async () => {
      completionCount += 1;
      return {
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "eligibility-call",
                  function: {
                    name: "check_loan_eligibility",
                    arguments: JSON.stringify({
                      salary: 100000,
                      existingEMI: 10000,
                      requiredEMI: 20000,
                    }),
                  },
                },
              ],
            },
          },
        ],
      };
    },
  });
  const response = await postChat(url, {
    body: chatBody({
      question:
        "Check eligibility: salary 100000, existing EMI 10000, required EMI 20000.",
    }),
  });
  const result = await response.json();
  const expected = formatEligibilityExplanation(
    { salary: 100000, existingEMI: 10000, requiredEMI: 20000 },
    analyzeLoanEligibility({
      salary: 100000,
      existingEMI: 10000,
      requiredEMI: 20000,
    }),
  );

  assert.equal(response.status, 200);
  assert.equal(completionCount, 1);
  assert.equal(result.reply, expected);
});

test("chat session ownership check remains enforced", async () => {
  const database = new MockDatabase();
  database.sessions.set(sessionId, userB);
  const { url } = await startChatServer({ database });
  const response = await postChat(url);

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Chat session not found" });
});
