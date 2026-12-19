import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Minus,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { extractWikiLinks } from '../lib/markdown';
import { NoteItem } from '../types/workspace';

interface GraphViewProps {
  notes: NoteItem[];
  activeNoteId: string | null;
  darkTheme: boolean;
  getFolderPathLabel: (folderId: string | null) => string;
  onOpenNote: (noteId: string) => void;
  onClose: () => void;
}

interface GraphNode {
  id: string;
  kind: 'note' | 'tag';
  label: string;
  noteId?: string;
  folderLabel?: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  degree: number;
  fx: number | null;
  fy: number | null;
}

interface GraphEdge {
  source: string;
  target: string;
  kind: 'wiki' | 'shared-tag' | 'tag-hub';
}

export const GraphView: React.FC<GraphViewProps> = ({
  notes,
  activeNoteId,
  darkTheme,
  getFolderPathLabel,
  onOpenNote,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [showWikiLinks, setShowWikiLinks] = useState(true);
  const [showTagLinks, setShowTagLinks] = useState(true);
  const [showTagNodes, setShowTagNodes] = useState(false);
  const [showOrphans, setShowOrphans] = useState(true);
  const [filterQuery, setFilterQuery] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    activeNoteId ? `note:${activeNoteId}` : null
  );
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [zoomDisplay, setZoomDisplay] = useState(100);

  const nodesRef = useRef<GraphNode[]>([]);
  const edgesRef = useRef<GraphEdge[]>([]);
  const transformRef = useRef({ x: 0, y: 0, scale: 1 });
  const dragRef = useRef<{
    mode: 'none' | 'pan' | 'node';
    nodeId: string | null;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({
    mode: 'none',
    nodeId: null,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
    moved: false,
  });

  // Build graph topology from notes, wiki-links, and tags
  const graphData = useMemo(() => {
    const titleToNoteId = new Map<string, string>();
    for (const note of notes) {
      titleToNoteId.set(note.title.trim().toLowerCase(), note.id);
    }

    const edgeSet = new Set<string>();
    const edges: GraphEdge[] = [];
    const degreeMap = new Map<string, number>();

    const bump = (id: string) => degreeMap.set(id, (degreeMap.get(id) || 0) + 1);

    const addEdge = (source: string, target: string, kind: GraphEdge['kind']) => {
      if (source === target) return;
      const key =
        kind === 'wiki'
          ? `wiki:${source}->${target}`
          : `${kind}:${[source, target].sort().join('--')}`;
      if (edgeSet.has(key)) return;
      edgeSet.add(key);
      edges.push({ source, target, kind });
      bump(source);
      bump(target);
    };

    const tagNodesMap = new Map<string, GraphNode>();

    if (showWikiLinks) {
      for (const note of notes) {
        const targets = extractWikiLinks(note.content);
        for (const t of targets) {
          const targetId = titleToNoteId.get(t.toLowerCase());
          if (targetId && targetId !== note.id) {
            addEdge(`note:${note.id}`, `note:${targetId}`, 'wiki');
          }
        }
      }
    }

    if (showTagLinks) {
      if (showTagNodes) {
        for (const note of notes) {
          for (const tag of note.tags) {
            const tagNodeId = `tag:${tag}`;
            if (!tagNodesMap.has(tagNodeId)) {
              tagNodesMap.set(tagNodeId, {
                id: tagNodeId,
                kind: 'tag',
                label: `#${tag}`,
                x: 0,
                y: 0,
                vx: 0,
                vy: 0,
                degree: 0,
                fx: null,
                fy: null,
              });
            }
            addEdge(`note:${note.id}`, tagNodeId, 'tag-hub');
          }
        }
      } else {
        for (let i = 0; i < notes.length; i++) {
          for (let j = i + 1; j < notes.length; j++) {
            const shared = notes[i].tags.some((t) => notes[j].tags.includes(t));
            if (shared) {
              addEdge(`note:${notes[i].id}`, `note:${notes[j].id}`, 'shared-tag');
            }
          }
        }
      }
    }

    const noteNodes: GraphNode[] = notes.map((note) => ({
      id: `note:${note.id}`,
      kind: 'note',
      label: note.title || 'Untitled',
      noteId: note.id,
      folderLabel: getFolderPathLabel(note.folderId),
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      degree: degreeMap.get(`note:${note.id}`) || 0,
      fx: null,
      fy: null,
    }));

    const tagNodes = Array.from(tagNodesMap.values()).map((tn) => ({
      ...tn,
      degree: degreeMap.get(tn.id) || 0,
    }));

    let combined = [...noteNodes, ...tagNodes];
    if (!showOrphans) {
      const keptIds = new Set(
        combined.filter((n) => n.degree > 0 || n.id === `note:${activeNoteId}`).map((n) => n.id)
      );
      combined = combined.filter((n) => keptIds.has(n.id));
    }

    const visibleIds = new Set(combined.map((n) => n.id));
    const filteredEdges = edges.filter(
      (e) => visibleIds.has(e.source) && visibleIds.has(e.target)
    );

    return {
      nodes: combined,
      edges: filteredEdges,
      wikiCount: filteredEdges.filter((e) => e.kind === 'wiki').length,
      tagCount: filteredEdges.filter((e) => e.kind !== 'wiki').length,
    };
  }, [notes, showWikiLinks, showTagLinks, showTagNodes, showOrphans, activeNoteId, getFolderPathLabel]);

  // Keep positions stable when topology changes
  useEffect(() => {
    const prevById = new Map(nodesRef.current.map((n) => [n.id, n]));
    const count = Math.max(1, graphData.nodes.length);
    nodesRef.current = graphData.nodes.map((node, i) => {
      const prev = prevById.get(node.id);
      if (prev) {
        return {
          ...node,
          x: prev.x,
          y: prev.y,
          vx: prev.vx * 0.3,
          vy: prev.vy * 0.3,
          fx: prev.fx,
          fy: prev.fy,
        };
      }
      const angle = (i / count) * Math.PI * 2;
      const radius = node.kind === 'tag' ? 190 : 120 + (i % 3) * 38;
      return {
        ...node,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
      };
    });
    edgesRef.current = graphData.edges;
  }, [graphData]);

  // Inspector metadata for selected or hovered node
  const focusNodeId = hoveredNodeId || selectedNodeId;
  const inspectorData = useMemo(() => {
    if (!focusNodeId) return null;
    if (focusNodeId.startsWith('tag:')) {
      const tag = focusNodeId.slice(4);
      const taggedNotes = notes.filter((n) => n.tags.includes(tag));
      return { kind: 'tag' as const, label: `#${tag}`, notes: taggedNotes };
    }
    const noteId = focusNodeId.slice(5);
    const note = notes.find((n) => n.id === noteId);
    if (!note) return null;
    const outgoingTargets = extractWikiLinks(note.content);
    const outgoing = outgoingTargets
      .map((t) => notes.find((n) => n.title.trim().toLowerCase() === t.toLowerCase()))
      .filter((n): n is NoteItem => Boolean(n && n.id !== note.id));
    const backlinks = notes.filter(
      (other) =>
        other.id !== note.id &&
        extractWikiLinks(other.content).some(
          (t) => t.toLowerCase() === note.title.trim().toLowerCase()
        )
    );
    return {
      kind: 'note' as const,
      note,
      folderLabel: getFolderPathLabel(note.folderId),
      outgoing,
      backlinks,
    };
  }, [focusNodeId, notes, getFolderPathLabel]);

  // Physics + Canvas rendering loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const query = filterQuery.trim().toLowerCase();

    const step = () => {
      const nodes = nodesRef.current;
      const edges = edgesRef.current;
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));

      // Force simulation
      const repulsion = 3600;
      const damping = 0.84;
      const centerPull = 0.016;

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        if (a.fx !== null && a.fy !== null) {
          a.x = a.fx;
          a.y = a.fy;
          a.vx = 0;
          a.vy = 0;
          continue;
        }
        // Gentle pull toward center
        a.vx += -a.x * centerPull;
        a.vy += -a.y * centerPull;

        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distSq = Math.max(120, dx * dx + dy * dy);
          const dist = Math.sqrt(distSq);
          const force = repulsion / distSq;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          if (a.fx === null) {
            a.vx -= fx;
            a.vy -= fy;
          }
          if (b.fx === null) {
            b.vx += fx;
            b.vy += fy;
          }
        }
      }

      for (const edge of edges) {
        const a = nodeMap.get(edge.source);
        const b = nodeMap.get(edge.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const targetDist = edge.kind === 'wiki' ? 145 : edge.kind === 'tag-hub' ? 120 : 185;
        const stiffness = edge.kind === 'wiki' ? 0.045 : 0.018;
        const force = (dist - targetDist) * stiffness;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (a.fx === null) {
          a.vx += fx;
          a.vy += fy;
        }
        if (b.fx === null) {
          b.vx -= fx;
          b.vy -= fy;
        }
      }

      for (const n of nodes) {
        if (n.fx !== null) continue;
        n.vx *= damping;
        n.vy *= damping;
        n.x += Math.max(-18, Math.min(18, n.vx));
        n.y += Math.max(-18, Math.min(18, n.vy));
      }

      // Draw
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.width / dpr;
      const height = canvas.height / dpr;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // Subtle dot grid background
      const { x: tx, y: ty, scale } = transformRef.current;
      const gridStep = 28 * scale;
      if (gridStep >= 12) {
        ctx.fillStyle = darkTheme ? 'rgba(132,140,155,0.12)' : 'rgba(107,114,128,0.14)';
        const startX = ((width / 2 + tx) % gridStep + gridStep) % gridStep;
        const startY = ((height / 2 + ty) % gridStep + gridStep) % gridStep;
        for (let gx = startX; gx < width; gx += gridStep) {
          for (let gy = startY; gy < height; gy += gridStep) {
            ctx.fillRect(gx, gy, 1.2, 1.2);
          }
        }
      }

      ctx.translate(width / 2 + tx, height / 2 + ty);
      ctx.scale(scale, scale);

      const highlightId = hoveredNodeId || selectedNodeId;
      const neighborSet = new Set<string>();
      if (highlightId) {
        neighborSet.add(highlightId);
        for (const e of edges) {
          if (e.source === highlightId) neighborSet.add(e.target);
          if (e.target === highlightId) neighborSet.add(e.source);
        }
      }

      const matchesQuery = (n: GraphNode) =>
        !query || n.label.toLowerCase().includes(query) || (n.folderLabel || '').toLowerCase().includes(query);

      // Edges
      for (const edge of edges) {
        const a = nodeMap.get(edge.source);
        const b = nodeMap.get(edge.target);
        if (!a || !b) continue;

        const isHighlighted =
          Boolean(highlightId) && (edge.source === highlightId || edge.target === highlightId);
        const dimmed =
          (Boolean(highlightId) && !isHighlighted) ||
          (Boolean(query) && !matchesQuery(a) && !matchesQuery(b));

        ctx.save();
        if (edge.kind === 'wiki') {
          ctx.strokeStyle = isHighlighted
            ? darkTheme
              ? '#60A5FA'
              : '#2563EB'
            : darkTheme
            ? 'rgba(147,197,253,0.45)'
            : 'rgba(37,99,235,0.38)';
          ctx.lineWidth = isHighlighted ? 2 : 1.35;
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = isHighlighted
            ? darkTheme
              ? 'rgba(203,213,225,0.6)'
              : 'rgba(71,85,105,0.5)'
            : darkTheme
            ? 'rgba(132,140,155,0.22)'
            : 'rgba(107,114,128,0.22)';
          ctx.lineWidth = isHighlighted ? 1.4 : 1;
          ctx.setLineDash([4, 4]);
        }
        ctx.globalAlpha = dimmed ? 0.14 : 1;

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        // Directional arrowhead for wiki-links
        if (edge.kind === 'wiki') {
          const angle = Math.atan2(b.y - a.y, b.x - a.x);
          const radiusB = Math.min(18, 7 + b.degree * 1.4);
          const ax = b.x - Math.cos(angle) * (radiusB + 3);
          const ay = b.y - Math.sin(angle) * (radiusB + 3);
          const head = 6;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - Math.cos(angle - 0.45) * head, ay - Math.sin(angle - 0.45) * head);
          ctx.lineTo(ax - Math.cos(angle + 0.45) * head, ay - Math.sin(angle + 0.45) * head);
          ctx.closePath();
          ctx.fillStyle = ctx.strokeStyle;
          ctx.fill();
        }
        ctx.restore();
      }

      // Nodes
      for (const n of nodes) {
        const isActive = n.id === `note:${activeNoteId}`;
        const isSelected = n.id === selectedNodeId;
        const isHovered = n.id === hoveredNodeId;
        const isNeighbor = neighborSet.has(n.id);
        const isQueryMatch = matchesQuery(n);

        const dimmed =
          (Boolean(highlightId) && !isNeighbor) || (Boolean(query) && !isQueryMatch);

        const radius =
          n.kind === 'tag'
            ? 5.5 + Math.min(6, n.degree * 1.2)
            : Math.min(18, 7 + n.degree * 1.4);

        ctx.save();
        ctx.globalAlpha = dimmed ? 0.2 : 1;

        // Subtle focus ring for active / selected / hovered
        if (isHovered || isSelected || isActive) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, radius + 4.5, 0, Math.PI * 2);
          ctx.fillStyle = darkTheme
            ? 'rgba(96, 165, 250, 0.22)'
            : 'rgba(37, 99, 235, 0.14)';
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(n.x, n.y, radius, 0, Math.PI * 2);
        if (n.kind === 'tag') {
          ctx.fillStyle = darkTheme ? '#1F2937' : '#E5E7EB';
          ctx.strokeStyle = isSelected || isHovered
            ? darkTheme
              ? '#93C5FD'
              : '#2563EB'
            : darkTheme
            ? '#64748B'
            : '#6B7280';
          ctx.lineWidth = 1.5;
        } else if (isActive || isSelected) {
          ctx.fillStyle = darkTheme ? '#60A5FA' : '#2563EB';
          ctx.strokeStyle = darkTheme ? '#0F1115' : '#FFFFFF';
          ctx.lineWidth = 2;
        } else {
          ctx.fillStyle = darkTheme ? '#334155' : '#1E293B';
          ctx.strokeStyle = darkTheme ? '#94A3B8' : '#FFFFFF';
          ctx.lineWidth = 1.5;
        }
        ctx.fill();
        ctx.stroke();

        // Crisp label
        ctx.font =
          n.kind === 'tag'
            ? '500 11px "Plus Jakarta Sans", sans-serif'
            : isSelected || isHovered || isActive
            ? '600 12.5px "Plus Jakarta Sans", sans-serif'
            : '500 11.5px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle =
          n.kind === 'tag'
            ? darkTheme
              ? '#94A3B8'
              : '#4B5563'
            : darkTheme
            ? '#E6E8EC'
            : '#111827';
        const displayLabel = n.label.length > 28 ? `${n.label.slice(0, 26)}…` : n.label;
        ctx.fillText(displayLabel, n.x, n.y + radius + 6);
        ctx.restore();
      }

      ctx.restore();
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [darkTheme, filterQuery, hoveredNodeId, selectedNodeId, activeNoteId]);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const { x, y, scale } = transformRef.current;
    return {
      x: (clientX - rect.left - rect.width / 2 - x) / scale,
      y: (clientY - rect.top - rect.height / 2 - y) / scale,
    };
  };

  const hitTestNode = (wx: number, wy: number): GraphNode | null => {
    const nodes = nodesRef.current;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const radius = n.kind === 'tag' ? 10 : Math.min(20, 10 + n.degree * 1.4);
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= radius * radius) return n;
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const world = toWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (hit) {
      hit.fx = hit.x;
      hit.fy = hit.y;
      dragRef.current = {
        mode: 'node',
        nodeId: hit.id,
        startX: e.clientX,
        startY: e.clientY,
        originX: hit.x,
        originY: hit.y,
        moved: false,
      };
    } else {
      dragRef.current = {
        mode: 'pan',
        nodeId: null,
        startX: e.clientX,
        startY: e.clientY,
        originX: transformRef.current.x,
        originY: transformRef.current.y,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.mode === 'node' && drag.nodeId) {
      const node = nodesRef.current.find((n) => n.id === drag.nodeId);
      if (node) {
        const dx = (e.clientX - drag.startX) / transformRef.current.scale;
        const dy = (e.clientY - drag.startY) / transformRef.current.scale;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        node.fx = drag.originX + dx;
        node.fy = drag.originY + dy;
        node.x = node.fx;
        node.y = node.fy;
      }
      return;
    }
    if (drag.mode === 'pan') {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      transformRef.current.x = drag.originX + dx;
      transformRef.current.y = drag.originY + dy;
      return;
    }
    const world = toWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    setHoveredNodeId(hit ? hit.id : null);
    if (canvasRef.current) {
      canvasRef.current.style.cursor = hit ? 'pointer' : 'grab';
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    e.currentTarget.releasePointerCapture(e.pointerId);
    if (drag.mode === 'node' && drag.nodeId) {
      const node = nodesRef.current.find((n) => n.id === drag.nodeId);
      if (node) {
        if (!drag.moved) {
          setSelectedNodeId(node.id);
        }
        node.fx = null;
        node.fy = null;
      }
    } else if (drag.mode === 'pan' && !drag.moved) {
      setSelectedNodeId(null);
    }
    dragRef.current.mode = 'none';
    dragRef.current.nodeId = null;
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const world = toWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    if (hit && hit.kind === 'note' && hit.noteId) {
      onOpenNote(hit.noteId);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const next = Math.max(0.35, Math.min(2.6, transformRef.current.scale * factor));
    transformRef.current.scale = next;
    setZoomDisplay(Math.round(next * 100));
  };

  const adjustZoom = (delta: number) => {
    const next = Math.max(0.35, Math.min(2.6, transformRef.current.scale + delta));
    transformRef.current.scale = next;
    setZoomDisplay(Math.round(next * 100));
  };

  const resetView = () => {
    transformRef.current = { x: 0, y: 0, scale: 1 };
    setZoomDisplay(100);
  };

  return (
    <div className="flex flex-col h-full bg-[#FAFAFA] dark:bg-[#0F1115]">
      {/* Graph toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[#E5E7EB] dark:border-[#232732] bg-white dark:bg-[#12151B]">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-[#111827] dark:text-[#E6E8EC] whitespace-nowrap">
            Knowledge Graph
          </h2>
          <span className="text-xs text-[#6B7280] dark:text-[#848C9B] tabular-nums whitespace-nowrap">
            {graphData.nodes.filter((n) => n.kind === 'note').length} notes ·{' '}
            {graphData.wikiCount} wiki-links · {graphData.tagCount} tag links
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Highlight nodes…"
              className="w-40 pl-8 pr-2.5 py-1 text-xs rounded-md border border-[#E5E7EB] dark:border-[#232732] bg-[#FAFAFA] dark:bg-[#0F1115] text-[#111827] dark:text-[#E6E8EC] placeholder:text-[#6B7280] outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#F3F4F6] dark:bg-[#15181F] border border-[#E5E7EB] dark:border-[#232732]">
            <button
              type="button"
              onClick={() => setShowWikiLinks((v) => !v)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                showWikiLinks
                  ? 'bg-white dark:bg-[#232732] text-[#2563EB] dark:text-[#60A5FA] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#848C9B] hover:text-[#111827] dark:hover:text-[#E6E8EC]'
              }`}
            >
              Wiki-links
            </button>
            <button
              type="button"
              onClick={() => setShowTagLinks((v) => !v)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                showTagLinks
                  ? 'bg-white dark:bg-[#232732] text-[#111827] dark:text-[#E6E8EC] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#848C9B] hover:text-[#111827] dark:hover:text-[#E6E8EC]'
              }`}
            >
              Tags
            </button>
            <button
              type="button"
              onClick={() => setShowTagNodes((v) => !v)}
              disabled={!showTagLinks}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                showTagNodes && showTagLinks
                  ? 'bg-white dark:bg-[#232732] text-[#111827] dark:text-[#E6E8EC] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#848C9B] hover:text-[#111827] dark:hover:text-[#E6E8EC]'
              }`}
            >
              Tag hubs
            </button>
            <button
              type="button"
              onClick={() => setShowOrphans((v) => !v)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                showOrphans
                  ? 'bg-white dark:bg-[#232732] text-[#111827] dark:text-[#E6E8EC] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#848C9B] hover:text-[#111827] dark:hover:text-[#E6E8EC]'
              }`}
            >
              Unlinked
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close graph view"
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-[#E5E7EB] dark:border-[#232732] text-[#4B5563] dark:text-[#B1B7C3] hover:text-[#111827] dark:hover:text-[#E6E8EC] hover:bg-[#F3F4F6] dark:hover:bg-[#1D212B] transition-colors whitespace-nowrap cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Close
          </button>
        </div>
      </div>

      {/* Canvas area */}
      <div ref={containerRef} className="relative flex-1 min-h-0 overflow-hidden">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          onWheel={handleWheel}
          className="block w-full h-full touch-none"
        />

        {/* Quiet legend */}
        <div className="absolute left-4 bottom-4 flex items-center gap-4 px-3 py-1.5 rounded-lg bg-white/90 dark:bg-[#15181F]/90 backdrop-blur border border-[#E5E7EB] dark:border-[#232732] text-[11px] text-[#4B5563] dark:text-[#B1B7C3] pointer-events-none">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0.5 bg-[#2563EB] dark:bg-[#60A5FA]" />
            Wiki-link
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 border-t border-dashed border-[#6B7280]" />
            Shared tag
          </span>
          <span className="hidden sm:inline text-[#6B7280] dark:text-[#848C9B]">
            Drag nodes · Scroll to zoom · Double-click to open
          </span>
        </div>

        {/* Zoom controls */}
        <div className="absolute right-4 bottom-4 flex items-center gap-1 p-1 rounded-lg bg-white/90 dark:bg-[#15181F]/90 backdrop-blur border border-[#E5E7EB] dark:border-[#232732]">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => adjustZoom(-0.15)}
            className="p-1.5 rounded hover:bg-[#F3F4F6] dark:hover:bg-[#232732] text-[#4B5563] dark:text-[#B1B7C3] cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="px-1.5 text-[11px] font-medium tabular-nums text-[#4B5563] dark:text-[#B1B7C3] min-w-[38px] text-center">
            {zoomDisplay}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => adjustZoom(0.15)}
            className="p-1.5 rounded hover:bg-[#F3F4F6] dark:hover:bg-[#232732] text-[#4B5563] dark:text-[#B1B7C3] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Reset view"
            onClick={resetView}
            className="p-1.5 rounded hover:bg-[#F3F4F6] dark:hover:bg-[#232732] text-[#4B5563] dark:text-[#B1B7C3] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Node inspector drawer */}
        {inspectorData && (
          <div className="absolute right-4 top-4 w-72 max-h-[calc(100%-5rem)] overflow-y-auto folio-scroll rounded-xl bg-white/95 dark:bg-[#15181F]/95 backdrop-blur border border-[#E5E7EB] dark:border-[#232732] p-4 shadow-sm">
            {inspectorData.kind === 'tag' ? (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-semibold text-[#111827] dark:text-[#E6E8EC]">
                    {inspectorData.label}
                  </h3>
                  <span className="text-xs tabular-nums text-[#6B7280] dark:text-[#848C9B]">
                    {inspectorData.notes.length} notes
                  </span>
                </div>
                <div className="space-y-1">
                  {inspectorData.notes.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => onOpenNote(n.id)}
                      className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left text-xs rounded-md hover:bg-[#F3F4F6] dark:hover:bg-[#232732] text-[#111827] dark:text-[#E6E8EC] transition-colors cursor-pointer"
                    >
                      <span className="truncate">{n.title}</span>
                      <ArrowUpRight className="w-3 h-3 text-[#6B7280] shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div>
                <div className="text-[11px] text-[#6B7280] dark:text-[#848C9B] mb-1">
                  {inspectorData.folderLabel || 'Unfiled'}
                </div>
                <h3 className="text-sm font-semibold text-[#111827] dark:text-[#E6E8EC] mb-2 leading-snug">
                  {inspectorData.note.title}
                </h3>
                {inspectorData.note.tags.length > 0 && (
                  <p className="text-xs text-[#6B7280] dark:text-[#848C9B] mb-3">
                    {inspectorData.note.tags.map((t) => `#${t}`).join(' · ')}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => onOpenNote(inspectorData.note.id)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 mb-3 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors cursor-pointer"
                >
                  Open note
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>

                {inspectorData.outgoing.length > 0 && (
                  <div className="mb-3">
                    <div className="text-[11px] font-medium text-[#6B7280] dark:text-[#848C9B] mb-1">
                      Outgoing links ({inspectorData.outgoing.length})
                    </div>
                    <div className="space-y-0.5">
                      {inspectorData.outgoing.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => onOpenNote(n.id)}
                          className="w-full text-left px-2 py-1 text-xs rounded hover:bg-[#F3F4F6] dark:hover:bg-[#232732] text-[#2563EB] dark:text-[#60A5FA] truncate cursor-pointer"
                        >
                          {n.title}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {inspectorData.backlinks.length > 0 && (
                  <div>
                    <div className="text-[11px] font-medium text-[#6B7280] dark:text-[#848C9B] mb-1">
                      Backlinks ({inspectorData.backlinks.length})
                    </div>
                    <div className="space-y-0.5">
                      {inspectorData.backlinks.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => onOpenNote(n.id)}
                          className="w-full text-left px-2 py-1 text-xs rounded hover:bg-[#F3F4F6] dark:hover:bg-[#232732] text-[#4B5563] dark:text-[#B1B7C3] truncate cursor-pointer"
                        >
                          {n.title}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
