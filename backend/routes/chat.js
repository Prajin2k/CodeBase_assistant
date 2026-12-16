import express from 'express';
import Repository from '../models/Repository.js';
import ChatSession from '../models/ChatSession.js';
import { protect, authorizeRepoOwner } from '../middleware/auth.js';
import { aiChatLimiter } from '../middleware/rateLimiter.js';
import { analyzeDependencies } from '../services/dependencyService.js';
import { recommendFiles } from '../services/recommendationService.js';
import { analyzePerformance } from '../services/performanceService.js';
import { generateWorkflow } from '../services/workflowService.js';
import {
  analyzeProjectHealth
} from '../services/projectHealthService.js';
import askGroq, { streamGroq, getGroqModels } from '../utils/aiService.js';
import { allocateRequestBudget } from '../utils/tokenBudget.js';
import buildRepositoryContext from '../utils/contextBuilder.js';
import { retrieveRelevantContext, reindexFileRAG } from '../rag/ragPipeline.js';
import {
  getRepositoryFiles,
  readWorkspaceFile,
  writeWorkspaceFile
} from '../utils/workspaceManager.js';
const router = express.Router();

let activeAiStreams = 0;
const MAX_CONCURRENT_AI_STREAMS = Number(process.env.MAX_CONCURRENT_AI_STREAMS) || 5;

const setSseHeaders = (res) => {
  if (!res.headersSent) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
  }
};

