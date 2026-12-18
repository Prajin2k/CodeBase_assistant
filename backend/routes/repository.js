import express from 'express';
import Repository from '../models/Repository.js';
import ChatSession from '../models/ChatSession.js';
import { protect, authorizeRepoOwner } from '../middleware/auth.js';
import { uploadLimiter, githubImportLimiter } from '../middleware/rateLimiter.js';
import multer from 'multer';
import AdmZip from 'adm-zip';
import fetch from 'node-fetch';
import { generateWorkflow } from '../services/workflowService.js';
import {
  saveRepositoryFiles,
  getRepositoryFiles,
  deleteRepositoryWorkspace,
  validateRelativeFilePath,
} from '../utils/workspaceManager.js';
import {
  UPLOAD_LIMITS,
  isSensitiveOrExcludedFile,
  isBinaryContent,
  extractSafeZipFiles,
} from '../utils/fileSecurity.js';
import { indexRepositoryRAG } from '../rag/ragPipeline.js';
import { deleteRepoChunks } from '../rag/vectorStore.js';
import { fetchGitHubApi } from '../utils/githubClient.js';

const router = express.Router();

const MAX_REPOS_PER_USER = Number(process.env.MAX_REPOS_PER_USER) || 10;
const MAX_USER_STORAGE_BYTES = Number(process.env.MAX_USER_STORAGE_BYTES) || 25 * 1024 * 1024; // 25 MB

/**
 * Validates and extracts { owner, repo } from a GitHub URL or owner/repo shorthand.
 * Prevents SSRF against non-GitHub hosts or private network addresses.
 */
