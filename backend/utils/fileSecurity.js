import { validateRelativeFilePath } from './workspaceManager.js';

export const UPLOAD_LIMITS = {
  MAX_ZIP_BYTES: Number(process.env.MAX_ZIP_BYTES) || 10 * 1024 * 1024, // 10 MB
  MAX_UNCOMPRESSED_BYTES: Number(process.env.MAX_UNCOMPRESSED_BYTES) || 25 * 1024 * 1024, // 25 MB
  MAX_FILE_BYTES: Number(process.env.MAX_FILE_BYTES) || 512 * 1024, // 512 KB
  MAX_ARCHIVE_ENTRIES: Number(process.env.MAX_ARCHIVE_ENTRIES) || 1000,
  MAX_REPO_FILES: Number(process.env.MAX_REPO_FILES) || 100,
};

const EXCLUDED_DIR_SEGMENTS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'out',
  'coverage',
  'venv',
  '.venv',
  '__pycache__',
  '.pytest_cache',
  'vector_store',
  'workspaces',
]);

const EXCLUDED_FILENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.htpasswd',
  'id_rsa',
  'id_ed25519',
  'id_dsa',
  'id_ecdsa',
  'credentials.json',
  'secrets.json',
  'secrets.yml',
  'secrets.yaml',
  'serviceaccountkey.json',
  'service-account.json',
]);

const SENSITIVE_EXTENSIONS = new Set([
  'pem',
  'key',
  'p12',
  'pfx',
  'jks',
  'kdbx',
  'sqlite',
  'sqlite3',
  'db',
]);

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'ico', 'svg', 'webp', 'bmp', 'tiff',
  'woff', 'woff2', 'eot', 'ttf', 'otf',
  'mp4', 'mp3', 'wav', 'avi', 'mov', 'mkv', 'webm',
  'zip', 'gz', 'tar', 'tgz', 'rar', '7z', 'bz2',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'exe', 'dll', 'so', 'dylib', 'bin', 'class', 'pyc', 'pyo', 'o', 'a', 'wasm',
]);

/**
 * Returns true if a file path belongs to an excluded directory, sensitive file,
 * lockfile, or binary asset.
 */
export const isSensitiveOrExcludedFile = (filePath) => {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    return true;
  }

  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  const segments = normalized.split('/').filter(Boolean);
  const fileName = segments[segments.length - 1] || '';

  // Excluded directories anywhere in path
  if (segments.some((seg) => EXCLUDED_DIR_SEGMENTS.has(seg))) {
    return true;
  }

  // .env and .env.* (allow .env.example, .env.sample, .env.template)
  if (
    fileName === '.env' ||
    (fileName.startsWith('.env.') &&
      !['.env.example', '.env.sample', '.env.template'].includes(fileName))
  ) {
    return true;
  }

  // Known sensitive filenames and SSH keys
  if (
    EXCLUDED_FILENAMES.has(fileName) ||
    fileName.startsWith('id_rsa.') ||
    fileName.startsWith('id_ed25519.') ||
    fileName.startsWith('service-account')
  ) {
    return true;
  }

  const ext = fileName.includes('.') ? fileName.split('.').pop() : '';
  if (SENSITIVE_EXTENSIONS.has(ext) || BINARY_EXTENSIONS.has(ext)) {
    return true;
  }

  return false;
};

/**
 * Checks whether a Buffer or string appears to contain binary NUL bytes.
 */
export const isBinaryContent = (data) => {
  if (Buffer.isBuffer(data)) {
    return data.includes(0);
  }
  if (typeof data === 'string') {
    return data.includes('\0');
  }
  return false;
};

/**
 * Safely extracts and validates text files from an AdmZip instance.
 * Enforces entry count, path traversal rejection, per-file size, total uncompressed size,
 * and sensitive/binary file filtering.
 */
export const extractSafeZipFiles = (zip, getLanguageFromExtension) => {
  const entries = zip.getEntries();

  if (entries.length > UPLOAD_LIMITS.MAX_ARCHIVE_ENTRIES) {
    const err = new Error(
      `Archive exceeds maximum allowed entry count (${UPLOAD_LIMITS.MAX_ARCHIVE_ENTRIES})`
    );
    err.statusCode = 400;
    throw err;
  }

  let totalUncompressedBytes = 0;
  const processedFiles = [];

  for (const entry of entries) {
    if (entry.isDirectory) {
      continue;
    }

    // Validate path traversal / malformed path on every entry
    let safePath;
    try {
      safePath = validateRelativeFilePath(entry.entryName);
    } catch (pathErr) {
      const err = new Error(`Unsafe archive entry path: ${entry.entryName}`);
      err.statusCode = 400;
      throw err;
    }

    if (isSensitiveOrExcludedFile(safePath)) {
      continue;
    }

    // Pre-check declared uncompressed size
    const declaredSize = entry.header?.size || 0;
    if (declaredSize > UPLOAD_LIMITS.MAX_FILE_BYTES) {
      continue; // Skip oversized individual files
    }
    if (totalUncompressedBytes + declaredSize > UPLOAD_LIMITS.MAX_UNCOMPRESSED_BYTES) {
      const err = new Error(
        `Archive exceeds maximum uncompressed size (${UPLOAD_LIMITS.MAX_UNCOMPRESSED_BYTES} bytes)`
      );
      err.statusCode = 400;
      throw err;
    }

    const buffer = entry.getData();
    const actualSize = buffer.length;

    // Post-check actual decompressed size (protects against spoofed header.size = 0)
    if (actualSize > UPLOAD_LIMITS.MAX_FILE_BYTES) {
      continue;
    }

    totalUncompressedBytes += actualSize;
    if (totalUncompressedBytes > UPLOAD_LIMITS.MAX_UNCOMPRESSED_BYTES) {
      const err = new Error(
        `Archive exceeds maximum uncompressed size (${UPLOAD_LIMITS.MAX_UNCOMPRESSED_BYTES} bytes)`
      );
      err.statusCode = 400;
      throw err;
    }

    if (isBinaryContent(buffer)) {
      continue;
    }

    const fileName = safePath.split('/').pop();
    processedFiles.push({
      name: fileName,
      path: safePath,
      content: buffer.toString('utf8'),
      language: getLanguageFromExtension(fileName),
    });

    if (processedFiles.length >= UPLOAD_LIMITS.MAX_REPO_FILES) {
      break;
    }
  }

  return processedFiles;
};
