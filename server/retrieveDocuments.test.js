import assert from "node:assert/strict";
import test from "node:test";
import {
  documentSources,
  isSupportedDocumentSource,
  retrieveRelevantChunks,
} from "./retrieveDocuments.js";

const userA = "620f2b3a-42dc-4ceb-a90b-581852f1038a";
const userB = "ce0b562b-f400-4e31-85d8-cc4c83043c04";
const fixtures = [
  {
    id: "shared",
    document_id: null,
    document_name: "personal_loan_policy.txt",
    content: "Shared fictional policy",
    source_type: "shared",
    similarity: 0.94,
  },
  {
    id: "a-ready",
    document_id: "document-a-ready",
    user_id: userA,
    status: "ready",
    filename: "user-a.pdf",
    document_name: "user-a.pdf",
    content: "User A ready policy",
    source_type: "uploaded",
    similarity: 0.91,
  },
  {
    id: "a-processing",
    document_id: "document-a-processing",
    user_id: userA,
    status: "processing",
    filename: "still-processing.pdf",
    content: "Must never be returned",
    source_type: "uploaded",
    similarity: 0.9,
  },
  {
    id: "b-ready",
    document_id: "document-b-ready",
    user_id: userB,
    status: "ready",
    filename: "user-b-private.pdf",
    content: "User B private policy",
    source_type: "uploaded",
    similarity: 0.89,
  },
];

function createDatabase() {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      assert.match(sql, /LEFT JOIN uploaded_documents AS uploaded/);
      assert.match(sql, /uploaded\.user_id = \$3/);
      assert.match(sql, /uploaded\.status = 'ready'/);
      assert.match(sql, /ORDER BY chunk\.embedding <=> \$1::vector ASC/);

      const [vector, source, ownerId, limit] = params;
      assert.match(vector, /^\[0(?:\.1)?,/);
      const rows = fixtures.filter((chunk) => {
        if (source === "shared") return chunk.document_id === null;
        if (source === "private") {
          return (
            chunk.document_id !== null &&
            chunk.user_id === ownerId &&
            chunk.status === "ready"
          );
        }
        return (
          chunk.document_id === null ||
          (chunk.user_id === ownerId && chunk.status === "ready")
        );
      });
      return { rows: rows.slice(0, limit) };
    },
  };
}

function mockEmbed(calls = []) {
  return async (text, taskType) => {
    calls.push({ text, taskType });
    return Array(768).fill(0.1);
  };
}

test("private search joins owned documents and returns ready chunks only", async () => {
  const database = createDatabase();
  const embeddingCalls = [];
  const chunks = await retrieveRelevantChunks("What is the loan amount?", {
    source: documentSources.PRIVATE,
    userId: userA,
    database,
    embed: mockEmbed(embeddingCalls),
  });

  assert.deepEqual(
    chunks.map((chunk) => chunk.id),
    ["a-ready"],
  );
  assert.equal(chunks[0].document_name, "user-a.pdf");
  assert.equal(embeddingCalls[0].taskType, "RETRIEVAL_QUERY");
  assert.equal(database.calls[0].params[2], userA);
});

test("shared demo mode excludes all private chunks", async () => {
  const chunks = await retrieveRelevantChunks("What is the policy?", {
    source: documentSources.SHARED,
    userId: userA,
    database: createDatabase(),
    embed: mockEmbed(),
  });

  assert.deepEqual(
    chunks.map((chunk) => chunk.id),
    ["shared"],
  );
  assert.ok(chunks.every((chunk) => chunk.source_type === "shared"));
});

test("private mode cannot return another user's ready PDF", async () => {
  const chunks = await retrieveRelevantChunks("Find my uploaded policy", {
    source: documentSources.PRIVATE,
    userId: userA,
    database: createDatabase(),
    embed: mockEmbed(),
  });

  assert.ok(chunks.every((chunk) => chunk.user_id !== userB));
  assert.ok(chunks.every((chunk) => chunk.document_id !== null));
});

test("all mode returns shared and only the authenticated user's ready chunks", async () => {
  const chunks = await retrieveRelevantChunks("Search all sources", {
    source: documentSources.ALL,
    userId: userA,
    database: createDatabase(),
    embed: mockEmbed(),
  });

  assert.deepEqual(
    chunks.map((chunk) => chunk.id),
    ["shared", "a-ready"],
  );
  assert.ok(chunks.every((chunk) => chunk.user_id !== userB));
  assert.ok(chunks.every((chunk) => chunk.status !== "processing"));
});

test("invalid sources and missing private owner are rejected", async () => {
  assert.equal(isSupportedDocumentSource("unknown"), false);
  await assert.rejects(
    retrieveRelevantChunks("Question", {
      source: "unknown",
      database: createDatabase(),
      embed: mockEmbed(),
    }),
    /Document source is invalid/,
  );
  await assert.rejects(
    retrieveRelevantChunks("Question", {
      source: documentSources.PRIVATE,
      database: createDatabase(),
      embed: mockEmbed(),
    }),
    /authenticated user is required/,
  );
});
