import mongoose from 'mongoose';

const embeddingQuotaSchema = new mongoose.Schema(
  {
    dayKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    count: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  }
);

const EmbeddingQuota = mongoose.model('EmbeddingQuota', embeddingQuotaSchema);
export default EmbeddingQuota;
