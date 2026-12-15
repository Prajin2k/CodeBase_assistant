import mongoose from 'mongoose';

const fileSchema = new mongoose.Schema({
  name: { type: String, required: true },
  path: { type: String, required: true },
  content: { type: String, default: '' },
  language: { type: String, default: 'text' },
});

const repositorySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    source: {
      type: String,
      enum: ['upload', 'github'],
      default: 'upload',
    },
    githubUrl: {
      type: String,
      default: '',
    },
    fileCount: {
      type: Number,
      default: 0,
    },
    totalSizeBytes: {
      type: Number,
      default: 0,
    },
    indexingStatus: {
      type: String,
      enum: ['pending', 'indexing', 'indexed', 'failed'],
      default: 'pending',
    },
    indexingError: {
      type: String,
      default: '',
    },
    indexedAt: {
      type: Date,
      default: null,
    },
    embeddingProvider: {
      type: String,
      default: '',
    },
    embeddingModel: {
      type: String,
      default: '',
    },
    embeddingDimensions: {
      type: Number,
      default: 0,
    },
    chunkCount: {
      type: Number,
      default: 0,
    },
    // Legacy embedded files array kept for backward-compatible migration of old records
    files: [fileSchema],
  },
  {
    timestamps: true,
  }
);

repositorySchema.index({ owner: 1, createdAt: -1 });

const Repository = mongoose.model('Repository', repositorySchema);
export default Repository;
