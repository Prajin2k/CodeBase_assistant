import React, { memo, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const REMARK_PLUGINS = [remarkGfm];

const parseRetrievalHeader = (rawText = '') => {
  const match = rawText.match(
    /^###\s*(?:🌐|🔎)?\s*Context-Aware Retrieval \((Semantic RAG|Keyword Fallback)\)\s*\n(?:Retrieved context from:\s*([^\n]+)\n+)?([\s\S]*)$/
  );
  if (!match) {
    return { retrieval: null, body: rawText };
  }

  const mode = match[1];
  const rawCitations = match[2] || '';
  const files = rawCitations
    .split(',')
    .map((s) => s.replace(/`/g, '').trim())
    .filter(Boolean);

  return {
    retrieval: { mode, files },
    body: (match[3] || '').trimStart(),
  };
};

const CodeBlock = memo(({ language, codeText }) => {
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard unavailable
    }
  };

  return (
    <>
      <div className="ai-codeblock my-2">
        <div className="ai-codeblock-header">
          <span className="ai-codeblock-lang">{language || 'code'}</span>
          <div className="d-flex align-items-center gap-1">
            <button
              type="button"
              onClick={() => setWrapped((w) => !w)}
              className={`ai-codeblock-btn ${wrapped ? 'active' : ''}`}
              title="Toggle word wrap"
            >
              {wrapped ? 'No Wrap' : 'Wrap'}
            </button>
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="ai-codeblock-btn"
              title="Expand code preview"
            >
              <i className="bi bi-arrows-angle-expand"></i>
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="ai-codeblock-btn"
              title="Copy code"
            >
              <i className={`bi ${copied ? 'bi-check2' : 'bi-clipboard'} me-1`}></i>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
        <pre className={`ai-codeblock-pre ${wrapped ? 'ai-codeblock-wrap' : ''}`}>
          <code>{codeText}</code>
        </pre>
      </div>

      {expanded && (
        <div className="dashboard-modal-backdrop" onClick={() => setExpanded(false)}>
          <div
            className="glass-panel p-3 p-md-4 w-100"
            style={{ maxWidth: '900px', maxHeight: '85dvh', display: 'flex', flexDirection: 'column', borderRadius: '16px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="d-flex justify-content-between align-items-center mb-3">
              <span className="text-white fw-semibold font-monospace small">{language || 'code'}</span>
              <div className="d-flex gap-2">
                <button type="button" onClick={handleCopy} className="btn btn-sm btn-secondary-outline">
                  {copied ? 'Copied' : 'Copy Code'}
                </button>
                <button type="button" onClick={() => setExpanded(false)} className="btn btn-sm btn-danger">
                  Close
                </button>
              </div>
            </div>
            <pre className="ai-codeblock-pre flex-grow-1 overflow-auto rounded p-3 m-0" style={{ background: '#090d16' }}>
              <code>{codeText}</code>
            </pre>
          </div>
        </div>
      )}
    </>
  );
});

CodeBlock.displayName = 'CodeBlock';

const MARKDOWN_COMPONENTS = {
  code({ className, children, ...props }) {
    const match = /language-(\w+)/.exec(className || '');
    const rawCode = String(children).replace(/\n$/, '');
    const isBlock = Boolean(match) || rawCode.includes('\n');
    if (!isBlock) {
      return (
        <code className="ai-inline-code" {...props}>
          {children}
        </code>
      );
    }
    return <CodeBlock language={match ? match[1] : ''} codeText={rawCode} />;
  },
  table({ children }) {
    return (
      <div className="ai-table-scroll">
        <table>{children}</table>
      </div>
    );
  },
};

const ChatMessageContent = memo(({ text, onSelectFile }) => {
  const { retrieval, body } = useMemo(() => parseRetrievalHeader(text), [text]);

  return (
    <div className="ai-markdown-body">
      {retrieval && (
        <details className="retrieval-sources-box mb-2">
          <summary className="retrieval-sources-summary">
            <span
              className={`retrieval-badge ${
                retrieval.mode === 'Semantic RAG' ? 'retrieval-badge-rag' : 'retrieval-badge-kw'
              }`}
            >
              {retrieval.mode}
            </span>
            <span className="text-secondary">
              Retrieved context — {retrieval.files.length} source{retrieval.files.length === 1 ? '' : 's'}
            </span>
          </summary>
          {retrieval.files.length > 0 && (
            <ul className="retrieval-sources-list">
              {retrieval.files.map((filePath) => (
                <li key={filePath}>
                  {onSelectFile ? (
                    <button
                      type="button"
                      className="retrieval-file-link"
                      onClick={() => onSelectFile(filePath)}
                    >
                      <i className="bi bi-file-earmark-code me-1"></i>
                      {filePath}
                    </button>
                  ) : (
                    <code>{filePath}</code>
                  )}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}

      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
});

ChatMessageContent.displayName = 'ChatMessageContent';

export default ChatMessageContent;
