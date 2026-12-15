import mongoose from 'mongoose';

const repositoryFileSchema = new mongoose.Schema(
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
    name: {
      type: String,
      required: true,
    },
    path: {
      type: String,
      required: true,
    },
    content: {
      type: String,
      default: '',
    },
    language: {
      type: String,
      default: 'text',
    },
    sizeBytes: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

repositoryFileSchema.index({ repository: 1, path: 1 }, { unique: true });
repositoryFileSchema.index({ owner: 1, repository: 1 });

const RepositoryFile = mongoose.model('RepositoryFile', repositoryFileSchema);
export default RepositoryFile;
