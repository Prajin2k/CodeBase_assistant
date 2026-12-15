import fs from 'fs';
import path from 'path';
import Repository from '../models/Repository.js';
import RepositoryFile from '../models/RepositoryFile.js';
import { isSensitiveOrExcludedFile, UPLOAD_LIMITS } from './fileSecurity.js';

const WORKSPACE_ROOT = path.resolve(process.cwd(), 'workspaces');
const MAX_REPO_STORAGE_BYTES = Number(process.env.MAX_REPO_STORAGE_BYTES) || 15 * 1024 * 1024; // 15 MB

/**
 * Validates and normalizes a repository-relative file path.
 * Rejects absolute paths, Windows drive letters, UNC paths, null bytes,
 * control characters, and parent-directory traversal (`..`).
 */
export const validateRelativeFilePath = (filePath) => {
  if (typeof filePath !== 'string') {
    throw new Error('Invalid file path');
  }

  const trimmed = filePath.trim();
  if (!trimmed || trimmed.includes('\0') || /[\x00-\x1f]/.test(trimmed)) {
    throw new Error('Malformed file path');
  }

  if (/^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    throw new Error('Absolute paths are not allowed');
  }

  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  const segments = normalizedSlashes.split('/');

  if (segments.some((seg) => seg === '..')) {
    throw new Error('Path traversal is not allowed');
  }

  const cleanSegments = segments.filter((seg) => seg !== '' && seg !== '.');
  if (cleanSegments.length === 0) {
    throw new Error('Invalid file path');
  }

  return cleanSegments.join('/');
};

/**
 * Legacy local path containment helper (retained for path validation tests).
 */
export const resolveSafeWorkspacePath = (repoId, filePath) => {
  if (typeof repoId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(repoId)) {
    throw new Error('Invalid repository ID');
  }

  const safeRelativePath = validateRelativeFilePath(filePath);
  const repoRoot = path.resolve(WORKSPACE_ROOT, repoId);
  const targetPath = path.resolve(repoRoot, safeRelativePath);

  const repoRootWithSep = repoRoot.endsWith(path.sep) ? repoRoot : `${repoRoot}${path.sep}`;
  if (!targetPath.startsWith(repoRootWithSep)) {
    throw new Error('Path escapes repository workspace');
  }

  let current = repoRoot;
  const parts = safeRelativePath.split('/');
  for (const part of parts) {
    current = path.join(current, part);
    if (fs.existsSync(current)) {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) {
        throw new Error('Symbolic links are not allowed in workspace');
      }
    }
  }

  return targetPath;
};

/**
 * Persists repository files into MongoDB RepositoryFile collection.
 */
export const saveRepositoryFiles = async (repoId, ownerId, files) => {
  let totalSize = 0;
  const normalizedDocs = [];

  for (const file of files || []) {
    const safePath = validateRelativeFilePath(file.path || file.name);
    if (isSensitiveOrExcludedFile(safePath)) {
      continue;
    }

    const content = typeof file.content === 'string' ? file.content : '';
    const sizeBytes = Buffer.byteLength(content, 'utf8');
    if (sizeBytes > UPLOAD_LIMITS.MAX_FILE_BYTES) {
      continue;
    }

    totalSize += sizeBytes;
    if (totalSize > MAX_REPO_STORAGE_BYTES) {
      const err = new Error(
        `Repository exceeds maximum storage limit (${MAX_REPO_STORAGE_BYTES} bytes)`
      );
      err.statusCode = 400;
      throw err;
    }

    normalizedDocs.push({
      repository: repoId,
      owner: ownerId,
      name: file.name || safePath.split('/').pop(),
      path: safePath,
      content,
      language: file.language || 'text',
      sizeBytes,
    });
  }

  if (normalizedDocs.length > 0) {
    const ops = normalizedDocs.map((doc) => ({
      updateOne: {
        filter: { repository: repoId, path: doc.path },
        update: { $set: doc },
        upsert: true,
      },
    }));
    await RepositoryFile.bulkWrite(ops, { ordered: false });
  }

  return { fileCount: normalizedDocs.length, totalSizeBytes: totalSize };
};

/**
 * Loads repository files from MongoDB RepositoryFile collection,
 * non-destructively migrating legacy embedded Repository.files if needed.
 */
export const getRepositoryFiles = async (repository) => {
  const repoId = repository._id;
  const ownerId = repository.owner;

  const storedFiles = await RepositoryFile.find({
    repository: repoId,
    owner: ownerId,
  })
    .select('name path content language sizeBytes')
    .sort({ path: 1 })
    .lean();

  if (storedFiles.length > 0) {
    return storedFiles;
  }

  // Non-destructive compatibility fallback & lazy migration for pre-Phase 2 records
  if (Array.isArray(repository.files) && repository.files.length > 0) {
    try {
      await saveRepositoryFiles(repoId, ownerId, repository.files);
    } catch (err) {
      console.warn(`[Workspace Migration Warning] repo=${repoId}:`, err.message);
    }
    return repository.files;
  }

  return [];
};

export const readWorkspaceFile = async (repoId, ownerId, filePath) => {
  const safePath = validateRelativeFilePath(filePath);

  const fileDoc = await RepositoryFile.findOne({
    repository: repoId,
    owner: ownerId,
    path: safePath,
  }).lean();

  if (fileDoc) {
    return fileDoc.content || '';
  }

  // Fallback for legacy records not yet migrated
  const repo = await Repository.findOne({ _id: repoId, owner: ownerId }).select('files').lean();
  const legacyFile = repo?.files?.find((f) => f.path === safePath);
  if (legacyFile) {
    return legacyFile.content || '';
  }

  throw new Error('File not found');
};

export const writeWorkspaceFile = async (repoId, ownerId, filePath, content, language) => {
  const safePath = validateRelativeFilePath(filePath);

  if (isSensitiveOrExcludedFile(safePath)) {
    throw new Error('Cannot write sensitive or excluded file');
  }

  const text = typeof content === 'string' ? content : '';
  const sizeBytes = Buffer.byteLength(text, 'utf8');
  if (sizeBytes > UPLOAD_LIMITS.MAX_FILE_BYTES) {
    throw new Error(`File exceeds maximum allowed size (${UPLOAD_LIMITS.MAX_FILE_BYTES} bytes)`);
  }

  const fileName = safePath.split('/').pop();
  const updated = await RepositoryFile.findOneAndUpdate(
    { repository: repoId, owner: ownerId, path: safePath },
    {
      $set: {
        repository: repoId,
        owner: ownerId,
        name: fileName,
        path: safePath,
        content: text,
        ...(language ? { language } : {}),
        sizeBytes,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();

  return updated;
};

export const deleteRepositoryWorkspace = async (repoId, ownerId) => {
  const filter = ownerId ? { repository: repoId, owner: ownerId } : { repository: repoId };
  await RepositoryFile.deleteMany(filter);
};