const sendSsePayload = (res, payload) => {
  setSseHeaders(res);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
  res.write('data: [DONE]\n\n');
  return res.end();
};
// @desc    Get chat history for a repository
// @route   GET /api/chat/:repoId
// @access  Private (Owner only)
router.get('/:repoId', protect, authorizeRepoOwner('repoId'), async (req, res) => {
  const { repoId } = req.params;

  try {
    let chatSession = await ChatSession.findOne({ repository: repoId, user: req.user._id });
    if (!chatSession) {
      chatSession = await ChatSession.create({
        repository: repoId,
        user: req.user._id,
        messages: [],
      });
    }
    return res.json(chatSession);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

// @desc    Submit message & get AI response (streaming)
// @route   POST /api/chat/:repoId
// @access  Private (Owner only)
router.post('/:repoId', protect, aiChatLimiter, authorizeRepoOwner('repoId'), async (req, res) => {
  const { repoId } = req.params;
  const {
  message,
  agentMode,
  activeFile
} = req.body;

  try {
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ message: 'Message content is required' });
    }
    if (activeAiStreams >= MAX_CONCURRENT_AI_STREAMS) {
      return res.status(503).json({
        message: 'Server is currently handling too many AI requests. Please retry in a moment.',
      });
    }
    activeAiStreams++;
    const repoFiles = await getRepositoryFiles(req.repository);
    const repository = {
      ...(req.repository.toObject ? req.repository.toObject() : req.repository),
      files: repoFiles,
    };

    let chatSession = await ChatSession.findOne({ repository: repoId, user: req.user._id });
    if (!chatSession) {
      chatSession = await ChatSession.create({
        repository: repoId,
        user: req.user._id,
        messages: [],
      });
    }
 const lowerMessage = message.toLowerCase();

const simpleQueries = [
  'overview',
  'what is this',
  'how does this work',
  'what this project does',
  'explain this project',
  'about this project',
  'summarize project'
];
const isSimpleQuery = simpleQueries.some(
  q => lowerMessage.includes(q)
);
    const isFileAnalysis =
  lowerMessage.includes('analyze') ||
  lowerMessage.includes('explain file') ||
  lowerMessage.includes('.jsx') ||
  lowerMessage.includes('.js') ||
  lowerMessage.includes('.css') ||
  lowerMessage.includes('.py');
    const isCodeGeneration =
  lowerMessage.includes('generate') ||
  lowerMessage.includes('create') ||
  lowerMessage.includes('build') ||
  lowerMessage.includes('write code') ||
      lowerMessage.includes('make component');
    const isCodeEdit =
  lowerMessage.includes('improve') ||
  lowerMessage.includes('modify') ||
  lowerMessage.includes('update') ||
  lowerMessage.includes('fix') ||
  lowerMessage.includes('refactor') ||
      lowerMessage.includes('convert');
    const workflowKeywords = [
  'workflow',
  'architecture',
  'diagram',
  'visualize',
  'visualization',
  'flowchart',
  'system design',
  'dependency graph',
  'graph',
  'project structure',
  'code structure',
  'repository structure',
  'frontend backend flow',
  'visual flow',
      'architecture flow',
    'show structure',
  'show architecture',
  'show workflow',
  'visual representation',
  'visual view',
  'draw architecture',
  'repository graph',
  'system flow',
  'application flow',
  'visual map'
];
const recommendationKeywords = [
  'where is',
  'find',
  'locate',
  'search for',
  'which file',
  'show related files'
];

const isRecommendationRequest =
  recommendationKeywords.some(keyword =>
    lowerMessage.includes(keyword)
  );
const isWorkflowRequest =
  workflowKeywords.some(keyword =>
    lowerMessage.includes(keyword)
  ) &&
  !lowerMessage.includes('algorithm') &&
  !lowerMessage.includes('data structure');
    if (isWorkflowRequest) {

  const workflowData = generateWorkflow(
    repository.files || []
  );
const architectureExplanation = `
This repository follows a structured architecture
with frontend, backend, database, and AI modules.
The workflow visualization shows how components
interact across the system.
`;
  res.setHeader(
    'Content-Type',
    'text/event-stream'
  );

  res.setHeader(
    'Cache-Control',
    'no-cache'
  );

  res.setHeader(
    'Connection',
    'keep-alive'
  );

  res.write(
    `data: ${JSON.stringify({
      workflow: workflowData
    })}\n\n`
  );

res.write(
  `data: ${JSON.stringify({
    chunk: architectureExplanation
  })}\n\n`
);

  res.write('data: [DONE]\n\n');

  return res.end();
    }
    const healthKeywords = [
  'project health',
  'health analysis',
  'analyze project',
  'code quality',
  'project quality',
  'scan project',
  'analyze repository',
  'performance issues',
  'security issues',
  'optimize project',
  'code smells'
];

const isHealthAnalysis =
  healthKeywords.some(keyword =>
    lowerMessage.includes(keyword)
  );
    if (isHealthAnalysis) {

  const analysis =
    analyzeProjectHealth(
      repository
    );

  const response = `

# 🧠 Project Health Report

## Overall Score
${analysis.score}/100

## Status
${analysis.healthStatus}

## Repository Stats
- Total Files: ${analysis.totalFiles}

## ⚠️ Issues Detected

${analysis.issues.length
  ? analysis.issues
      .map(issue => `- ${issue}`)
      .join('\n')
  : 'No major issues detected.'
}

## ✅ Recommendations

${analysis.recommendations.length
  ? analysis.recommendations
      .map(rec => `- ${rec}`)
      .join('\n')
  : 'Project structure looks good.'
}

`;

  res.setHeader(
    'Content-Type',
    'text/event-stream'
  );

  res.setHeader(
    'Cache-Control',
    'no-cache'
  );

  res.setHeader(
    'Connection',
    'keep-alive'
  );

  res.write(
    `data: ${JSON.stringify({
      chunk: response
    })}\n\n`
  );

  res.write('data: [DONE]\n\n');

  return res.end();
    }
    if (isRecommendationRequest) {

  const recommendations =
    recommendFiles(
      repository,
      message
    );

  const response = `

# 🧠 Recommended Files

${recommendations.length
  ? recommendations
      .map(file => `
- 📄 ${file.path}
  (${file.language})
`)
      .join('\n')
  : 'No related files found.'
}

`;

  res.setHeader(
    'Content-Type',
    'text/event-stream'
  );

  res.setHeader(
    'Cache-Control',
    'no-cache'
  );

  res.setHeader(
    'Connection',
    'keep-alive'
  );

  res.write(
    `data: ${JSON.stringify({
      chunk: response,
      recommendations
    })}\n\n`
  );

  res.write('data: [DONE]\n\n');

  return res.end();
}
const performanceKeywords = [
  'optimize performance',
  'performance issues',
  'performance analysis',
  'performance bottleneck',
  'optimize project',
  'speed improvements',
  'improve performance',
  'performance optimization'
];

const isPerformanceAnalysis =
  performanceKeywords.some(keyword =>
    lowerMessage.includes(keyword)
  );
    if (isPerformanceAnalysis) {

  const analysis =
    analyzePerformance(
      repository
    );

  const response = `

# ⚡ Performance Optimization Report

## ⚠️ Issues Detected

${analysis.issues.length
  ? analysis.issues
      .map(issue => `- ${issue}`)
      .join('\n')
  : 'No major performance issues detected.'
}

## 🚀 Optimization Suggestions

${analysis.optimizations.length
  ? analysis.optimizations
      .map(opt => `- ${opt}`)
      .join('\n')
  : 'Project performance looks good.'
}

`;

  res.setHeader(
    'Content-Type',
    'text/event-stream'
  );

  res.setHeader(
    'Cache-Control',
    'no-cache'
  );

  res.setHeader(
    'Connection',
    'keep-alive'
  );

  res.write(
    `data: ${JSON.stringify({
      chunk: response
    })}\n\n`
  );

  res.write('data: [DONE]\n\n');

  return res.end();
}
const dependencyKeywords = [
  'analyze dependencies',
  'dependency analysis',
  'unused packages',
  'npm packages',
  'package analysis',
  'bundle size',
  'dependency issues',
  'libraries used'
];

const isDependencyAnalysis =
  dependencyKeywords.some(keyword =>
    lowerMessage.includes(keyword)
  );
    if (isDependencyAnalysis) {

  const analysis =
    analyzeDependencies(
      repository
    );

  const response = `

# 📦 Dependency Analysis Report

## Total Dependencies
${analysis.totalDependencies || 0}

## ⚠️ Issues Detected

${analysis.issues.length
  ? analysis.issues
      .map(issue => `- ${issue}`)
      .join('\n')
  : 'No dependency issues found.'
}

## ✅ Recommendations

${analysis.recommendations.length
  ? analysis.recommendations
      .map(rec => `- ${rec}`)
      .join('\n')
  : 'Dependencies look optimized.'
}

`;

  res.setHeader(
    'Content-Type',
    'text/event-stream'
  );

  res.setHeader(
    'Cache-Control',
    'no-cache'
  );

  res.setHeader(
    'Connection',
    'keep-alive'
  );

  res.write(
    `data: ${JSON.stringify({
      chunk: response
    })}\n\n`
  );

  res.write('data: [DONE]\n\n');

  return res.end();
    }
    if (isFileAnalysis) {

  let targetFile = null;

  // Try matching filename from repository
  targetFile = (repository.files || []).find(file =>
    file?.name && lowerMessage.includes(file.name.toLowerCase())
  );

  // fallback active file
  if (!targetFile && activeFile) {
    targetFile = activeFile;
  }

  if (targetFile) {
    const priorHistory = chatSession.messages.slice(-10);
    chatSession.messages.push({ sender: 'user', text: message });
    await chatSession.save();

    const aiResponse =
      await askGroq({
        message: `Analyze this file naturally like a senior software engineer.

Explain:
- what the file does
- how it works internally
- important logic
- data flow
- component interactions
- important functions/hooks
- architectural purpose

FILE NAME: ${targetFile.name}
FILE PATH: ${targetFile.path}`,
        context: `FILE: ${targetFile.path}\nLANGUAGE: ${targetFile.language || 'text'}\n${targetFile.content || ''}`,
        agentMode,
        historyMessages: priorHistory
      });

    chatSession.messages.push({
      sender: 'assistant',
      text: aiResponse
    });

    await chatSession.save();

    return sendSsePayload(res, { chunk: aiResponse });
  }
}
if (isSimpleQuery) {

  const priorHistory = chatSession.messages.slice(-10);
  chatSession.messages.push({
    sender: 'user',
    text: message
  });

  await chatSession.save();

  const { context } =
    buildRepositoryContext(
      repository,
      message,
      { maxContextTokens: 2400 }
    );

  const aiResponse =
    await askGroq({
      message,
      context,
      agentMode,
      historyMessages: priorHistory
    });

  chatSession.messages.push({
    sender: 'assistant',
    text: aiResponse
  });

  await chatSession.save();

  res.setHeader(
    'Content-Type',
    'text/event-stream'
  );

  res.setHeader(
    'Cache-Control',
    'no-cache'
  );

  res.setHeader(
    'Connection',
    'keep-alive'
  );

  res.write(
    `data: ${JSON.stringify({
      chunk: aiResponse
    })}\n\n`
  );

  res.write('data: [DONE]\n\n');

  return res.end();
}
    if (isCodeEdit && activeFile) {
  chatSession.messages.push({ sender: 'user', text: message });
  await chatSession.save();

  const aiResponse =
    await askGroq({
      message: `
Modify this file.

USER REQUEST:
${message}

FILE PATH:
${activeFile.path}

CURRENT CODE:
${activeFile.content}
`,
      context: '',
      agentMode: 'generator'
    });

  chatSession.messages.push({
    sender: 'assistant',
    text: aiResponse
  });

  await chatSession.save();

  return sendSsePayload(res, { chunk: aiResponse });
}
    if (isCodeGeneration) {

  const priorHistory = chatSession.messages.slice(-10);
  chatSession.messages.push({
    sender: 'user',
    text: message
  });

  await chatSession.save();

  const { context } =
    buildRepositoryContext(
      repository,
      message,
      { maxContextTokens: 2400 }
    );

  const aiResponse =
    await askGroq({
      message,
      context,
      agentMode: 'generator',
      historyMessages: priorHistory
    });

  chatSession.messages.push({
    sender: 'assistant',
    text: aiResponse
  });

  await chatSession.save();

  res.setHeader(
    'Content-Type',
    'text/event-stream'
  );

  res.write(
    `data: ${JSON.stringify({
      chunk: aiResponse
    })}\n\n`
  );

  res.write('data: [DONE]\n\n');

  return res.end();
    }

    // Save user message
    chatSession.messages.push({ sender: 'user', text: message });
    await chatSession.save();

    // Set SSE streaming headers (proxy-safe for Render/Cloudflare/Nginx)
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const { chatModel } = getGroqModels();
    const preflightBudget = allocateRequestBudget({
      model: chatModel,
      userMessage: message,
    });
    const priorHistory = chatSession.messages.slice(-13, -1);

    const retrieval = await retrieveRelevantContext(repository, repoFiles, message, {
      maxContextTokens: preflightBudget.contextBudget,
    });

    const headerBanner =
      retrieval.mode === 'semantic_rag'
        ? '### 🌐 Context-Aware Retrieval (Semantic RAG)\n'
        : '### 🔎 Context-Aware Retrieval (Keyword Fallback)\n';

    const citationLine =
      retrieval.citations && retrieval.citations.length > 0
        ? `Retrieved context from: ${retrieval.citations.map((c) => `\`${c}\``).join(', ')}\n\n`
        : '';

    const introChunk = `${headerBanner}${citationLine}`;
    let completeResponse = introChunk;

    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ chunk: introChunk })}\n\n`);
    }

    const streamedText = await streamGroq({
      message,
      context: retrieval.context,
      agentMode: agentMode || 'developer',
      model: chatModel,
      historyMessages: priorHistory,
      signal: abortController.signal,
      onChunk: (token) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ chunk: token })}\n\n`);
        }
      },
    });

    completeResponse += streamedText;

    if (!res.writableEnded) {
      res.write('data: [DONE]\n\n');
      res.end();
    }

    if (completeResponse.trim()) {
      chatSession.messages.push({
        sender: 'assistant',
        text: completeResponse,
      });
      await chatSession.save();
    }

  } catch (error) {
    console.error('Streaming error:', error);
    const safeErrorMessage =
      error?.userMessage ||
      'The AI service is temporarily unable to process this request. Please try a more specific question or try again shortly.';
    try {
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ chunk: `\n\n⚠️ **Error:** ${safeErrorMessage}` })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      } else {
        return res.status(error?.statusCode || 500).json({ message: safeErrorMessage });
      }
    } catch (e) {
      if (!res.headersSent) {
        return res.status(500).json({ message: safeErrorMessage });
      }
    }
  } finally {
    activeAiStreams = Math.max(0, activeAiStreams - 1);
  }
});
router.post(
  '/:repoId/file',
  protect,
  authorizeRepoOwner('repoId'),
  async (req, res) => {
    try {
      const { repoId } = req.params;
      const { path: filePath, content } = req.body;

      const updatedFile = await writeWorkspaceFile(
        repoId,
        req.user._id,
        filePath,
        content
      );

      // Update embeddings for this file in the background without blocking editor save
      if (process.env.NODE_ENV !== 'test') {
        setImmediate(async () => {
          try {
            await reindexFileRAG(req.repository, updatedFile);
          } catch (err) {
            console.warn(`[File Reindex Warning] repo=${repoId}:`, err.message);
          }
        });
      }

      res.json({
        success: true,
        message: 'File updated'
      });

    } catch (error) {
      const status = /invalid|malformed|absolute|traversal|escape|symbolic|sensitive|exceeds/i.test(error.message)
        ? 400
        : 500;
      res.status(status).json({
        success: false,
        message: error.message
      });
    }
  }
);
router.get(
  '/:repoId/file',
  protect,
  authorizeRepoOwner('repoId'),
  async (req, res) => {
    try {
      const { repoId } = req.params;
      const { path: filePath } = req.query;

      const content = await readWorkspaceFile(
        repoId,
        req.user._id,
        filePath
      );

      res.json({
        success: true,
        content
      });

    } catch (error) {
      const status = error.message === 'File not found'
        ? 404
        : /invalid|malformed|absolute|traversal|escape|symbolic/i.test(error.message)
          ? 400
          : 500;
      res.status(status).json({
        success: false,
        message: error.message
      });
    }
  }
);
export default router;
