/**
 * Validates required backend environment variables on startup without exposing secret values.
 */
export const validateEnv = () => {
  const required = ['MONGODB_URI', 'JWT_SECRET', 'GROQ_API_KEY'];
  const missing = required.filter((key) => !process.env[key] || !process.env[key].trim());

  if (missing.length > 0) {
    console.error(
      `[Startup Error] Missing required environment variable(s): ${missing.join(', ')}. ` +
        'Configure them in backend/.env (local) or Render Environment settings (production).'
    );
    process.exit(1);
  }

  const provider = (process.env.EMBEDDING_PROVIDER || 'gemini').toLowerCase().trim();
  const hasEmbeddingKey = Boolean(
    process.env.EMBEDDING_API_KEY ||
      (provider === 'jina' ? process.env.JINA_API_KEY : process.env.GEMINI_API_KEY)
  );

  if (!hasEmbeddingKey) {
    console.warn(
      `[Startup Warning] Embedding API key not set for provider "${provider}". ` +
        'Semantic RAG indexing will fail and chat will use keyword fallback until configured.'
    );
  }

  if (process.env.NODE_ENV === 'production' && !process.env.FRONTEND_URL) {
    console.warn(
      '[Startup Warning] FRONTEND_URL is not set. Set it to your Vercel URL for production CORS.'
    );
  }
};