export const parseGitHubUrl = (githubUrl) => {
  if (typeof githubUrl !== 'string' || !githubUrl.trim()) {
    return null;
  }

  const trimmed = githubUrl.trim().replace(/\/+$/, '');
  let owner = '';
  let repo = '';

  if (/^https?:\/\//i.test(trimmed)) {
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (!['github.com', 'www.github.com'].includes(parsed.hostname.toLowerCase())) {
      return null;
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
      return null;
    }
    owner = parts[0];
    repo = parts[1];
  } else {
    const clean = trimmed.replace(/^(www\.)?github\.com\//i, '');
    const parts = clean.split('/').filter(Boolean);
    if (parts.length !== 2) {
      return null;
    }
    owner = parts[0];
    repo = parts[1];
  }

  if (repo.endsWith('.git')) {
    repo = repo.slice(0, -4);
  }

  const validSegment = /^[A-Za-z0-9_.-]+$/;
  if (!owner || !repo || !validSegment.test(owner) || !validSegment.test(repo)) {
    return null;
  }

  return { owner, repo };
};

const enforceUserRepoQuota = async (userId) => {
  const userRepos = await Repository.find({ owner: userId }).select('totalSizeBytes').lean();
  if (userRepos.length >= MAX_REPOS_PER_USER) {
    const err = new Error(
      `Repository limit reached (${MAX_REPOS_PER_USER} repositories max per user). Delete an existing repository first.`
    );
    err.statusCode = 400;
    throw err;
  }
  const usedBytes = userRepos.reduce((sum, r) => sum + (r.totalSizeBytes || 0), 0);
  if (usedBytes >= MAX_USER_STORAGE_BYTES) {
    const err = new Error(
      `User storage quota reached (${Math.round(MAX_USER_STORAGE_BYTES / (1024 * 1024))} MB max). Delete an existing repository first.`
    );
    err.statusCode = 400;
    throw err;
  }
};

const fetchWithTimeout = async (url, options = {}, timeoutMs = 15000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      redirect: 'error',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
};

// Helper to detect language from extension
const getLanguageFromExtension = (filename) => {
  const ext = filename.split('.').pop().toLowerCase();
  switch (ext) {
    case 'js':
    case 'jsx':
      return 'javascript';
    case 'ts':
    case 'tsx':
      return 'typescript';
    case 'py':
      return 'python';
    case 'html':
      return 'html';
    case 'css':
      return 'css';
    case 'json':
      return 'json';
    case 'md':
      return 'markdown';
    case 'sh':
      return 'bash';
    default:
      return 'text';
  }
};

// Trigger Node.js cloud-native RAG indexing in background without blocking HTTP response
const triggerBackgroundIndexing = (repository, files) => {
  setImmediate(async () => {
    try {
      await indexRepositoryRAG(repository, files);
    } catch (err) {
      console.error(`[Background Indexing Error] repo=${repository._id}:`, err.message);
    }
  });
};

// @desc    Get user's repositories (excluding full file details for list speed)
// @route   GET /api/repositories
// @access  Private
router.get('/', protect, async (req, res) => {
  try {
    const repositories = await Repository.find({ owner: req.user._id })
      .select('-files')
      .sort({ createdAt: -1 })
      .lean();
    return res.json(repositories);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

// @desc    Get specific repository details (including files from MongoDB workspace)
// @route   GET /api/repositories/:id
// @access  Private (Owner only)
router.get('/:id', protect, authorizeRepoOwner('id'), async (req, res) => {
  try {
    const files = await getRepositoryFiles(req.repository);
    const repoObj = req.repository.toObject ? req.repository.toObject() : { ...req.repository };
    repoObj.files = files;
    return res.json(repoObj);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

// @desc    Retry or trigger semantic RAG re-indexing for a repository
// @route   POST /api/repositories/:id/reindex
// @access  Private (Owner only)
router.post('/:id/reindex', protect, authorizeRepoOwner('id'), async (req, res) => {
  try {
    const files = await getRepositoryFiles(req.repository);
    const result = await indexRepositoryRAG(req.repository, files);
    return res.json({
      success: result.status === 'indexed',
      ...result,
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

// @desc    Upload repository files directly
// @route   POST /api/repositories/upload
// @access  Private
router.post('/upload', protect, uploadLimiter, async (req, res) => {
  const { name, description, files } = req.body;

  try {
    if (!name || !files || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ message: 'Repository name and files are required' });
    }

    await enforceUserRepoQuota(req.user._id);

    const processedFiles = [];
    for (const file of files) {
      const rawPath = file?.path || file?.name;
      let safePath;
      try {
        safePath = validateRelativeFilePath(rawPath);
      } catch (pathErr) {
        return res.status(400).json({ message: `Invalid file path: ${pathErr.message}` });
      }

      if (isSensitiveOrExcludedFile(safePath)) {
        continue;
      }

      const content = typeof file.content === 'string' ? file.content : '';
      if (
        Buffer.byteLength(content, 'utf8') > UPLOAD_LIMITS.MAX_FILE_BYTES ||
        isBinaryContent(content)
      ) {
        continue;
      }

      const fileName = safePath.split('/').pop();
      processedFiles.push({
        name: fileName,
        path: safePath,
        content,
        language: getLanguageFromExtension(fileName),
      });

      if (processedFiles.length >= 30) {
        break;
      }
    }

    if (processedFiles.length === 0) {
      return res.status(400).json({ message: 'No valid non-sensitive text files found in upload' });
    }

    const repository = await Repository.create({
      name,
      description: description || 'Local upload',
      owner: req.user._id,
      source: 'upload',
      indexingStatus: 'pending',
      files: [],
    });

    try {
      const { fileCount, totalSizeBytes } = await saveRepositoryFiles(
        repository._id,
        req.user._id,
        processedFiles
      );
      await Repository.findByIdAndUpdate(repository._id, { fileCount, totalSizeBytes });

      triggerBackgroundIndexing(repository, processedFiles);

      return res.status(201).json({
        _id: repository._id,
        name: repository.name,
        description: repository.description,
        source: repository.source,
        fileCount,
        indexingStatus: 'pending',
      });
    } catch (saveErr) {
      await Repository.deleteOne({ _id: repository._id }).catch(() => {});
      await deleteRepositoryWorkspace(repository._id, req.user._id).catch(() => {});
      throw saveErr;
    }
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({ message: error.message });
  }
});

// @desc    Import public GitHub repository
// @route   POST /api/repositories/import-github
// @access  Private
router.post('/import-github', protect, githubImportLimiter, async (req, res) => {
  const { name, description, githubUrl } = req.body;

  try {
    if (!name || !githubUrl) {
      return res.status(400).json({ message: 'Repository name and GitHub URL are required' });
    }

    const parsedRepo = parseGitHubUrl(githubUrl);
    if (!parsedRepo) {
      return res.status(400).json({ message: 'Invalid GitHub repository URL structure' });
    }
    const { owner, repo } = parsedRepo;

    await enforceUserRepoQuota(req.user._id);

    const repoInfo = await fetchGitHubApi(`https://api.github.com/repos/${owner}/${repo}`);
    if (repoInfo.private === true) {
      return res.status(403).json({
        message: 'Private repositories are not supported. Only public GitHub repositories can be imported.',
      });
    }

    const branch = repoInfo.default_branch || 'main';

    const treeData = await fetchGitHubApi(
      `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`
    );

    const fileNodes = (treeData.tree || []).filter((node) => {
      if (node.type !== 'blob') return false;
      if (typeof node.size === 'number' && node.size > UPLOAD_LIMITS.MAX_FILE_BYTES) {
        return false;
      }
      try {
        const safePath = validateRelativeFilePath(node.path);
        return !isSensitiveOrExcludedFile(safePath);
      } catch {
        return false;
      }
    });

    const filesToImport = fileNodes.slice(0, 50);
    const importedFiles = [];
    const GITHUB_FETCH_CONCURRENCY = 6;
    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < filesToImport.length) {
        const currentIndex = nextIndex++;
        const fileNode = filesToImport[currentIndex];
        try {
          const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${fileNode.path}`;
          const contentRes = await fetchWithTimeout(rawUrl, {
            headers: { 'User-Agent': 'AI-Codebase-Assistant-App' },
          });

          let content = '';
          if (contentRes.ok) {
            content = await contentRes.text();
          }

          if (
            Buffer.byteLength(content, 'utf8') > UPLOAD_LIMITS.MAX_FILE_BYTES ||
            isBinaryContent(content)
          ) {
            continue;
          }

          importedFiles.push({
            name: fileNode.path.split('/').pop(),
            path: fileNode.path,
            content,
            language: getLanguageFromExtension(fileNode.path),
          });
        } catch (err) {
          console.error(`Failed to fetch file contents for ${fileNode.path}:`, err.message);
        }
      }
    };

    await Promise.all(
      Array.from(
        { length: Math.min(GITHUB_FETCH_CONCURRENCY, filesToImport.length) },
        () => worker()
      )
    );

    if (importedFiles.length === 0) {
      return res.status(400).json({ message: 'No valid text files found in the repository' });
    }

    const repository = await Repository.create({
      name,
      description: description || repoInfo.description || `Imported from ${githubUrl}`,
      owner: req.user._id,
      source: 'github',
      githubUrl,
      indexingStatus: 'pending',
      files: [],
    });

    const { fileCount, totalSizeBytes } = await saveRepositoryFiles(
      repository._id,
      req.user._id,
      importedFiles
    );
    await Repository.findByIdAndUpdate(repository._id, { fileCount, totalSizeBytes });

    triggerBackgroundIndexing(repository, importedFiles);

    return res.status(201).json({
      _id: repository._id,
      name: repository.name,
      description: repository.description,
      source: repository.source,
      githubUrl: repository.githubUrl,
      fileCount,
      indexingStatus: 'pending',
    });
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({ message: error.message });
  }
});

// Multer config for memory-buffered single file upload with strict size limit
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: UPLOAD_LIMITS.MAX_ZIP_BYTES,
    files: 1,
  },
});

const handleZipUploadMiddleware = (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          message: `ZIP file exceeds maximum allowed size (${UPLOAD_LIMITS.MAX_ZIP_BYTES} bytes)`,
        });
      }
      return res.status(400).json({ message: `Upload error: ${err.message}` });
    }
    if (err) {
      return res.status(400).json({ message: err.message });
    }
    return next();
  });
};

// @desc    Upload repository via ZIP file
// @route   POST /api/repositories/upload-zip
// @access  Private
router.post('/upload-zip', protect, uploadLimiter, handleZipUploadMiddleware, async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({ message: 'Repository name is required' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'Please upload a ZIP file' });
    }

    await enforceUserRepoQuota(req.user._id);

    const zip = new AdmZip(req.file.buffer);
    const processedFiles = extractSafeZipFiles(zip, getLanguageFromExtension);

    if (processedFiles.length === 0) {
      return res.status(400).json({ message: 'No valid text/code files found in the ZIP archive' });
    }

    const repository = await Repository.create({
      name,
      description: description || 'ZIP Upload',
      owner: req.user._id,
      source: 'upload',
      indexingStatus: 'pending',
      files: [],
    });

    try {
      const { fileCount, totalSizeBytes } = await saveRepositoryFiles(
        repository._id,
        req.user._id,
        processedFiles
      );
      await Repository.findByIdAndUpdate(repository._id, { fileCount, totalSizeBytes });

      triggerBackgroundIndexing(repository, processedFiles);

      return res.status(201).json({
        _id: repository._id,
        name: repository.name,
        description: repository.description,
        source: repository.source,
        fileCount,
        indexingStatus: 'pending',
      });
    } catch (saveErr) {
      await Repository.deleteOne({ _id: repository._id }).catch(() => {});
      await deleteRepositoryWorkspace(repository._id, req.user._id).catch(() => {});
      throw saveErr;
    }
  } catch (error) {
    console.error('ZIP processing error:', error);
    const status = error.statusCode || 500;
    return res.status(status).json({ message: `ZIP Processing Failed: ${error.message}` });
  }
});

// @desc    Delete repository and all associated files, vectors, and chat sessions
// @route   DELETE /api/repositories/:id
// @access  Private (Owner only)
router.delete('/:id', protect, authorizeRepoOwner('id'), async (req, res) => {
  try {
    const repository = req.repository;
    const repoId = repository._id;
    const ownerId = req.user._id;

    await Promise.all([
      Repository.deleteOne({ _id: repoId }),
      deleteRepositoryWorkspace(repoId, ownerId),
      deleteRepoChunks(repoId, ownerId),
      ChatSession.deleteMany({ repository: repoId, user: ownerId }),
    ]);

    return res.json({
      success: true,
      message: 'Repository deleted successfully',
    });
  } catch (error) {
    console.error('[Repository Delete Error]:', error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// @desc    Generate workflow visualization data
// @route   GET /api/repositories/:id/workflow
// @access  Private (Owner only)
router.get('/:id/workflow', protect, authorizeRepoOwner('id'), async (req, res) => {
  try {
    const files = await getRepositoryFiles(req.repository);
    const workflow = generateWorkflow(files);
    return res.json(workflow);
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      message: error.message,
    });
  }
});

export default router;
