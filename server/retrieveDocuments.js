import pool from "./db.js";
import { generateEmbedding } from "./embeddings.js";

const maximumLimit = 20;
const embeddingDimensions = 768;

export const documentSources = Object.freeze({
  SHARED: "shared",
  PRIVATE: "private",
  ALL: "all",
});

export function isSupportedDocumentSource(source) {
  return Object.values(documentSources).includes(source);
}

export async function retrieveRelevantChunks(
  question,
  {
    source = documentSources.SHARED,
    userId,
    limit = 3,
    database = pool,
    embed = generateEmbedding,
  } = {},
) {
  if (typeof question !== "string" || question.trim().length === 0) {
    throw new Error("Question must be a non-empty string.");
  }

  if (!isSupportedDocumentSource(source)) {
    throw new Error("Document source is invalid.");
  }

  if (
    source !== documentSources.SHARED &&
    (typeof userId !== "string" || userId.trim().length === 0)
  ) {
    throw new Error("An authenticated user is required for private documents.");
  }

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumLimit) {
    throw new Error(`Limit must be an integer between 1 and ${maximumLimit}.`);
  }

  const embedding = await embed(question.trim(), "RETRIEVAL_QUERY");
  if (
    !Array.isArray(embedding) ||
    embedding.length !== embeddingDimensions ||
    !embedding.every((value) => Number.isFinite(value))
  ) {
    throw new Error(
      `Question embedding must contain ${embeddingDimensions} finite numbers.`,
    );
  }

  // pgvector accepts this text representation when explicitly cast to vector.
  const vector = `[${embedding.join(",")}]`;

  try {
    const result = await database.query(
      `SELECT
         chunk.id,
         COALESCE(uploaded.filename, chunk.document_name) AS document_name,
         chunk.content,
         CASE
           WHEN chunk.document_id IS NULL THEN 'shared'
           ELSE 'uploaded'
         END AS source_type,
         1 - (chunk.embedding <=> $1::vector) AS similarity
       FROM document_chunks AS chunk
       LEFT JOIN uploaded_documents AS uploaded
         ON uploaded.id = chunk.document_id
       WHERE
         ($2 = 'shared' AND chunk.document_id IS NULL)
         OR (
           $2 = 'private'
           AND uploaded.user_id = $3
           AND uploaded.status = 'ready'
         )
         OR (
           $2 = 'all'
           AND (
             chunk.document_id IS NULL
             OR (uploaded.user_id = $3 AND uploaded.status = 'ready')
           )
         )
       ORDER BY chunk.embedding <=> $1::vector ASC
       LIMIT $4`,
      [vector, source, userId ?? null, limit],
    );
    return result.rows;
  } catch {
    throw new Error("Could not search document chunks in the database.");
  }
}
