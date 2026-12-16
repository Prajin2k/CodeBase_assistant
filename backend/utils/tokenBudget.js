/**
 * Centralized Token Budget Manager for Groq LLM requests.
 * Balances model context windows, provider TPM limits, safety margins,
 * conversation history trimming, and dynamic RAG context allocation.
 */

export const MODEL_LIMITS = {
  'openai/gpt-oss-20b': {
    contextWindow: 131072,
    tpmLimit: 8000,
    defaultMaxOutputTokens: 1200,
  },
  'openai/gpt-oss-120b': {
    contextWindow: 131072,
    tpmLimit: 8000,
    defaultMaxOutputTokens: 1400,
  },
  'llama-3.1-8b-instant': {
    contextWindow: 131072,
    tpmLimit: 6000,
    defaultMaxOutputTokens: 1000,
  },
  'llama-3.3-70b-versatile': {
    contextWindow: 131072,
    tpmLimit: 12000,
    defaultMaxOutputTokens: 1400,
  },
};

export const getModelLimits = (model) => {
  const base = MODEL_LIMITS[model] || {
    contextWindow: 32768,
    tpmLimit: 8000,
    defaultMaxOutputTokens: 1200,
  };

  const envTpm = Number(process.env.GROQ_TPM_LIMIT);
  const envMaxOut = Number(process.env.GROQ_MAX_OUTPUT_TOKENS);

  return {
    contextWindow: base.contextWindow,
    tpmLimit: Number.isFinite(envTpm) && envTpm > 0 ? envTpm : base.tpmLimit,
    defaultMaxOutputTokens:
      Number.isFinite(envMaxOut) && envMaxOut > 0
        ? envMaxOut
        : base.defaultMaxOutputTokens,
  };
};

/**
 * Conservative BPE-aware token estimator.
 * Code contains dense symbols/newlines that tokenize at fewer chars/token than prose,
 * so we combine character count, word count, and punctuation/newline density.
 */
export const estimateTokens = (text) => {
  if (!text || typeof text !== 'string') return 0;
  const len = text.length;
  if (len === 0) return 0;

  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const codeSymbols = (text.match(/[{}()[\].,:;=<>/\\|&+\-*?!`"'~@#$\n]/g) || []).length;

  const charBased = Math.ceil(len / 3.2);
  const structural = Math.ceil(words * 1.3 + codeSymbols * 0.45);
  return Math.max(charBased, structural);
};

export const estimateMessagesTokens = (messages = []) => {
  if (!Array.isArray(messages) || messages.length === 0) return 0;
  // ~4 base framing tokens + ~6 tokens per message header/role overhead
  return (
    4 +
    messages.reduce(
      (sum, msg) => sum + 6 + estimateTokens(typeof msg?.content === 'string' ? msg.content : ''),
      0
    )
  );
};

/**
 * Truncates text cleanly to stay within a target token budget.
 */
export const truncateToTokens = (text, maxTokens, suffix = '\n... [truncated to fit token budget]') => {
  if (!text || maxTokens <= 0) return '';
  if (estimateTokens(text) <= maxTokens) return text;

  const suffixTokens = estimateTokens(suffix);
  const targetTokens = Math.max(10, maxTokens - suffixTokens);

  // Binary search on character index for accurate, fast truncation
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (estimateTokens(text.slice(0, mid)) <= targetTokens) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  let cut = text.slice(0, low);
  const lastNewline = cut.lastIndexOf('\n');
  if (lastNewline > low * 0.7) {
    cut = cut.slice(0, lastNewline);
  }
  return `${cut}${suffix}`;
};

/**
 * Strips heavy retrieval banners / old context dumps from stored chat history
 * before resending previous turns to the LLM.
 */
const sanitizeHistoryText = (text) => {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/^###\s*(?:🌐|🔎)?\s*Context-Aware Retrieval[^\n]*\n(?:Retrieved context from:[^\n]*\n+)?/i, '')
    .replace(/<details[\s\S]*?<\/details>\s*/gi, '')
    .replace(/--- BEGIN UNTRUSTED REPOSITORY FILE ---[\s\S]*?--- END UNTRUSTED REPOSITORY FILE ---/g, '')
    .trim();
};

/**
 * Trims conversation history from newest to oldest within the history token budget.
 */
export const trimHistoryToBudget = (storedMessages = [], maxHistoryTokens = 650) => {
  if (!Array.isArray(storedMessages) || storedMessages.length === 0 || maxHistoryTokens <= 0) {
    return [];
  }

  const selected = [];
  let usedTokens = 0;

  for (let i = storedMessages.length - 1; i >= 0; i--) {
    const msg = storedMessages[i];
    if (!msg || !msg.text) continue;
    const role = msg.sender === 'assistant' ? 'assistant' : 'user';
    const cleaned = sanitizeHistoryText(msg.text);
    if (!cleaned || cleaned.startsWith('⚠️')) continue;

    const perMsgCap = Math.min(280, Math.floor(maxHistoryTokens * 0.55));
    const bounded = truncateToTokens(cleaned, perMsgCap, '...');
    const cost = 6 + estimateTokens(bounded);

    if (usedTokens + cost > maxHistoryTokens) {
      break;
    }
    selected.unshift({ role, content: bounded });
    usedTokens += cost;
  }

  return selected;
};

/**
 * Computes dynamic token budgets for a single Groq request.
 */
export const allocateRequestBudget = ({
  model,
  systemPrompt = '',
  userMessage = '',
  maxOutputTokens,
  contextScale = 1,
}) => {
  const limits = getModelLimits(model);
  const safetyMargin = Number(process.env.GROQ_SAFETY_MARGIN_TOKENS) || 750;
  const effectiveCeiling = Math.max(
    2000,
    Math.min(limits.contextWindow, limits.tpmLimit) - safetyMargin
  );

  const reservedOutputTokens = Math.min(
    maxOutputTokens || limits.defaultMaxOutputTokens,
    Math.max(600, Math.floor(effectiveCeiling * 0.2))
  );

  const inputCeiling = Math.max(1200, effectiveCeiling - reservedOutputTokens);
  const systemTokens = Math.min(900, estimateTokens(systemPrompt) + 12);
  const userTokens = Math.min(600, estimateTokens(userMessage) + 40);

  const remainingForContextAndHistory = Math.max(
    600,
    inputCeiling - systemTokens - userTokens
  );

  const historyBudget = Math.min(
    750,
    Math.floor(remainingForContextAndHistory * 0.18 * contextScale)
  );
  const rawContextBudget = remainingForContextAndHistory - historyBudget;
  const contextBudget = Math.max(
    400,
    Math.floor(Math.min(3600, rawContextBudget) * contextScale)
  );

  return {
    modelLimits: limits,
    effectiveCeiling,
    reservedOutputTokens,
    inputCeiling,
    systemBudget: systemTokens,
    userBudget: userTokens,
    historyBudget,
    contextBudget,
  };
};
