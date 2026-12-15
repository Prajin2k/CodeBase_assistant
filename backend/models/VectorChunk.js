import mongoose from 'mongoose';

const vectorChunkSchema = new mongoose.Schema(
  {
    repository: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Repository',
      required: true,
      index: true,
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    filePath: {
      type: String,
      required: true,
    },
    fileName: {
      type: String,
      required: true,
    },
    language: {
      type: String,
      default: 'text',
    },
    chunkIndex: {
      type: Number,
      required: true,
    },
    chunkId: {
      type: String,
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    contentHash: {
      type: String,
      required: true,
    },
    embedding: {
      type: [Number],
      required: true,
    },
    embeddingProvider: {
      type: String,
      required: true,
    },
    embeddingModel: {
      type: String,
      required: true,
    },
    dimensions: {
      type: Number,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

vectorChunkSchema.index({ repository: 1, chunkId: 1 }, { unique: true });
vectorChunkSchema.index({ owner: 1, repository: 1, embeddingModel: 1, dimensions: 1 });

const VectorChunk = mongoose.model('VectorChunk', vectorChunkSchema);
export default VectorChunk;
