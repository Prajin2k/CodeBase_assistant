import crypto from 'crypto';
import { isSensitiveOrExcludedFile } from '../utils/fileSecurity.js';

const LANGUAGE_SEPARATORS = {
  javascript: ['\nexport ', '\nfunction ', '\nclass ', '\nconst ', '\nlet ', '\n\n', '\n', ' '],
  typescript: ['\nexport ', '\ninterface ', '\ntype ', '\nfunction ', '\nclass ', '\nconst ', '\n\n', '\n', ' '],
  python: ['\nclass ', '\ndef ', '\nasync def ', '\n\n', '\n', ' '],
  html: ['\n<section', '\n<div', '\n<script', '\n<style', '\n\n', '\n', ' '],
  markdown: ['\n# ', '\n## ', '\n### ', '\n```', '\n\n', '\n', ' '],
  default: ['\n\n', '\n', ' '],
};

const getSeparators = (language) => {
  const lang = (language || '').toLowerCase();
  return LANGUAGE_SEPARATORS[lang] || LANGUAGE_SEPARATORS.default;
};

/**
 * Splits text recursively using language-aware boundaries, preserving overlap.
 */
export const splitCodeText = (
  text,
  { language = 'text', chunkSize = 1000, chunkOverlap = 150 } = {}
) => {
  if (!text || typeof text !== 'string' || !text.trim()) {
    return [];
  }

  const safeChunkSize = Math.max(200, chunkSize);
  const safeOverlap = Math.min(Math.max(0, chunkOverlap), Math.floor(safeChunkSize / 2));
  const separators = getSeparators(language);

  const chunks = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + safeChunkSize, text.length);

    if (end < text.length) {
      // Find the best separator boundary within the second half of the window
      const minSplit = start + Math.floor(safeChunkSize * 0.5);
      let splitPos = -1;

      for (const sep of separators) {
        const idx = text.lastIndexOf(sep, end);
        if (idx >= minSplit) {
          splitPos = idx + (sep.startsWith('\n') ? 1 : sep.length);
          break;
        }
      }

      if (splitPos > start) {
        end = splitPos;
      }
    }

    const slice = text.slice(start, end).trim();
    if (slice) {
      chunks.push(slice);
    }

    if (end >= text.length) {
      break;
    }

    const nextStart = Math.max(start + 1, end - safeOverlap);
    start = nextStart;
  }

  return chunks;
};

/**
 * Produces deterministic, deduplicated chunks with metadata for a repository's files.
 */
export const chunkRepositoryFiles = (
  repoId,
  files,
  { chunkSize = 1000, chunkOverlap = 150, maxChunks = 500 } = {}
) => {
  const chunks = [];

  for (const file of files || []) {
    if (!file || !file.path || isSensitiveOrExcludedFile(file.path)) {
      continue;
    }
    if (!file.content || typeof file.content !== 'string' || !file.content.trim()) {
      continue;
    }

    const textChunks = splitCodeText(file.content, {
      language: file.language,
      chunkSize,
      chunkOverlap,
    });

    for (let i = 0; i < textChunks.length; i++) {
      const content = textChunks[i];
      const chunkId = `${repoId}:${file.path}:${i}`;
      const contentHash = crypto.createHash('sha256').update(content).digest('hex');

      chunks.push({
        filePath: file.path,
        fileName: file.name || file.path.split('/').pop(),
        language: file.language || 'text',
        chunkIndex: i,
        chunkId,
        content,
        contentHash,
      });

      if (chunks.length >= maxChunks) {
        return chunks;
      }
    }
  }

  return chunks;
};
