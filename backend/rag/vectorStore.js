import mongoose from 'mongoose';
import VectorChunk from '../models/VectorChunk.js';

export const cosineSimilarity = (vecA, vecB) => {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length || vecA.length === 0) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }

  if (normA === 0 || normB === 0) {
    return 0;
  }

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
};

export const upsertRepoChunks = async ({
  repositoryId,
  ownerId,
  chunks,
  embeddings,
  embeddingProvider,
  embeddingModel,
  dimensions,
}) => {
  if (!chunks.length) {
    return 0;
  }

  const ops = chunks.map((chunk, idx) => ({
    updateOne: {
      filter: { repository: repositoryId, chunkId: chunk.chunkId },
      update: {
        $set: {
          repository: repositoryId,
          owner: ownerId,
          filePath: chunk.filePath,
          fileName: chunk.fileName,
          language: chunk.language,
          chunkIndex: chunk.chunkIndex,
          chunkId: chunk.chunkId,
          content: chunk.content,
          contentHash: chunk.contentHash,
          embedding: embeddings[idx],
          embeddingProvider,
          embeddingModel,
          dimensions,
        },
      },
      upsert: true,
    },
  }));

  await VectorChunk.bulkWrite(ops, { ordered: false });
  return chunks.length;
};

export const deleteFileChunks = async (repositoryId, ownerId, filePath) => {
  await VectorChunk.deleteMany({
    repository: repositoryId,
    owner: ownerId,
    filePath,
  });
};

export const deleteRepoChunks = async (repositoryId, ownerId) => {
  const filter = ownerId ? { repository: repositoryId, owner: ownerId } : { repository: repositoryId };
  await VectorChunk.deleteMany(filter);
};

export const getExistingChunkHashes = async (
  repositoryId,
  ownerId,
  { embeddingModel, dimensions } = {}
) => {
  const filter = { repository: repositoryId, owner: ownerId };
  if (embeddingModel) filter.embeddingModel = embeddingModel;
  if (dimensions) filter.dimensions = dimensions;

  const docs = await VectorChunk.find(filter)
    .select('chunkId contentHash')
    .limit(5000)
    .lean();

  const map = new Map();
  for (const d of docs || []) {
    if (d?.chunkId) {
      map.set(d.chunkId, d.contentHash || '');
    }
  }
  return map;
};

export const deleteStaleChunks = async (repositoryId, ownerId, staleChunkIds = []) => {
  if (!Array.isArray(staleChunkIds) || staleChunkIds.length === 0) {
    return 0;
  }
  const result = await VectorChunk.deleteMany({
    repository: repositoryId,
    owner: ownerId,
    chunkId: { $in: staleChunkIds },
  });
  return result?.deletedCount || 0;
};

export const similaritySearch = async ({
  repositoryId,
  ownerId,
  queryEmbedding,
  embeddingModel,
  dimensions,
  topK = 5,
  maxChunksScan = 2000,
  vectorSearchMode = 'cosine',
}) => {
  if (vectorSearchMode === 'atlas') {
    const repoObjId = new mongoose.Types.ObjectId(repositoryId);
    const ownerObjId = new mongoose.Types.ObjectId(ownerId);

    return await VectorChunk.aggregate([
      {
        $vectorSearch: {
          index: process.env.ATLAS_VECTOR_INDEX_NAME || 'vector_index',
          path: 'embedding',
          queryVector: queryEmbedding,
          numCandidates: Math.max(topK * 10, 50),
          limit: topK,
          filter: {
            repository: repoObjId,
            owner: ownerObjId,
            embeddingModel,
            dimensions,
          },
        },
      },
      {
        $project: {
          filePath: 1,
          fileName: 1,
          language: 1,
          chunkIndex: 1,
          content: 1,
          score: { $meta: 'vectorSearchScore' },
        },
      },
    ]);
  }

  // Default: bounded cosine similarity in Node.js (works on Atlas Free M0 without manual index setup)
  const candidates = await VectorChunk.find({
    repository: repositoryId,
    owner: ownerId,
    embeddingModel,
    dimensions,
  })
    .select('filePath fileName language chunkIndex content embedding')
    .limit(maxChunksScan)
    .lean();

  if (!candidates.length) {
    return [];
  }

  const scored = candidates.map((doc) => ({
    filePath: doc.filePath,
    fileName: doc.fileName,
    language: doc.language,
    chunkIndex: doc.chunkIndex,
    content: doc.content,
    score: cosineSimilarity(queryEmbedding, doc.embedding),
  }));

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
};
