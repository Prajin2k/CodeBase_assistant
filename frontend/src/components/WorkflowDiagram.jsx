import React, { memo, useEffect, useMemo, useState } from 'react';
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  ReactFlowProvider,
} from 'reactflow';

import 'reactflow/dist/style.css';

const CONTAINER_STYLE = {
  width: '100%',
  height: '100%',
  minHeight: '320px',
  background: '#0f172a',
  borderRadius: '12px',
  border: '1px solid rgba(255,255,255,0.08)',
  overflow: 'hidden',
  position: 'relative',
};

const FLOW_STYLE = {
  width: '100%',
  height: '100%',
};

const DEFAULT_VIEWPORT = { x: 0, y: 0, zoom: 1 };
const PRO_OPTIONS = { hideAttribution: true };
const EMPTY_ARRAY = [];

const WorkflowDiagram = memo(({ nodes, edges }) => {
  const safeNodes = useMemo(() => (Array.isArray(nodes) ? nodes : EMPTY_ARRAY), [nodes]);
  const safeEdges = useMemo(() => (Array.isArray(edges) ? edges : EMPTY_ARRAY), [edges]);
  const isLargeGraph = safeNodes.length > 35;
  const [miniMapOpen, setMiniMapOpen] = useState(() => safeNodes.length <= 60);

  useEffect(() => {
    setMiniMapOpen(safeNodes.length <= 60);
  }, [safeNodes.length]);

  return (
    <div style={CONTAINER_STYLE}>
      <button
        type="button"
        onClick={() => setMiniMapOpen((prev) => !prev)}
        className="btn btn-xs btn-secondary-outline"
        style={{
          position: 'absolute',
          top: '12px',
          right: '12px',
          zIndex: 10,
          fontSize: '0.75rem',
          padding: '4px 10px',
          background: 'rgba(15, 23, 42, 0.85)',
        }}
        title={miniMapOpen ? 'Hide MiniMap' : 'Show MiniMap'}
      >
        {miniMapOpen ? 'Hide MiniMap' : 'Show MiniMap'}
      </button>

      <ReactFlowProvider>
        <ReactFlow
          nodes={safeNodes}
          edges={safeEdges}
          fitView
          defaultViewport={DEFAULT_VIEWPORT}
          minZoom={0.2}
          maxZoom={2}
          onlyRenderVisibleElements={isLargeGraph}
          style={FLOW_STYLE}
          proOptions={PRO_OPTIONS}
        >
          <Background gap={20} size={1} />
          <Controls />
          {miniMapOpen && <MiniMap />}
        </ReactFlow>
      </ReactFlowProvider>
    </div>
  );
});

WorkflowDiagram.displayName = 'WorkflowDiagram';

export default WorkflowDiagram;
