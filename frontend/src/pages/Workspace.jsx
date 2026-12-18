import React, { Suspense, lazy, useState, useEffect, useRef, useMemo, useDeferredValue, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../config/api';
import toast from 'react-hot-toast';
import Navbar from '../components/Navbar';
import BrandLogo from '../components/BrandLogo';

const Editor = lazy(() => import('@monaco-editor/react'));
const WorkflowDiagram = lazy(() => import('../components/WorkflowDiagram'));
const ChatMessageContent = lazy(() => import('../components/ChatMessageContent'));

const WORKSPACE_PREFS_KEY = 'repodecode.workspace.prefs.v1';
const DEFAULT_PREFS = {
  explorerPct: 18,
  editorPct: 47,
  chatPct: 35,
  arrangement: 'explorer-editor-ai', // 'explorer-editor-ai' | 'explorer-ai-editor'
  leftCollapsed: false,
  chatCollapsed: false,
  editorCollapsed: false,
  maximizedPanel: null, // null | 'editor' | 'chat'
  editorFontSize: 14,
  editorWordWrap: 'on',
  chatFontSize: 15,
};

const loadWorkspacePrefs = () => {
  try {
    const raw = localStorage.getItem(WORKSPACE_PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      explorerPct: Number.isFinite(parsed.explorerPct) ? Math.min(35, Math.max(12, parsed.explorerPct)) : DEFAULT_PREFS.explorerPct,
      editorPct: Number.isFinite(parsed.editorPct) ? Math.min(75, Math.max(25, parsed.editorPct)) : DEFAULT_PREFS.editorPct,
      chatPct: Number.isFinite(parsed.chatPct) ? Math.min(70, Math.max(20, parsed.chatPct)) : DEFAULT_PREFS.chatPct,
      chatFontSize: [13, 15, 17].includes(parsed.chatFontSize) ? parsed.chatFontSize : DEFAULT_PREFS.chatFontSize,
      editorFontSize: Number.isFinite(parsed.editorFontSize) ? Math.min(20, Math.max(12, parsed.editorFontSize)) : DEFAULT_PREFS.editorFontSize,
      arrangement: parsed.arrangement === 'explorer-ai-editor' ? 'explorer-ai-editor' : 'explorer-editor-ai',
    };
  } catch {
    return DEFAULT_PREFS;
  }
};

const Workspace = () => {
  const [workflowData, setWorkflowData] =
    useState(null);
  const [showWorkflow, setShowWorkflow] =
    useState(false);
  const { repoId } = useParams();
  const { getAuthHeaders } = useAuth();
  const navigate = useNavigate();

  // State
  const [repository, setRepository] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  // Layout States (persisted in localStorage)
  const [layoutPrefs, setLayoutPrefs] = useState(loadWorkspacePrefs);
  const [draggingHandle, setDraggingHandle] = useState(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [mobileTab, setMobileTab] = useState('editor'); // 'files' | 'chat' | 'editor' for <1024px

  const leftPanelCollapsed = layoutPrefs.leftCollapsed || layoutPrefs.maximizedPanel === 'editor' || layoutPrefs.maximizedPanel === 'chat';
  const chatPanelCollapsed = layoutPrefs.chatCollapsed || layoutPrefs.maximizedPanel === 'editor';
  const rightPanelCollapsed = layoutPrefs.editorCollapsed || layoutPrefs.maximizedPanel === 'chat';

  // File explorer states
  const [expandedFolders, setExpandedFolders] = useState({});
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [codeSearchQuery, setCodeSearchQuery] = useState('');
  const [openTabs, setOpenTabs] = useState([]); // Array of file objects
  const [activeFile, setActiveFile] = useState(null); // File object currently open
  const [dirtyFiles, setDirtyFiles] = useState({}); // { [filePath]: editedContent }
  const [savingFile, setSavingFile] = useState(false);

  // Chat states
  const [messages, setMessages] = useState([]);
  const [inputMessage, setInputMessage] = useState('');
  const [agentMode, setAgentMode] = useState('developer'); // 'developer' | 'architect' | 'debugger' | 'optimizer' | 'generator'
  const [chatLoading, setChatLoading] = useState(false);
  
  const messagesEndRef = useRef(null);
  const chatScrollRef = useRef(null);
  const bodyRef = useRef(null);
  const codeAreaRef = useRef(null);
  const editorRef = useRef(null);
  const decorationsRef = useRef([]);
  const chatAbortRef = useRef(null);
  const chatInFlightRef = useRef(false);
  const deferredFileSearch = useDeferredValue(fileSearchQuery);

  useEffect(() => {
    try {
      localStorage.setItem(WORKSPACE_PREFS_KEY, JSON.stringify(layoutPrefs));
    } catch {
      // Ignore storage quota errors
    }
  }, [layoutPrefs]);
  // Load Repository & Chat Details (parallelized + abort-safe + state reset on repo switch)
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    // Reset previous repository state to avoid retaining stale graph/editor/chat memory
    setLoading(true);
    setError('');
    setRepository(null);
    setWorkflowData(null);
    setShowWorkflow(false);
    setOpenTabs([]);
    setActiveFile(null);
    setDirtyFiles({});
    setMessages([]);
    decorationsRef.current = [];
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
    }
    chatInFlightRef.current = false;

    const fetchWorkspaceData = async () => {
      try {
        const [repoRes, chatRes] = await Promise.all([
          apiFetch(`/api/repositories/${repoId}`, {
            headers: getAuthHeaders(),
            signal: controller.signal,
          }),
          apiFetch(`/api/chat/${repoId}`, {
            headers: getAuthHeaders(),
            signal: controller.signal,
          }).catch(() => null),
        ]);

        if (!active) return;

        if (repoRes.status === 404) {
          navigate('/dashboard');
          return;
        }

        if (!repoRes.ok) {
          throw new Error('Failed to load codebase. Check access permissions.');
        }

        const repoData = await repoRes.json();
        if (!active) return;

        setRepository(repoData);

        if (repoData.files && repoData.files.length > 0) {
          const readmeFile = repoData.files.find(f => f.name.toLowerCase() === 'readme.md');
          const defaultFile = readmeFile || repoData.files[0];
          setOpenTabs([defaultFile]);
          setActiveFile(defaultFile);
        }

        if (chatRes && chatRes.ok) {
          const chatData = await chatRes.json();
          if (active) {
            setMessages(chatData.messages || []);
          }
        }
      } catch (err) {
        if (err?.name === 'AbortError' || !active) return;
        setError(err.message || 'Error configuring workspace.');
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    fetchWorkspaceData();

    return () => {
      active = false;
      controller.abort();
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
      }
      editorRef.current = null;
      decorationsRef.current = [];
    };
  }, [repoId]);

  // Fetch workflow lazily only when workflow modal is opened and not yet populated
  useEffect(() => {
    if (!showWorkflow || workflowData || !repoId) return;
    const controller = new AbortController();
    apiFetch(`/api/repositories/${repoId}/workflow`, {
      method: 'GET',
      headers: {
        ...getAuthHeaders(),
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((wf) => {
        if (wf) setWorkflowData(wf);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [showWorkflow, workflowData, repoId]);

  // Recalculate Monaco layout when panels, mobile tabs, or container size change
  useEffect(() => {
    const timer = setTimeout(() => {
      editorRef.current?.layout();
    }, 60);
    return () => clearTimeout(timer);
  }, [mobileTab, layoutPrefs, activeFile]);

  useEffect(() => {
    const el = codeAreaRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      editorRef.current?.layout();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeFile]);

  // Auto Scroll Chat only when user is already near the bottom
  useEffect(() => {
    if (isNearBottom) {
      messagesEndRef.current?.scrollIntoView({ behavior: chatLoading ? 'auto' : 'smooth' });
    }
  }, [messages, chatLoading, isNearBottom]);

  const handleChatScroll = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsNearBottom(distanceFromBottom < 90);
  };

  const scrollToLatest = () => {
    setIsNearBottom(true);
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const getPanelOrderAndSizes = () => {
    const visible = {
      explorer: !leftPanelCollapsed,
      editor: !rightPanelCollapsed,
      chat: !chatPanelCollapsed,
    };
    const raw = {
      explorer: visible.explorer ? layoutPrefs.explorerPct : 0,
      editor: visible.editor ? layoutPrefs.editorPct : 0,
      chat: visible.chat ? layoutPrefs.chatPct : 0,
    };
    const total = raw.explorer + raw.editor + raw.chat || 100;
    return {
      explorerPct: (raw.explorer / total) * 100,
      editorPct: (raw.editor / total) * 100,
      chatPct: (raw.chat / total) * 100,
    };
  };

  const applyPairResize = (leftKey, rightKey, deltaPct) => {
    const containerW = bodyRef.current?.getBoundingClientRect().width || 1200;
    const minPxMap = { explorer: 180, editor: 360, chat: 320 };

    setLayoutPrefs((prev) => {
      const keyMap = { explorer: 'explorerPct', editor: 'editorPct', chat: 'chatPct' };
      const lField = keyMap[leftKey];
      const rField = keyMap[rightKey];
      const totalPair = prev[lField] + prev[rField];
      const minLeftPct = Math.min(totalPair * 0.45, (minPxMap[leftKey] / containerW) * 100);
      const minRightPct = Math.min(totalPair * 0.45, (minPxMap[rightKey] / containerW) * 100);

      let nextLeft = prev[lField] + deltaPct;
      nextLeft = Math.max(minLeftPct, Math.min(totalPair - minRightPct, nextLeft));
      const nextRight = totalPair - nextLeft;

      return {
        ...prev,
        [lField]: Number(nextLeft.toFixed(2)),
        [rField]: Number(nextRight.toFixed(2)),
      };
    });
  };

  const startResize = (leftKey, rightKey, e) => {
    e.preventDefault();
    const startX = e.clientX;
    const containerW = bodyRef.current?.getBoundingClientRect().width || 1200;
    const keyMap = { explorer: 'explorerPct', editor: 'editorPct', chat: 'chatPct' };
    const startLeftPct = layoutPrefs[keyMap[leftKey]];
    const startRightPct = layoutPrefs[keyMap[rightKey]];
    const totalPair = startLeftPct + startRightPct;
    const minPxMap = { explorer: 180, editor: 360, chat: 320 };
    const minLeftPct = Math.min(totalPair * 0.45, (minPxMap[leftKey] / containerW) * 100);
    const minRightPct = Math.min(totalPair * 0.45, (minPxMap[rightKey] / containerW) * 100);

    setDraggingHandle(`${leftKey}-${rightKey}`);

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const deltaPct = (dx / containerW) * 100;
      const clampedLeft = Math.max(minLeftPct, Math.min(totalPair - minRightPct, startLeftPct + deltaPct));
      const nextRight = totalPair - clampedLeft;
      setLayoutPrefs((prev) => ({
        ...prev,
        [keyMap[leftKey]]: Number(clampedLeft.toFixed(2)),
        [keyMap[rightKey]]: Number(nextRight.toFixed(2)),
      }));
    };

    const onUp = () => {
      setDraggingHandle(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleResizerKeyDown = (leftKey, rightKey, e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      applyPairResize(leftKey, rightKey, -2);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      applyPairResize(leftKey, rightKey, 2);
    }
  };
useEffect(() => {
  window.workspaceSelectFile = (path) => {
    if (repository && repository.files) {
      const matchedFile = repository.files.find(
        f => f.path === path
      );

      if (matchedFile) {
        handleOpenFile(matchedFile);
      }
    }
  };

  return () => {
    window.workspaceSelectFile = null;
  };
}, [repository]);
  // Expand folders helper on load
  useEffect(() => {
    if (repository && repository.files) {
      // Auto expand root level folders
      const initialExpands = {};
      repository.files.forEach(file => {
        const parts = file.path.split('/');
        if (parts.length > 1) {
          initialExpands[parts[0]] = true;
        }
      });
      setExpandedFolders(initialExpands);
    }
  }, [repository]);
useEffect(() => {
  if (!editorRef.current) return;

  const editor = editorRef.current;
  const model = editor.getModel();

  if (!model || !codeSearchQuery) {
    decorationsRef.current =
      editor.deltaDecorations(
        decorationsRef.current,
        []
      );

    return;
  }

  const matches = model.findMatches(
    codeSearchQuery,
    true,
    false,
    false,
    null,
    true
  );

  const newDecorations = matches.map(
    (match) => ({
      range: match.range,
      options: {
        inlineClassName: 'searchHighlight',
      },
    })
  );

  decorationsRef.current =
    editor.deltaDecorations(
      decorationsRef.current,
      newDecorations
    );

}, [codeSearchQuery]);
  // Submit User Message with SSE Streaming
  const handleSendMessage = async (e, textOverride = '') => {
    if (e) e.preventDefault();
    const queryText = textOverride || inputMessage;
    if (!queryText.trim() || chatLoading || chatInFlightRef.current) return;

    chatInFlightRef.current = true;
    const controller = new AbortController();
    chatAbortRef.current = controller;

    setInputMessage('');
    setIsNearBottom(true);
    setChatLoading(true);

    // Add user message locally first for instant reaction
    setMessages(prev => [...prev, { sender: 'user', text: queryText, createdAt: new Date() }]);

    try {
      const response = await apiFetch(`/api/chat/${repoId}`, {
        method: 'POST',
        headers: getAuthHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          message: queryText,
          agentMode: agentMode,
          activeFile
        }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.message || `Request failed (${response.status})`);
      }

      // Add a placeholder message for the assistant that we will stream into
      setMessages(prev => [
        ...prev,
        {
          sender: 'assistant',
          text: '',
          createdAt: new Date()
        }
      ]);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let assistantText = '';
      let sseBuffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split('\n');
        sseBuffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6).trim();
            if (dataStr === '[DONE]') {
              break;
            }
            try {
              const parsed = JSON.parse(dataStr);
              if (parsed.workflow) {
                setWorkflowData(parsed.workflow);
                setShowWorkflow(true);
              }
              if (parsed.chunk) {
                assistantText += parsed.chunk;
                setMessages(prev => {
                  const updated = [...prev];
                  if (updated.length > 0 && updated[updated.length - 1].sender === 'assistant') {
                    updated[updated.length - 1] = {
                      ...updated[updated.length - 1],
                      text: assistantText,
                    };
                  }
                  return updated;
                });
              }
            } catch (err) {
              // Ignore malformed SSE chunks
            }
          }
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.error(err);
      setMessages(prev => [
        ...prev,
        { sender: 'assistant', text: `⚠️ **Error:** ${err.message || 'Connection lost. Verify server state.'}`, createdAt: new Date() }
      ]);
    } finally {
      chatInFlightRef.current = false;
      if (chatAbortRef.current === controller) {
        chatAbortRef.current = null;
      }
      setChatLoading(false);
    }
  };

  // Open file helper
  const handleOpenFile = useCallback((file) => {
    setOpenTabs((prev) => (prev.find((t) => t._id === file._id) ? prev : [...prev, file]));
    setActiveFile(file);
    setMobileTab('editor');
  }, []);

  const handleSelectCitationFile = useCallback(
    (filePath) => {
      const matched = repository?.files?.find((f) => f.path === filePath);
      if (matched) handleOpenFile(matched);
    },
    [repository?.files, handleOpenFile]
  );

  // Close file tab helper
  const handleCloseTab = (fileId, e) => {
    e.stopPropagation();
    const updatedTabs = openTabs.filter(t => t._id !== fileId);
    setOpenTabs(updatedTabs);
    if (activeFile && activeFile._id === fileId) {
      setActiveFile(updatedTabs.length > 0 ? updatedTabs[updatedTabs.length - 1] : null);
    }
  };

  // Build File Tree Object dynamically (memoized with deferred search)
  const buildFileTree = (files, searchStr) => {
    const root = { name: 'root', isFolder: true, children: {} };
    const normalizedSearch = searchStr ? searchStr.toLowerCase() : '';

    files.forEach(file => {
      // Filter file explorer files by search query
      if (normalizedSearch && !file.path.toLowerCase().includes(normalizedSearch)) {
        return;
      }

      const parts = file.path.split('/');
      let current = root;

      parts.forEach((part, index) => {
        const isLast = index === parts.length - 1;
        if (isLast) {
          current.children[part] = {
            name: part,
            isFolder: false,
            fileData: file,
          };
        } else {
          if (!current.children[part]) {
            current.children[part] = {
              name: part,
              isFolder: true,
              children: {},
            };
          }
          current = current.children[part];
        }
      });
    });

    return root;
  };

  // Render File Tree Node
  const renderFileTreeNode = (node, path = '') => {
    const currentPath = path ? `${path}/${node.name}` : node.name;
    const isFolderExpanded = expandedFolders[currentPath];

    const toggleFolder = () => {
      setExpandedFolders({
        ...expandedFolders,
        [currentPath]: !isFolderExpanded,
      });
    };

    if (node.isFolder) {
      return (
        <div key={currentPath} className="ms-2">
          <div 
            onClick={toggleFolder} 
            className="file-tree-item fw-semibold d-flex align-items-center"
            style={{ color: '#d1d5db' }}
          >
            <i className={`bi ${isFolderExpanded ? 'bi-chevron-down' : 'bi-chevron-right'} me-1`} style={{ fontSize: '0.75rem' }}></i>
            <i className={`bi ${isFolderExpanded ? 'bi-folder2-open' : 'bi-folder'} text-info me-2`}></i>
            {node.name}
          </div>
          {isFolderExpanded && (
            <div className="border-start ms-2 ps-1" style={{ borderColor: 'rgba(255,255,255,0.05) !important' }}>
              {Object.values(node.children)
                .sort((a, b) => (b.isFolder ? 1 : 0) - (a.isFolder ? 1 : 0) || a.name.localeCompare(b.name))
                .map(child => renderFileTreeNode(child, currentPath))}
            </div>
          )}
        </div>
      );
    } else {
      const isSelected = activeFile && activeFile._id === node.fileData._id;
      
      // Get appropriate icon based on file type
      const getFileIcon = (lang) => {
        switch (lang) {
          case 'javascript':
          case 'typescript':
            return <i className="bi bi-filetype-js text-warning me-2"></i>;
          case 'python':
            return <i className="bi bi-filetype-py text-success me-2"></i>;
          case 'html':
            return <i className="bi bi-filetype-html text-danger me-2"></i>;
          case 'css':
            return <i className="bi bi-filetype-css text-info me-2"></i>;
          case 'json':
            return <i className="bi bi-filetype-json text-info me-2"></i>;
          case 'markdown':
            return <i className="bi bi-markdown-fill text-primary me-2"></i>;
          default:
            return <i className="bi bi-file-earmark-code text-secondary me-2"></i>;
        }
      };

      return (
        <div 
          key={node.fileData._id}
          onClick={() => handleOpenFile(node.fileData)}
          className={`file-tree-item ms-3 ${isSelected ? 'active' : ''}`}
        >
          {getFileIcon(node.fileData.language)}
          <span className="text-truncate">{node.name}</span>
        </div>
      );
    }
  };

  // Copy code to clipboard helper
  const copyToClipboard = () => {
    if (activeFile) {
      const content = dirtyFiles[activeFile.path] ?? activeFile.content ?? '';
      navigator.clipboard.writeText(content);
      toast.success('Code copied to clipboard!');
    }
  };

  // Save edited file persistently to MongoDB
  const handleSaveFile = async () => {
    if (!activeFile || savingFile) return;
    const contentToSave = dirtyFiles[activeFile.path] ?? activeFile.content ?? '';
    setSavingFile(true);
    try {
      const res = await apiFetch(`/api/chat/${repoId}/file`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          path: activeFile.path,
          content: contentToSave,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || 'Failed to save file');
      }

      setRepository((prev) =>
        prev
          ? {
              ...prev,
              files: (prev.files || []).map((f) =>
                f.path === activeFile.path ? { ...f, content: contentToSave } : f
              ),
            }
          : prev
      );
      setOpenTabs((prev) =>
        prev.map((t) => (t.path === activeFile.path ? { ...t, content: contentToSave } : t))
      );
      setActiveFile((prev) =>
        prev && prev.path === activeFile.path ? { ...prev, content: contentToSave } : prev
      );
      setDirtyFiles((prev) => {
        const next = { ...prev };
        delete next[activeFile.path];
        return next;
      });
      toast.success(`Saved ${activeFile.name}`);
    } catch (err) {
      toast.error(err.message || 'Failed to save file');
    } finally {
      setSavingFile(false);
    }
  };

  const [reindexing, setReindexing] = useState(false);

  // Poll indexing status while pending/indexing
  useEffect(() => {
    const status = repository?.indexingStatus;
    if (!repository || (status !== 'pending' && status !== 'indexing')) return;
    const timer = setInterval(async () => {
      try {
        const res = await apiFetch(`/api/repositories/${repoId}`, { headers: getAuthHeaders() });
        if (res.ok) {
          const updated = await res.json();
          setRepository((prev) => (prev ? { ...prev, ...updated } : updated));
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [repoId, repository?.indexingStatus]);

  const handleReindex = async () => {
    if (reindexing) return;
    setReindexing(true);
    try {
      const res = await apiFetch(`/api/repositories/${repoId}/reindex`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setRepository((prev) => (prev ? { ...prev, indexingStatus: 'indexing', indexingError: '' } : prev));
        toast.success('Incremental re-indexing started');
      } else {
        toast.error(data.message || 'Unable to start re-indexing');
      }
    } catch {
      toast.error('Failed to trigger re-indexing');
    } finally {
      setReindexing(false);
    }
  };

  const hasUnsavedChanges = Object.keys(dirtyFiles).length > 0;

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const handleExitDashboard = useCallback(
    (e) => {
      if (hasUnsavedChanges && !window.confirm('You have unsaved file edits. Discard changes and return to Dashboard?')) {
        e.preventDefault();
      }
    },
    [hasUnsavedChanges]
  );

  const fileTreeRoot = useMemo(
    () => (repository?.files ? buildFileTree(repository.files, deferredFileSearch) : { children: {} }),
    [repository?.files, deferredFileSearch]
  );

  if (error) {
    return (
      <div className="container mt-5 py-5 text-center bg-dark-primary text-white">
        <div className="alert alert-danger py-4 border-0 bg-danger bg-opacity-10 text-danger rounded">
          <div className="d-flex justify-content-center mb-3">
            <BrandLogo variant="symbol" size="md" />
          </div>
          <h4>Workspace Error</h4>
          <p>{error}</p>
          <Link to="/dashboard" className="btn btn-secondary-outline mt-3">
            Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  if (loading || !repository) {
    return (
      <div className="d-flex justify-content-center align-items-center vh-100 bg-dark-primary text-white">
        <div className="text-center" role="status" aria-label="Initializing Codebase Sandbox">
          <div className="d-flex justify-content-center">
            <BrandLogo variant="symbol" size="lg" loading />
          </div>
          <p className="mt-3 text-secondary">Initializing Codebase Sandbox...</p>
        </div>
      </div>
    );
  }

  const panelSizes = getPanelOrderAndSizes();
  const isEditorFirst = layoutPrefs.arrangement === 'explorer-editor-ai';
  const middleKey = isEditorFirst ? 'editor' : 'chat';
  const rightKey = isEditorFirst ? 'chat' : 'editor';

  return (
   <div className="workspace-shell">
      {/* Workspace Subheader */}
      <header
        className="glass-panel border-bottom py-2 px-3 d-flex align-items-center justify-content-between workspace-header"
        style={{
          zIndex: 30,
          backdropFilter: 'blur(14px)',
          background: '#020817',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <div className="d-flex align-items-center gap-2 gap-md-3 min-w-0">
          <Link to="/dashboard" onClick={handleExitDashboard} className="btn btn-sm btn-secondary-outline px-2 py-1" title="Exit to dashboard" aria-label="Back to dashboard">
            <i className="bi bi-chevron-left"></i>
          </Link>
          <Link to="/dashboard" onClick={handleExitDashboard} className="d-none d-sm-inline-flex align-items-center" title="RepoDecode Dashboard" aria-label="RepoDecode Dashboard">
            <BrandLogo variant="symbol" size="xs" />
          </Link>
          <div className="min-w-0">
            <div className="d-flex align-items-center gap-2">
              <h5 className="text-white fw-semibold mb-0 text-truncate" style={{ maxWidth: 'min(42vw, 240px)' }}>{repository.name}</h5>
              <span
                className={`badge rounded-pill d-none d-sm-inline-block ${
                  repository.indexingStatus === 'indexed'
                    ? 'bg-success bg-opacity-15 text-success'
                    : repository.indexingStatus === 'indexing' || repository.indexingStatus === 'pending'
                      ? 'bg-primary bg-opacity-15 text-info'
                      : 'bg-warning bg-opacity-15 text-warning'
                }`}
                style={{ fontSize: '0.68rem', fontWeight: 500 }}
                title={repository.indexingError || 'RAG indexing status'}
              >
                {repository.indexingStatus === 'indexed'
                  ? `Semantic Ready (${repository.chunkCount || 0})`
                  : repository.indexingStatus === 'indexing' || repository.indexingStatus === 'pending'
                    ? 'Indexing...'
                    : 'Keyword Mode'}
              </span>
              {repository.indexingStatus !== 'indexing' && (
                <button
                  type="button"
                  onClick={handleReindex}
                  disabled={reindexing}
                  className="btn btn-xs btn-secondary-outline py-0 px-2 d-none d-md-inline-flex align-items-center gap-1"
                  style={{ fontSize: '0.7rem', height: '22px' }}
                  title="Run incremental / resumable RAG indexing"
                  aria-label="Re-index repository"
                >
                  <i className="bi bi-arrow-repeat"></i>
                  {repository.indexingStatus === 'failed' ? 'Resume Index' : 'Re-index'}
                </button>
              )}
            </div>
            <span className="text-muted small d-block text-truncate" style={{ fontSize: '0.75rem' }}>
              <i className="bi bi-git me-1"></i> {repository.source === 'github' ? 'main' : 'local-workspace'}
            </span>
          </div>
        </div>

        {/* Desktop workspace layout controls */}
        <div className="d-none d-lg-flex align-items-center gap-1">
          <button
            type="button"
            onClick={() => setLayoutPrefs((p) => ({ ...p, leftCollapsed: !p.leftCollapsed, maximizedPanel: null }))}
            className={`btn btn-sm ${leftPanelCollapsed ? 'btn-secondary-outline' : 'btn-dark'} border-0`}
            title={leftPanelCollapsed ? 'Expand File Explorer' : 'Collapse File Explorer'}
            aria-label="Toggle File Explorer"
          >
            <i className="bi bi-layout-sidebar"></i>
          </button>
          <button
            type="button"
            onClick={() => setLayoutPrefs((p) => ({ ...p, chatCollapsed: !p.chatCollapsed, maximizedPanel: null }))}
            className={`btn btn-sm ${chatPanelCollapsed ? 'btn-secondary-outline' : 'btn-dark'} border-0`}
            title={chatPanelCollapsed ? 'Expand AI Assistant' : 'Collapse AI Assistant'}
            aria-label="Toggle AI Assistant"
          >
            <i className="bi bi-chat-square-text"></i>
          </button>
          <button
            type="button"
            onClick={() => setLayoutPrefs((p) => ({ ...p, maximizedPanel: p.maximizedPanel === 'editor' ? null : 'editor' }))}
            className={`btn btn-sm ${layoutPrefs.maximizedPanel === 'editor' ? 'btn-primary-glow' : 'btn-dark'} border-0`}
            title={layoutPrefs.maximizedPanel === 'editor' ? 'Restore Panels' : 'Maximize Code Editor'}
            aria-label="Maximize Code Editor"
          >
            <i className={`bi ${layoutPrefs.maximizedPanel === 'editor' ? 'bi-fullscreen-exit' : 'bi-code-square'}`}></i>
          </button>
          <button
            type="button"
            onClick={() => setLayoutPrefs((p) => ({ ...p, maximizedPanel: p.maximizedPanel === 'chat' ? null : 'chat' }))}
            className={`btn btn-sm ${layoutPrefs.maximizedPanel === 'chat' ? 'btn-primary-glow' : 'btn-dark'} border-0`}
            title={layoutPrefs.maximizedPanel === 'chat' ? 'Restore Panels' : 'Maximize AI Assistant'}
            aria-label="Maximize AI Assistant"
          >
            <i className={`bi ${layoutPrefs.maximizedPanel === 'chat' ? 'bi-fullscreen-exit' : 'bi-stars'}`}></i>
          </button>
          <button
            type="button"
            onClick={() => setLayoutPrefs((p) => ({
              ...p,
              arrangement: p.arrangement === 'explorer-editor-ai' ? 'explorer-ai-editor' : 'explorer-editor-ai',
            }))}
            className="btn btn-sm btn-dark border-0"
            title={`Switch Panel Order (${isEditorFirst ? 'Explorer | AI | Editor' : 'Explorer | Editor | AI'})`}
            aria-label="Swap Editor and AI Panel Order"
          >
            <i className="bi bi-arrow-left-right"></i>
          </button>
          <button
            type="button"
            onClick={() => setLayoutPrefs(DEFAULT_PREFS)}
            className="btn btn-sm btn-dark border-0"
            title="Reset Default Workspace Layout"
            aria-label="Reset Workspace Layout"
          >
            <i className="bi bi-arrow-counterclockwise"></i>
          </button>
        </div>
      </header>

      {/* Mobile / Tablet Pane Switcher (<1024px) */}
      <div className="workspace-mobile-tabs" role="tablist" aria-label="Workspace panels">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'files'}
          onClick={() => setMobileTab('files')}
          className={`btn btn-sm flex-fill ${mobileTab === 'files' ? 'btn-primary-glow' : 'btn-secondary-outline'}`}
        >
          <i className="bi bi-folder2-open me-1"></i> Files
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'editor'}
          onClick={() => setMobileTab('editor')}
          className={`btn btn-sm flex-fill ${mobileTab === 'editor' ? 'btn-primary-glow' : 'btn-secondary-outline'}`}
        >
          <i className="bi bi-code-slash me-1"></i> Editor
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'chat'}
          onClick={() => setMobileTab('chat')}
          className={`btn btn-sm flex-fill ${mobileTab === 'chat' ? 'btn-primary-glow' : 'btn-secondary-outline'}`}
        >
          <i className="bi bi-stars me-1"></i> AI Chat
        </button>
      </div>

      {/* Main Workspace Body */}
      <div className="workspace-body" ref={bodyRef}>
        
        {/* PANEL: File Explorer */}
        {!leftPanelCollapsed && (
          <div
            className={`workspace-sidebar animate-fade-in ${mobileTab === 'files' ? 'workspace-pane-active' : ''}`}
            style={{
              background: 'rgba(10,15,25,0.92)',
              order: 1,
              flex: `0 0 ${panelSizes.explorerPct}%`,
              width: `${panelSizes.explorerPct}%`,
            }}
          >
            <div className="p-3 border-bottom border-secondary-subtle" style={{ borderColor: 'var(--border-color)' }}>
              <span className="text-muted uppercase fw-bold small text-gradient-primary">Workspace Tree</span>
              <div className="input-group input-group-sm mt-2 border rounded border-secondary-subtle" style={{ borderColor: 'var(--border-color)' }}>
                <span className="input-group-text bg-transparent text-muted border-0"><i
  className="bi bi-search"
  style={{ color: 'rgba(255,255,255,0.55)' }}
></i></span>
                <input
                  type="text"
                  className="form-control bg-transparent text-white border-0 py-1.5 shadow-none"
                  placeholder="Filter codebase..."
                  value={fileSearchQuery}
                  onChange={(e) => setFileSearchQuery(e.target.value)}
                />
              </div>
            </div>
            
            {/* File List Tree */}
            <div
  className="flex-grow-1 overflow-auto p-2"
  style={{
    minHeight: 0,
  }}
>
              {Object.keys(fileTreeRoot.children).length === 0 ? (
                <div className="text-center p-3 text-muted small mt-4">
                  No matching files found.
                </div>
              ) : (
                Object.values(fileTreeRoot.children)
                  .sort((a, b) => (b.isFolder ? 1 : 0) - (a.isFolder ? 1 : 0) || a.name.localeCompare(b.name))
                  .map(node => renderFileTreeNode(node))
              )}
            </div>
          </div>
        )}

        {/* Resizer 1: Explorer <-> Middle Panel */}
        {!leftPanelCollapsed && ((isEditorFirst && !rightPanelCollapsed) || (!isEditorFirst && !chatPanelCollapsed)) && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize file explorer panel"
            tabIndex={0}
            className={`workspace-resizer ${draggingHandle === `explorer-${middleKey}` ? 'dragging' : ''}`}
            style={{ order: 2 }}
            onPointerDown={(e) => startResize('explorer', middleKey, e)}
            onKeyDown={(e) => handleResizerKeyDown('explorer', middleKey, e)}
          />
        )}

        {/* PANEL: AI Chat Interface */}
        {!chatPanelCollapsed && (
        <div
          className={`workspace-chat ${mobileTab === 'chat' ? 'workspace-pane-active' : ''}`}
          style={{
            order: isEditorFirst ? 5 : 3,
            flex: `0 0 ${panelSizes.chatPct}%`,
            width: `${panelSizes.chatPct}%`,
            '--chat-font-size': `${layoutPrefs.chatFontSize}px`,
          }}
        >
          {/* Agent Mode / Activity Selector */}
          <div className="px-3 py-2 bg-dark-secondary border-bottom agent-mode-bar" style={{ borderColor: 'var(--border-color)', flexShrink: 0 }}>
            <div className="d-flex align-items-center justify-content-between w-100 gap-2 flex-wrap">
              <div className="d-flex align-items-center gap-2">
                <span className="position-relative d-flex" style={{ width: '9px', height: '9px' }}>
                  <span className="animate-ping position-absolute inline-flex h-100 w-100 rounded-circle bg-success opacity-75"></span>
                  <span className="relative inline-flex rounded-circle bg-success" style={{ width: '9px', height: '9px' }}></span>
                </span>
                <span className="text-secondary small fw-medium text-nowrap">Agent</span>
              </div>
              <div className="d-flex align-items-center gap-1" role="group" aria-label="Chat font size">
                {[
                  { label: 'S', size: 13 },
                  { label: 'M', size: 15 },
                  { label: 'L', size: 17 },
                ].map((opt) => (
                  <button
                    key={opt.size}
                    type="button"
                    onClick={() => setLayoutPrefs((p) => ({ ...p, chatFontSize: opt.size }))}
                    className={`ai-codeblock-btn ${layoutPrefs.chatFontSize === opt.size ? 'active' : ''}`}
                    title={`Chat font size ${opt.size}px`}
                    aria-label={`Set chat font size ${opt.label}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            
            <div className="agent-mode-group" role="group" aria-label="AI Agent Mode">
              <button 
                type="button" 
                className={`btn btn-xs py-1 px-2.5 small border-0 text-white ${agentMode === 'developer' ? 'bg-primary-glow' : 'bg-dark-hover'}`}
                style={{ fontSize: '0.85rem', borderRadius: '4px',fontWeight: 500 }}
                onClick={() => setAgentMode('developer')}
              >
                🤖 Dev
              </button>
              <button 
                type="button" 
                className={`btn btn-xs py-1 px-2.5 small border-0 text-white ${agentMode === 'architect' ? 'bg-primary-glow' : 'bg-dark-hover'}`}
                style={{ fontSize: '0.85rem', borderRadius: '4px',fontWeight: 500 }}
                onClick={() => setAgentMode('architect')}
              >
                🏛️ Architect
              </button>
              <button 
                type="button" 
                className={`btn btn-xs py-1 px-2.5 small border-0 text-white ${agentMode === 'debugger' ? 'bg-primary-glow' : 'bg-dark-hover'}`}
                style={{ fontSize: '0.85rem', borderRadius: '4px',fontWeight: 500 }}
                onClick={() => setAgentMode('debugger')}
              >
                🐛 Debug
              </button>
              <button 
                type="button" 
                className={`btn btn-xs py-1 px-2.5 small border-0 text-white ${agentMode === 'optimizer' ? 'bg-primary-glow' : 'bg-dark-hover'}`}
                style={{ fontSize: '0.85rem', borderRadius: '4px',fontWeight: 500 }}
                onClick={() => setAgentMode('optimizer')}
              >
                ⚡ Optimize
              </button>
              <button 
                type="button" 
                className={`btn btn-xs py-1 px-2.5 small border-0 text-white ${agentMode === 'generator' ? 'bg-primary-glow' : 'bg-dark-hover'}`}
                style={{ fontSize: '0.85rem', borderRadius: '4px',fontWeight: 500 }}
                onClick={() => setAgentMode('generator')}
              >
                ✨ Generate
              </button>
            </div>
          </div>

          {/* Messages Scroller */}
          <div
            ref={chatScrollRef}
            onScroll={handleChatScroll}
            className="workspace-chat-messages"
          >
            {messages.length === 0 ? (
              <div className="text-center my-auto px-3 py-4">
                <i className="bi bi-stars text-gradient-primary display-4 mb-3 d-block"></i>
                <h4 className="text-white">Workspace AI Assistant</h4>
                <p className="text-secondary mx-auto mb-4" style={{ maxWidth: '400px' }}>
                  Ask questions, search for keywords, request unit test configurations, or refactor functions.
                </p>
                <div className="d-flex flex-wrap justify-content-center gap-2">
                  <button onClick={() => handleSendMessage(null, 'Show directory structure')} className="btn btn-sm btn-secondary-outline py-2 px-3">
                    📂 Explain structure
                  </button>
                  <button onClick={() => handleSendMessage(null, 'Help me search user profiles')} className="btn btn-sm btn-secondary-outline py-2 px-3">
                    🔍 Search codebase
                  </button>
                  <button onClick={() => handleSendMessage(null, `Analyze ${repository.files[0]?.name || 'App.jsx'}`)} className="btn btn-sm btn-secondary-outline py-2 px-3" disabled={!repository.files[0]}>
                    📄 Explain primary module
                  </button>
                </div>
              </div>
            ) : (
                <>
                  {messages.map((msg, index) => {
                    const isAssistant = msg.sender === 'assistant';

                    return (
                      <div
                        key={index}
                        className={`chat-bubble ${isAssistant ? 'chat-bubble-assistant text-start' : 'chat-bubble-user align-self-end text-end'}`}
                      >
                        {isAssistant ? (
                          <Suspense fallback={<div className="text-secondary small">Rendering response...</div>}>
                            <ChatMessageContent
                              text={msg.text}
                              onSelectFile={handleSelectCitationFile}
                            />
                          </Suspense>
                        ) : (
                          msg.text
                        )}
                      </div>
                    );
                  })}</>
            )}

           

            {/* Thinking / typing spinner */}
            {chatLoading && (
              <div className="chat-bubble chat-bubble-assistant align-self-start text-start d-flex align-items-center gap-2 py-2">
                <span className="spinner-grow spinner-grow-sm text-primary" role="status"></span>
                <span className="text-secondary small">Agent is scanning file tree...</span>
              </div>
            )}
            {!isNearBottom && messages.length > 0 && (
              <button type="button" onClick={scrollToLatest} className="chat-jump-btn">
                <i className="bi bi-arrow-down me-1"></i> Jump to latest
              </button>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Form message input */}
          <form onSubmit={handleSendMessage} className="p-3 border-top bg-dark-secondary" style={{ borderColor: 'var(--border-color)', flexShrink: 0 }}>
            <div className="d-flex gap-2">
              <input
                type="text"
                className="form-control form-control-custom bg-dark-primary shadow-none py-3 fs-6 rounded-4"
                placeholder={`Ask ${agentMode} agent a question... (e.g. "What does this repo do?")`}
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                disabled={chatLoading}
              />
              <button 
                type="submit" 
                className="btn btn-primary-glow px-4 rounded-4"
                disabled={chatLoading || !inputMessage.trim()}
              >
                <i className="bi bi-send-fill"></i>
              </button>
            </div>
          </form>
        </div>
        )}

        {/* Resizer 2: Middle <-> Right Panel */}
        {!chatPanelCollapsed && !rightPanelCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize editor and AI panels"
            tabIndex={0}
            className={`workspace-resizer ${draggingHandle === `${middleKey}-${rightKey}` ? 'dragging' : ''}`}
            style={{ order: 4 }}
            onPointerDown={(e) => startResize(middleKey, rightKey, e)}
            onKeyDown={(e) => handleResizerKeyDown(middleKey, rightKey, e)}
          />
        )}
{showWorkflow && workflowData && (
  <div
    style={{
      position: 'fixed',
      top: '80px',
      left: '50%',
      transform: 'translateX(-50%)',
      width: '92%',
      height: '82vh',
      background: '#0b1120',
      zIndex: 9999,
      borderRadius: '16px',
      border: '1px solid rgba(255,255,255,0.08)',
      boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
      overflow: 'hidden'
    }}
  >

    <div
      className="d-flex justify-content-between align-items-center px-4 py-3"
      style={{
        borderBottom:
          '1px solid rgba(255,255,255,0.08)'
      }}
    >
      <h5 className="text-white mb-0">
        🏗️ Repository Workflow Architecture
      </h5>

      <button
        className="btn btn-sm btn-danger"
        onClick={() =>
          setShowWorkflow(false)
        }
      >
        Close
      </button>
    </div>

    <div
      style={{
        width: '100%',
        height: 'calc(82vh - 70px)'
      }}
    >
      <Suspense fallback={
        <div className="d-flex justify-content-center align-items-center h-100">
          <BrandLogo variant="symbol" size="md" loading />
        </div>
      }>
        <WorkflowDiagram
          nodes={workflowData.nodes}
          edges={workflowData.edges}
        />
      </Suspense>
    </div>

  </div>
)}
        {/* PANEL: Code Preview Panel */}
        {!rightPanelCollapsed && (
          <div
            className={`workspace-editor animate-fade-in ${mobileTab === 'editor' ? 'workspace-pane-active' : ''}`}
            style={{
              order: isEditorFirst ? 3 : 5,
              flex: `0 0 ${panelSizes.editorPct}%`,
              width: `${panelSizes.editorPct}%`,
            }}
          >
            
            {/* Editor Tabs bar */}
            <div className="editor-tabs-bar" style={{ whiteSpace: 'nowrap' }}>
              {openTabs.map((tab) => {
                const isActive = activeFile && activeFile._id === tab._id;
                const isTabDirty = tab.path in dirtyFiles;
                return (
                  <div 
                    key={tab._id}
                    onClick={() => setActiveFile(tab)}
                    className={`editor-tab px-3 d-flex align-items-center gap-2 ${isActive ? 'active' : ''}`}
                    style={{ height: '40px' }}
                  >
                    <i className="bi bi-file-code text-gradient-primary"></i>
                    <span className="text-truncate" style={{ maxWidth: '120px' }}>{tab.name}{isTabDirty ? ' ●' : ''}</span>
                    <button 
                      onClick={(e) => handleCloseTab(tab._id, e)}
                      className="btn btn-xs text-secondary border-0 p-0 hover-text-white"
                      style={{ background: 'transparent', fontSize: '0.75rem' }}
                      aria-label={`Close ${tab.name}`}
                    >
                      <i className="bi bi-x-lg"></i>
                    </button>
                  </div>
                );
              })}
              {openTabs.length === 0 && (
                <span className="text-muted small ms-3">No active editor files</span>
              )}
            </div>

            {/* Code Content Area */}
            <div className="flex-grow-1 bg-dark-primary position-relative overflow-hidden" style={{ minHeight: 0, minWidth: 0 }}>
              {activeFile ? (
                <div className="h-100 d-flex flex-column">
                  {/* File Metadata Info */}
                  <div className="editor-toolbar">
                    <span className="text-secondary small font-monospace text-truncate" style={{ maxWidth: 'min(45vw, 240px)' }} title={activeFile.path}>
                      {activeFile.path}
                    </span>
                    <div className="editor-toolbar-actions">

  <div
    className="d-flex align-items-center px-2 rounded-3 editor-search-box"
  >
    <i
      className="bi bi-search me-2"
      style={{
        color: 'rgba(255,255,255,0.5)',
        fontSize: '0.8rem',
      }}
    ></i>

    <input
      type="text"
      placeholder="Search code..."
      value={codeSearchQuery}
      onChange={(e) =>
        setCodeSearchQuery(e.target.value)
      }
      className="bg-transparent border-0 text-white w-100"
      style={{
        outline: 'none',
        fontSize: '0.8rem',
      }}
    />
  </div>

  <button 
    type="button"
    onClick={() => setLayoutPrefs((p) => ({ ...p, editorWordWrap: p.editorWordWrap === 'on' ? 'off' : 'on' }))}
    className={`btn btn-xs py-1 px-2 ${layoutPrefs.editorWordWrap === 'on' ? 'btn-dark' : 'btn-secondary-outline'}`}
    style={{ fontSize: '0.75rem' }}
    title="Toggle Editor Word Wrap"
  >
    Wrap: {layoutPrefs.editorWordWrap === 'on' ? 'On' : 'Off'}
  </button>

  <button
    type="button"
    onClick={() => setLayoutPrefs((p) => ({ ...p, editorFontSize: p.editorFontSize >= 18 ? 12 : p.editorFontSize + 2 }))}
    className="btn btn-xs btn-secondary-outline py-1 px-2"
    style={{ fontSize: '0.75rem' }}
    title="Cycle Editor Font Size"
  >
    {layoutPrefs.editorFontSize}px
  </button>

  <button
    onClick={handleSaveFile}
    disabled={savingFile || !(activeFile.path in dirtyFiles)}
    className={`btn btn-xs py-1 px-2 d-flex align-items-center gap-1 ${
      activeFile.path in dirtyFiles ? 'btn-primary-glow text-white' : 'btn-secondary-outline'
    }`}
    style={{ fontSize: '0.75rem' }}
    title="Save file to persistent workspace"
  >
    <i className="bi bi-floppy"></i> {savingFile ? 'Saving...' : 'Save'}
  </button>

  <button 
    onClick={copyToClipboard}
    className="btn btn-xs btn-secondary-outline py-1 px-2 d-flex align-items-center gap-1"
    style={{ fontSize: '0.75rem' }}
  >
    <i className="bi bi-clipboard"></i> Copy
  </button>

</div>
                  </div>

                  {/* Pre/Code Scroll View */}
                  <div
  ref={codeAreaRef}
  className="flex-grow-1 position-relative overflow-hidden code-area p-0"
  style={{
    minWidth: 0,
    minHeight: 0,
  }}
>
                    <Suspense fallback={
                      <div className="d-flex justify-content-center align-items-center h-100">
                        <BrandLogo variant="symbol" size="md" loading />
                      </div>
                    }>
                      <Editor
                        beforeMount={(monaco) => {
  monaco.editor.defineTheme('repodecode-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {},
  });
}}
                        onMount={(editor) => {
  editorRef.current = editor;
  setTimeout(() => editor.layout(), 50);
}}
  height="100%"
  path={activeFile.path}
  language={activeFile.language || 'javascript'}
  value={dirtyFiles[activeFile.path] ?? activeFile.content ?? ''}
  onChange={(value) => {
    setDirtyFiles((prev) => ({ ...prev, [activeFile.path]: value ?? '' }));
  }}
                      theme="vs-dark"
                      
  options={{
    minimap: { enabled: true },
    fontSize: layoutPrefs.editorFontSize,
    fontFamily: 'JetBrains Mono',
    smoothScrolling: true,
    scrollBeyondLastLine: false,
    readOnly: false,
    automaticLayout: true,
    wordWrap: layoutPrefs.editorWordWrap,
    find: {
      addExtraSpaceOnTop: false,
    },
      padding: {
  top: 16,
      },
  }}
/>
                    </Suspense>
                  </div>
                </div>
              ) : (
                <div className="h-100 d-flex flex-column align-items-center justify-content-center text-center p-4">
                  <i className="bi bi-file-earmark-code text-muted display-3 mb-3 d-block"></i>
                  <h5 className="text-white">Workspace Code Viewer</h5>
                  <p className="text-secondary small mx-auto" style={{ maxWidth: '300px' }}>
                    Select a file in the left File Explorer tree to inspect its contents and syntax.
                  </p>
                </div>
              )}
            </div>
            
            
          </div>
        )}
      </div>
    </div>
  );
};

export default Workspace;
