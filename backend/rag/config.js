export const getRagConfig = () => {
  const provider = (process.env.EMBEDDING_PROVIDER || 'gemini').toLowerCase().trim();
  const defaultModel = provider === 'jina' ? 'jina-embeddings-v3' : 'gemini-embedding-001';

  const apiKey =
    process.env.EMBEDDING_API_KEY ||
    (provider === 'jina' ? process.env.JINA_API_KEY : process.env.GEMINI_API_KEY) ||
    '';

  return {
    embeddingProvider: provider,
    embeddingApiKey: apiKey.trim(),
    embeddingModel: (process.env.EMBEDDING_MODEL || defaultModel).trim(),
    embeddingDimensions: Number(process.env.EMBEDDING_DIMENSIONS) || 768,
    chunkSize: Number(process.env.RAG_CHUNK_SIZE) || 1000,
    chunkOverlap: Number(process.env.RAG_CHUNK_OVERLAP) || 150,
    topK: Number(process.env.RAG_TOP_K) || 5,
    batchSize: Math.min(Number(process.env.RAG_BATCH_SIZE) || 20, 100),
    requestTimeoutMs: Number(process.env.RAG_REQUEST_TIMEOUT_MS) || 20000,
    maxChunksPerRepo: Number(process.env.RAG_MAX_CHUNKS_PER_REPO) || 500,
    maxChunksScan: Number(process.env.RAG_MAX_CHUNKS_SCAN) || 2000,
    vectorSearchMode: (process.env.VECTOR_SEARCH_MODE || 'cosine').toLowerCase().trim(),
  };
};
