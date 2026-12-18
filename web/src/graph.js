// 3D 星图视图：服务端已算好坐标，前端只负责呈现、取景、交互和标签叠加。
//
// 性能（v2）：不再给每个节点/每条边建独立对象，也不再上 UnrealBloom：
//   · 节点 → 两个 THREE.Points（共享一份几何，自定义着色器；核心 1 个 draw call、光晕 1 个）
//   · 连线 → 一个 THREE.LineSegments（顶点色，1 个 draw call；颜色随状态改写）
//   · 选中环 / 矛盾环 → 极少量的 Sprite；标签 → DOM 叠加（沿用 v1 的取位算法）
//   · 拾取（hover/click）用屏幕投影自己算，不再依赖 three 的射线求交（也不建 498 个 Mesh）
// 498 页 / 1154 边下 draw call 从 ~2600 降到个位数，帧时间主要只剩标签投影。

import ForceGraph3D from '3d-force-graph';
import * as THREE from 'three';
import {
  el,
  escapeHtml,
  TYPE_LABELS,
  TYPE_FALLBACK_COLOR,
  DEFAULT_PALETTE,
  isPalette,
  typeColor,
  conflictColor,
  accentColor,
} from './util.js';
import { ensureGraphDensity, groupGraphEdges } from '../../lib/host/graph-density.js';

const BACKGROUND = '#070C13';
// 选中 / 高亮描边色跟配色方案走：冰河=琥珀 #FFC53D，炉火/双极=冰白（见 util.js ACCENT_COLORS，
// 以及调色盘里对 selection 的覆盖）。
// 只用在选中环上；矛盾环是另一套色（conflictTint），两者互不影响。
let accentTint = new THREE.Color(accentColor(DEFAULT_PALETTE));
// 「有矛盾」的强调色跟配色方案走：冰河=正红、炉火=冷青、双极=朱红（见 util.js CONFLICT_COLORS）。
let conflictTint = new THREE.Color(conflictColor(DEFAULT_PALETTE));
const FALLBACK_COLOR = new THREE.Color(TYPE_FALLBACK_COLOR);
const DEPRECATED_COLOR = new THREE.Color('#556273');
const LINK_BASE = new THREE.Color('#84A2C0');
const LINK_HOT = new THREE.Color('#BFF3FF');
const LINK_MID = new THREE.Color('#5FC6E0');
// 默认（无选中 / 无点亮 / 无隔离）时连线的亮度：互链更亮，单向更暗。
// 数值是写进顶点色的缩放系数（与旧版统一用 0.1 的基线同一套视觉权重）。
const LINK_MUTUAL_SCALE = 0.16;
const LINK_ONE_WAY_SCALE = 0.08;

/** 节点着色器：aSize 是「参考距离下的像素直径」，uReference 让远近缩放可控。 */
const POINT_VERT = `
attribute float aSize;
attribute vec3 aColor;
attribute float aAlpha;
uniform float uPixelRatio;
uniform float uReference;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float size = aSize * uPixelRatio * (uReference / max(1.0, -mv.z));
  gl_PointSize = clamp(size, 0.0, 96.0);
  gl_Position = projectionMatrix * mv;
}`;

const POINT_FRAG_CORE = `
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r = length(d);
  float a = smoothstep(0.5, 0.36, r);
  if (a < 0.02) discard;
  // 边缘环带（r 0.36→0.5）向深色 #0B1118 压 60%：每个节点自带一圈约 1px 的深色描边。
  // 冰蓝白 / 冷灰这类亮色在密集重叠处也能切出边界；alpha 仍走原来的淡出曲线，
  // 光晕层（POINT_FRAG_HALO）不加描边，所以远处仍是柔光而不是硬边。
  float rim = smoothstep(0.36, 0.5, r);
  vec3 edge = mix(vColor, vec3(0.043, 0.067, 0.094), rim * 0.6);
  gl_FragColor = vec4(edge, vAlpha * a);
}`;

const POINT_FRAG_HALO = `
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r = length(d);
  float a = pow(smoothstep(0.5, 0.0, r), 1.7);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, vAlpha * a * 0.5);
}`;

/** 选中环 / 矛盾环共用的圆环贴图；矛盾环用更粗的一版（红色仍是图里唯一的强调色）。 */
function ringTexture({ lineWidth = 2.6, blur = 4 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = lineWidth;
  g.shadowColor = 'rgba(255,255,255,0.75)';
  g.shadowBlur = blur;
  g.beginPath();
  g.arc(64, 64, 48, 0, Math.PI * 2);
  g.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * @param {Object} opts
 * @param {HTMLElement} opts.mount
 * @param {HTMLElement} opts.labelLayer
 * @param {(node: any) => void} opts.onNodeClick
 * @param {() => void} opts.onBackgroundClick
 * @param {boolean} [opts.reducedMotion]
 */
export function createGraphView({ mount, labelLayer, onNodeClick, onBackgroundClick, reducedMotion = false }) {
  const ringTex = ringTexture();
  const conflictRingTex = ringTexture({ lineWidth: 3.8, blur: 5 });
  let byId = new Map();
  let nodes = [];
  /** 当前可见（默认主干 + 焦点展开）的无向连线。 */
  let links = [];
  /** 全量无向连线（双向互链已合并）；每条带 weight / backbone / mutual。 */
  let allPairs = [];
  /** 全量有向边（原始 graph.edges，带 weight / backbone），只用于计数与判断。 */
  let allEdges = [];
  /** 「显示全部关系」开关；默认关（只画 2 跳主干）。 */
  let showAllPairs = false;
  let hubs = new Set();
  let selectedId = null;
  let lit = new Set();
  let nearLit = new Set();
  let isolated = null;
  let labelsOn = true;
  let dim = 3;
  let rotatePreferred = !reducedMotion;
  let rotate = rotatePreferred;
  let hovered = null;
  let labelEls = new Map();
  let labelTimer = 0;
  let rafId = 0;
  let disposed = false;
  let sceneRadius = 100;
  /** 当前配色方案（'a' 标准 / 'b' 暖色）；切换只重算颜色缓冲，不重建几何。 */
  let palette = DEFAULT_PALETTE;

  const Graph = new ForceGraph3D(mount, { controlType: 'orbit' })
    .backgroundColor(BACKGROUND)
    .showNavInfo(false)
    .nodeId('id')
    .nodeVisibility(false)
    .linkVisibility(false)
    .d3AlphaDecay(0.05)
    .warmupTicks(0)
    .cooldownTicks(0)
    .enableNodeDrag(false);

  const scene = Graph.scene();
  const pixelRatio = () => Math.min(1.5, window.devicePixelRatio || 1);

  function makePoints(fragmentShader, order) {
    const geometry = new THREE.BufferGeometry();
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: pixelRatio() },
        uReference: { value: 470 },
      },
      vertexShader: POINT_VERT,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
    });
    const points = new THREE.Points(geometry, material);
    points.renderOrder = order;
    points.frustumCulled = false;
    scene.add(points);
    return points;
  }

  const haloPoints = makePoints(POINT_FRAG_HALO, 1);
  const corePoints = makePoints(POINT_FRAG_CORE, 2);

  const linkGeometry = new THREE.BufferGeometry();
  const linkMaterial = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 1,
    depthWrite: false,
  });
  const linkSegments = new THREE.LineSegments(linkGeometry, linkMaterial);
  linkSegments.frustumCulled = false;
  scene.add(linkSegments);

  /** 选中环 / 矛盾环（数量极少，用 Sprite 最省事）。 */
  const selectedRing = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: ringTex, color: accentTint, transparent: true, opacity: 0, depthWrite: false }),
  );
  selectedRing.renderOrder = 3;
  scene.add(selectedRing);
  const conflictRings = new Map();

  /**
   * 把「选中 / 高亮」的描边色同步到当前配色方案：
   *   · 图里的选中环材质色（就地改，不重建 Sprite）
   *   · DOM 标签的选中胶囊（.lbl.is-selected 读 var(--selection-accent)，见 styles.css）
   * 两处是同一个语义，必须同色；颜色只从 util.js 的 ACCENT_COLORS 来。
   */
  function syncSelectionAccent() {
    const hex = accentColor(palette);
    accentTint = new THREE.Color(hex);
    selectedRing.material.color.set(accentTint);
    document.documentElement.style.setProperty('--selection-accent', hex);
  }
  syncSelectionAccent();

  // ── 工具提示 ──
  const tooltip = el('div', 'graph-tooltip');
  tooltip.hidden = true;
  mount.append(tooltip);

  // ── 尺寸 ──
  function syncSize() {
    const w = mount.clientWidth;
    const h = mount.clientHeight;
    if (!w || !h) return;
    if (Graph.width() === w && Graph.height() === h) return;
    Graph.width(w).height(h);
    const ratio = pixelRatio();
    haloPoints.material.uniforms.uPixelRatio.value = ratio;
    corePoints.material.uniforms.uPixelRatio.value = ratio;
  }
  syncSize();
  const resizeObserver = new ResizeObserver(() => {
    syncSize();
    scheduleLabelRefresh();
  });
  resizeObserver.observe(mount);

  const controls = Graph.controls();
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.autoRotate = rotate;
  controls.autoRotateSpeed = 0.42;
  controls.minDistance = 40;
  controls.maxDistance = 1600;

  // ── 相机补间 ──
  // 不用 three-forcegraph 自带的 cameraPosition 过渡：它是线性插值并且会被 OrbitControls 的
  // 阻尼二次修正，实测前几帧跳得厉害（点节点「一顿一顿」就是这个）。这里自己做 easeInOutCubic。
  let cameraTween = null;
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  function moveCamera(position, target, duration = 700) {
    if (disposed) return;
    const camera = Graph.camera();
    const fromPos = camera.position.clone();
    const fromTarget = controls.target.clone();
    const toPos = new THREE.Vector3(position.x, position.y, position.z);
    const toTarget = new THREE.Vector3(target.x, target.y, target.z);
    if (reducedMotion || duration <= 0) {
      cameraTween = null;
      camera.position.copy(toPos);
      controls.target.copy(toTarget);
      controls.update();
      return;
    }
    cameraTween = { fromPos, toPos, fromTarget, toTarget, start: performance.now(), duration };
  }

  function stepCameraTween(now) {
    if (!cameraTween) return;
    const progress = Math.min(1, (now - cameraTween.start) / cameraTween.duration);
    const eased = easeInOutCubic(progress);
    const camera = Graph.camera();
    camera.position.lerpVectors(cameraTween.fromPos, cameraTween.toPos, eased);
    controls.target.lerpVectors(cameraTween.fromTarget, cameraTween.toTarget, eased);
    controls.update();
    if (progress >= 1) cameraTween = null;
  }

  controls.addEventListener('start', () => {
    // 用户自己拖了镜头：放弃正在进行的补间，别抢
    cameraTween = null;
  });

  // ── 几何缓冲 ──
  /** @type {{positions:Float32Array, colors:Float32Array, sizes:Float32Array, alphas:Float32Array}|null} */
  let nodeBuffers = null;
  /** @type {{positions:Float32Array, colors:Float32Array}|null} */
  let linkBuffers = null;
  let nodePositions = null;
  let linkPositions = null;

  function rebuildNodeGeometry() {
    const count = nodes.length;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const node = nodes[i];
      positions[i * 3] = node.x;
      positions[i * 3 + 1] = node.y;
      positions[i * 3 + 2] = node.z;
      const color = node.__color || FALLBACK_COLOR;
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
      sizes[i] = node.__size || 4;
      alphas[i] = 1;
    }
    nodePositions = positions;
    for (const points of [haloPoints, corePoints]) {
      const geometry = points.geometry;
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
      geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
      geometry.computeBoundingSphere();
    }
    const alphaTargets = new Float32Array(count);
    nodeBuffers = { positions, colors, sizes, alphas, alphaTargets, baseColors: new Float32Array(count * 3) };
  }

  /** 只重建连线缓冲（悬停 / 选中展开隐藏边、切换「全部关系」时用；节点缓冲不动）。 */
  function rebuildLinkGeometry() {
    const edgeCount = links.length;
    const linkPos = new Float32Array(edgeCount * 6);
    const linkCol = new Float32Array(edgeCount * 6);
    linkPositions = linkPos;
    links.forEach((link, index) => {
      const a = byId.get(link.source.id ?? link.source);
      const b = byId.get(link.target.id ?? link.target);
      if (!a || !b) return;
      linkPos[index * 6] = a.x;
      linkPos[index * 6 + 1] = a.y;
      linkPos[index * 6 + 2] = a.z;
      linkPos[index * 6 + 3] = b.x;
      linkPos[index * 6 + 4] = b.y;
      linkPos[index * 6 + 5] = b.z;
    });
    linkGeometry.setAttribute('position', new THREE.BufferAttribute(linkPos, 3));
    linkGeometry.setAttribute('color', new THREE.BufferAttribute(linkCol, 3));
    linkGeometry.computeBoundingSphere();
    linkBuffers = {
      positions: linkPos,
      colors: linkCol,
      baseColors: new Float32Array(edgeCount * 6),
      scales: new Float32Array(edgeCount).fill(1),
      scaleTargets: new Float32Array(edgeCount).fill(1),
    };
  }

  function rebuildGeometry() {
    rebuildNodeGeometry();
    rebuildLinkGeometry();
  }

  // ── 连线可见集（降密） ──
  //
  // 默认只画 backbone（2 跳骨架，双向互链全部保留；单向弱边若已有 ≤2 跳路径则隐藏）。
  // 选中 / 悬停某个页面时，把它的**全部原始关系**临时加入可见集（含隐藏的单向边）；
  // 「全部关系」开关打开时回到全量无向线（1280 对；数据层的 1942 条有向边仍在 graph.edges 里）。
  function computeVisibleLinks() {
    if (showAllPairs) return allPairs;
    const focus = selectedId || hovered?.id || null;
    if (!focus) return allPairs.filter((pair) => pair.backbone);
    return allPairs.filter((pair) => pair.backbone || pair.source === focus || pair.target === focus);
  }

  /** 与当前 links 比较；变了就只重建连线缓冲。返回是否变过。 */
  function syncVisibleLinks() {
    const next = computeVisibleLinks();
    if (next.length === links.length && next.every((pair, index) => pair === links[index])) return false;
    links = next;
    if (nodeBuffers) rebuildLinkGeometry();
    return true;
  }

  /** 可见集变化后刷新视觉（变了就不做 260ms 补间，避免新缓冲从满亮度闪一下）。 */
  function refreshAfterVisibilityChange() {
    const changed = syncVisibleLinks();
    applyVisualState({ tween: !changed });
    return changed;
  }

  /** 写回节点位置（2D 压平 / 3D 还原）。 */
  function syncNodePositions() {
    if (!nodePositions) return;
    for (let i = 0; i < nodes.length; i += 1) {
      nodePositions[i * 3] = nodes[i].x;
      nodePositions[i * 3 + 1] = nodes[i].y;
      nodePositions[i * 3 + 2] = nodes[i].z;
    }
    haloPoints.geometry.attributes.position.needsUpdate = true;
    corePoints.geometry.attributes.position.needsUpdate = true;
    if (linkPositions) {
      links.forEach((link, index) => {
        const a = byId.get(link.source.id ?? link.source);
        const b = byId.get(link.target.id ?? link.target);
        if (!a || !b) return;
        linkPositions[index * 6] = a.x;
        linkPositions[index * 6 + 1] = a.y;
        linkPositions[index * 6 + 2] = a.z;
        linkPositions[index * 6 + 3] = b.x;
        linkPositions[index * 6 + 4] = b.y;
        linkPositions[index * 6 + 5] = b.z;
      });
      linkGeometry.attributes.position.needsUpdate = true;
    }
  }

  // ── 视觉状态 ──
  function nearSelected() {
    if (!selectedId) return new Set();
    const set = new Set([selectedId]);
    for (const link of links) {
      const a = link.source.id ?? link.source;
      const b = link.target.id ?? link.target;
      if (a === selectedId) set.add(b);
      if (b === selectedId) set.add(a);
    }
    return set;
  }

  function isDimmed(node) {
    if (!node) return false;
    if (isolated && node.type !== isolated) return true;
    if (selectedId && node.id !== selectedId) return !nearSelected().has(node.id);
    return false;
  }

  function nodeAlpha(node) {
    if (isDimmed(node)) return 0.24;
    if (lit.has(node.id)) return 1;
    if (selectedId === node.id || hovered?.id === node.id) return 1;
    return 0.92;
  }

  function nodeSize(node) {
    if (node.type === 'Overview') return 8;
    const degree = (node.inDegree || 0) + (node.outDegree || 0);
    return Math.min(12, 5 + Math.log2(1 + degree) * 1.3);
  }

  // ── 视觉过渡 ──
  // 选中压暗、类型隔离、悬停高亮都要 260ms 补间：写「目标值」，由 frame() 逐帧插值到「当前值」。
  const TWEEN_MS = 260;
  let visualTween = null;

  const lerp = (a, b, t) => a + (b - a) * t;

  function writeLinkColors() {
    if (!linkBuffers) return;
    const { baseColors, scales, colors } = linkBuffers;
    for (let i = 0; i < links.length; i += 1) {
      const scale = scales[i];
      for (let k = 0; k < 2; k += 1) {
        const src = (i * 2 + k) * 3;
        colors[src] = baseColors[src] * scale;
        colors[src + 1] = baseColors[src + 1] * scale;
        colors[src + 2] = baseColors[src + 2] * scale;
      }
    }
    linkGeometry.attributes.color.needsUpdate = true;
  }

  function applyVisualState({ tween = true } = {}) {
    nearLit = new Set();
    for (const link of links) {
      const a = link.source.id ?? link.source;
      const b = link.target.id ?? link.target;
      if (lit.has(a)) nearLit.add(b);
      if (lit.has(b)) nearLit.add(a);
    }
    if (nodeBuffers) {
      const { baseColors, colors, alphaTargets } = nodeBuffers;
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        const color = node.status === 'deprecated' ? DEPRECATED_COLOR : node.__color || FALLBACK_COLOR;
        baseColors[i * 3] = color.r;
        baseColors[i * 3 + 1] = color.g;
        baseColors[i * 3 + 2] = color.b;
        const isHot =
          node.status !== 'deprecated' && (lit.has(node.id) || selectedId === node.id || hovered?.id === node.id);
        colors[i * 3] = isHot ? Math.min(1, color.r * 1.25) : color.r;
        colors[i * 3 + 1] = isHot ? Math.min(1, color.g * 1.25) : color.g;
        colors[i * 3 + 2] = isHot ? Math.min(1, color.b * 1.25) : color.b;
        alphaTargets[i] = nodeAlpha(node);
      }
      for (const points of [haloPoints, corePoints]) points.geometry.attributes.aColor.needsUpdate = true;
    }
    if (linkBuffers) {
      const { baseColors, scaleTargets } = linkBuffers;
      const focusId = selectedId || hovered?.id || null;
      links.forEach((link, index) => {
        const a = link.source.id ?? link.source;
        const b = link.target.id ?? link.target;
        // 默认层级：互链亮、单向暗（数值是写进顶点色的缩放系数）。
        const baseScale = link.mutual ? LINK_MUTUAL_SCALE : LINK_ONE_WAY_SCALE;
        let color = LINK_BASE;
        let scale = baseScale;
        if (selectedId) {
          const related = a === selectedId || b === selectedId;
          color = related ? LINK_HOT : LINK_BASE;
          scale = related ? 1 : 0.05;
        } else if (isolated) {
          const inA = byId.get(a)?.type === isolated;
          const inB = byId.get(b)?.type === isolated;
          scale = inA && inB ? 0.6 : 0.06;
        } else if (lit.size > 0) {
          const hot = lit.has(a) && lit.has(b);
          const mid = lit.has(a) || lit.has(b);
          color = hot ? LINK_HOT : mid ? LINK_MID : LINK_BASE;
          scale = hot ? 1 : mid ? 0.75 : baseScale;
        } else if (focusId) {
          // 悬停展开：该页面的全部关系（含刚展开的隐藏边）亮起来，其余维持基础层级。
          const related = a === focusId || b === focusId;
          color = related ? LINK_MID : LINK_BASE;
          scale = related ? 0.7 : baseScale;
        }
        for (let k = 0; k < 2; k += 1) {
          baseColors[(index * 2 + k) * 3] = color.r;
          baseColors[(index * 2 + k) * 3 + 1] = color.g;
          baseColors[(index * 2 + k) * 3 + 2] = color.b;
        }
        scaleTargets[index] = scale;
      });
    }

    // 起始补间 / 直接落位
    const animate = tween && !reducedMotion && nodeBuffers;
    if (animate) {
      visualTween = {
        start: performance.now(),
        fromAlpha: Float32Array.from(nodeBuffers.alphas),
        fromLink: linkBuffers ? Float32Array.from(linkBuffers.scales) : null,
      };
    } else {
      visualTween = null;
      if (nodeBuffers) {
        nodeBuffers.alphas.set(nodeBuffers.alphaTargets);
        for (const points of [haloPoints, corePoints]) points.geometry.attributes.aAlpha.needsUpdate = true;
      }
      if (linkBuffers) {
        linkBuffers.scales.set(linkBuffers.scaleTargets);
        writeLinkColors();
      }
    }

    const selectedNode = selectedId ? byId.get(selectedId) : null;
    selectedRing.material.opacity = selectedNode ? 0.9 : 0;
    if (selectedNode) {
      selectedRing.position.set(selectedNode.x, selectedNode.y, selectedNode.z);
      const scale = nodeSize(selectedNode) * 2.1;
      selectedRing.scale.set(scale, scale, 1);
    }
    for (const node of nodes) {
      if (node.lamp !== 'red') continue;
      let sprite = conflictRings.get(node.id);
      if (!sprite) {
        sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: conflictRingTex,
            color: conflictTint,
            transparent: true,
            opacity: 0.5,
            depthWrite: false,
          }),
        );
        sprite.renderOrder = 3;
        scene.add(sprite);
        conflictRings.set(node.id, sprite);
      }
      sprite.position.set(node.x, node.y, node.z);
      const scale = nodeSize(node) * 1.9;
      sprite.scale.set(scale, scale, 1);
      // 正红 #FF3B30 在深底上比原来的粉红更跳，环本身不用那么实，靠颜色区分就够了。
      sprite.material.opacity = isDimmed(node) ? 0.16 : 0.62;
    }
    scheduleLabelRefresh();
  }

  function stepVisualTween(now) {
    if (!visualTween) return;
    const progress = Math.min(1, (now - visualTween.start) / TWEEN_MS);
    const eased = 1 - Math.pow(1 - progress, 3);
    if (nodeBuffers) {
      const { alphas, alphaTargets } = nodeBuffers;
      const from = visualTween.fromAlpha;
      for (let i = 0; i < alphas.length; i += 1) alphas[i] = lerp(from[i], alphaTargets[i], eased);
      for (const points of [haloPoints, corePoints]) points.geometry.attributes.aAlpha.needsUpdate = true;
    }
    if (linkBuffers && visualTween.fromLink) {
      const { scales, scaleTargets } = linkBuffers;
      const from = visualTween.fromLink;
      for (let i = 0; i < scales.length; i += 1) scales[i] = lerp(from[i], scaleTargets[i], eased);
      writeLinkColors();
    }
    if (progress >= 1) visualTween = null;
  }

  // ── 坐标（服务端 layout.js 预计算） ──
  //
  // 布局算法在服务端：均匀黄金螺旋点阵 + 按页面链接的连通性分配（相连的页挨得近），
  // 所以客户端**不再按类型球冠重排**，直接吃 graph 节点上的 x/y/z。
  // 只有旧数据缺坐标时才用同一套点阵兜底（按节点顺序铺满球面，保持「没有窟窿」的观感）。
  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
  /** 球半径系数：与服务端 layout.js 的 R = 15·cbrt(N) 保持一致。 */
  const SCENE_RADIUS_FACTOR = 15;

  /** 单位球面黄金螺旋点（与服务端同款）；只用于缺坐标兜底。 */
  function spiralPoint(index, count) {
    const y = count === 1 ? 0 : 1 - (2 * (index + 0.5)) / count;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = GOLDEN_ANGLE * index;
    return new THREE.Vector3(Math.cos(theta) * ring, y, Math.sin(theta) * ring);
  }

  /**
   * 采用服务端坐标；缺坐标的节点按黄金螺旋点阵兜底（按节点顺序铺开，不破坏均匀性）。
   *
   * 镜头半径取「实际坐标里最远的节点」：新布局正好是 R = 15·cbrt(N)，
   * 旧数据（比如演示库里按类型分组的坐标）也不会被切出画面。
   * @param {any[]} list
   * @returns {number} 镜头用的场景半径
   */
  function applyServerLayout(list) {
    const count = list.length;
    if (!count) return 1;
    const fallbackRadius = SCENE_RADIUS_FACTOR * Math.cbrt(count);
    let extent = 0;
    list.forEach((node, index) => {
      if (!Number.isFinite(node.x) || !Number.isFinite(node.y) || !Number.isFinite(node.z)) {
        const point = spiralPoint(index, count).multiplyScalar(fallbackRadius);
        node.x = point.x;
        node.y = point.y;
        node.z = point.z;
      }
      extent = Math.max(extent, Math.hypot(node.x, node.y, node.z));
    });
    return extent > 0 ? extent : 1;
  }

  /** 本地兜底：每个类型里入度最高的页（并列取 id 字典序最小）当作该类型的枢纽（只为标签优先级）。 */
  function computeTypeHubs(list) {
    const best = new Map();
    const degree = (node) => (node.inDegree || 0) + (node.outDegree || 0);
    for (const node of list) {
      const type = node.type || '';
      const current = best.get(type);
      if (!current) {
        best.set(type, node);
        continue;
      }
      const a = degree(node);
      const b = degree(current);
      if (a > b || (a === b && node.id < current.id)) best.set(type, node);
    }
    return new Set([...best.values()].map((node) => node.id));
  }

  /** 枢纽页：优先用后端 graph.hubs（type→id 映射 / id 数组都认），没有就本地按类型算。 */
  function resolveHubs(graph, list) {
    const raw = graph?.hubs;
    const picked = new Set();
    if (Array.isArray(raw)) {
      for (const id of raw) if (typeof id === 'string') picked.add(id);
    } else if (raw && typeof raw === 'object') {
      for (const value of Object.values(raw)) if (typeof value === 'string') picked.add(value);
    }
    const known = new Set(list.map((node) => node.id));
    const valid = [...picked].filter((id) => known.has(id));
    return valid.length ? new Set(valid) : computeTypeHubs(list);
  }

  // ── 数据 ──
  function setData(graph) {
    nodes = (graph.nodes || []).map((node) => ({
      ...node,
      // 类型色来自 util.js 的两套色板（红/白留给状态灯），未知类型回落灰蓝。
      __color: new THREE.Color(typeColor(node.type, palette)),
      __size: 0,
    }));
    // 坐标来自服务端布局；缺坐标时补到黄金螺旋点阵上（见 applyServerLayout）。
    sceneRadius = applyServerLayout(nodes);
    for (const node of nodes) {
      node.fx = node.x;
      node.fy = node.y;
      node.fz = node.z;
      node.__z = node.z;
      node.__size = nodeSize(node);
    }
    byId = new Map(nodes.map((node) => [node.id, node]));
    hubs = resolveHubs(graph, nodes);
    // 节点集合变了（新增 / 删除页）：把已经不存在的旧标签摘掉，避免它们留在旧坐标上。
    for (const [id, element] of labelEls) {
      if (byId.has(id)) continue;
      element.remove();
      labelEls.delete(id);
    }
    // 降密：双向互链合并成一条无向线；默认只画 2 跳主干（weight / backbone 由后端算好；
    // 旧 graph.json / 夹具缺字段时用同一份纯函数兜底，至少按互链 + 共同邻居算）。
    allEdges = ensureGraphDensity(graph.edges || []);
    allPairs = groupGraphEdges(allEdges);
    links = computeVisibleLinks();
    controls.minDistance = sceneRadius * 0.8;
    controls.maxDistance = sceneRadius * 6;
    // 内部 ForceGraph 的 links 只作数据占位（linkVisibility(false)，实际线由我们的缓冲画）。
    Graph.graphData({ nodes: [...nodes], links: allPairs.map((pair) => ({ source: pair.source, target: pair.target })) });
    rebuildGeometry();
    applyVisualState({ tween: false });
    scheduleLabelRefresh();
    setTimeout(() => {
      syncSize();
      resetView(!reducedMotion);
    }, 140);
    setTimeout(() => {
      syncSize();
      resetView(false);
    }, 900);
  }

  // ── 标签（DOM 叠加） ──
  function labelBudget() {
    if (nodes.length > 300) return 7;
    if (nodes.length > 120) return 8;
    if (nodes.length > 40) return 12;
    return 10;
  }

  function isPriorityLabel(node) {
    return (
      hubs.has(node.id) ||
      selectedId === node.id ||
      lit.has(node.id) ||
      hovered?.id === node.id
    );
  }

  function labelPriority(node) {
    if (selectedId === node.id) return 100;
    if (lit.has(node.id)) return 80;
    if (hovered?.id === node.id) return 70;
    if (hubs.has(node.id)) return 60;
    if (node.type === 'Overview') return 50;
    return 10;
  }

  function nearestLabelIds() {
    const camera = Graph.camera();
    const rank = [];
    for (const node of nodes) {
      if (isPriorityLabel(node) || isDimmed(node)) continue;
      const dx = node.x - camera.position.x;
      const dy = node.y - camera.position.y;
      const dz = node.z - camera.position.z;
      rank.push({ id: node.id, distance: dx * dx + dy * dy + dz * dz });
    }
    rank.sort((a, b) => a.distance - b.distance);
    return new Set(rank.slice(0, labelBudget()).map((item) => item.id));
  }

  function updateLabelSet() {
    if (disposed) return;
    const nearest = labelsOn ? nearestLabelIds() : new Set();
    const wanted = new Set();
    for (const node of nodes) {
      const want = labelsOn && !isDimmed(node) && (isPriorityLabel(node) || nearest.has(node.id));
      if (want) wanted.add(node.id);
      let element = labelEls.get(node.id);
      if (want && !element) {
        element = el('div', hubs.has(node.id) ? 'lbl lbl-hub' : 'lbl', node.title || node.id);
        element.dataset.id = node.id;
        labelLayer.append(element);
        labelEls.set(node.id, element);
      } else if (!want && element) {
        element.remove();
        labelEls.delete(node.id);
      }
      if (element && want) {
        element.classList.toggle('is-selected', selectedId === node.id);
        element.classList.toggle('is-lit', lit.has(node.id) || hovered?.id === node.id);
      }
    }
    void wanted;
    positionLabels();
  }

  function scheduleLabelRefresh() {
    if (labelTimer) return;
    labelTimer = requestAnimationFrame(() => {
      labelTimer = 0;
      updateLabelSet();
    });
  }

  function overlaps(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  const tmpV = new THREE.Vector3();

  function positionLabels() {
    if (!labelEls.size) return;
    const camera = Graph.camera();
    const width = mount.clientWidth;
    const height = mount.clientHeight;
    const ordered = [];
    for (const id of labelEls.keys()) {
      const node = byId.get(id);
      if (node) ordered.push(node);
    }
    ordered.sort((a, b) => labelPriority(b) - labelPriority(a) || (b.inDegree || 0) - (a.inDegree || 0));
    const placed = [];
    for (const node of ordered) {
      const element = labelEls.get(node.id);
      if (!element) continue;
      tmpV.set(node.x, node.y, node.z).project(camera);
      if (tmpV.z > 1 || tmpV.z < -1) {
        element.style.visibility = 'hidden';
        continue;
      }
      const x = (tmpV.x * 0.5 + 0.5) * width;
      const y = (-tmpV.y * 0.5 + 0.5) * height - 9;
      // 用标签的**真实盒尺寸**做碰撞检测（字号下实际行高约 20px，按估算的 16px 会漏掉纵向重叠）；
      // 每个标签只量一次并缓存，文本不变就不会重复触发排版。
      if (element.__w == null) {
        const measured = element.offsetWidth;
        element.__w = measured > 0 ? measured : Math.min(220, (node.title || node.id).length * 12 + 16);
      }
      if (element.__h == null) element.__h = element.offsetHeight || 16;
      const w = element.__w;
      const h = element.__h;
      const rect = { left: x - w / 2, top: y - h, right: x + w / 2, bottom: y };
      let blocked = false;
      for (const other of placed) {
        if (overlaps(rect, other)) {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        element.style.visibility = 'hidden';
        continue;
      }
      placed.push(rect);
      element.style.visibility = '';
      element.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }

  // ── 拾取（屏幕投影，不用射线） ──
  function screenRadius(node) {
    const camera = Graph.camera();
    const distance = tmpV.set(node.x, node.y, node.z).distanceTo(camera.position);
    const fov = (camera.fov * Math.PI) / 180;
    const pixels = (2 * Math.tan(fov / 2) * distance) / Math.max(1, mount.clientHeight);
    return ((node.__size || 4) / 2) / Math.max(0.0001, pixels);
  }

  function pickNode(clientX, clientY) {
    const rect = mount.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const camera = Graph.camera();
    let best = null;
    let bestDistance = Infinity;
    for (const node of nodes) {
      tmpV.set(node.x, node.y, node.z).project(camera);
      if (tmpV.z < -1 || tmpV.z > 1) continue;
      const sx = (tmpV.x * 0.5 + 0.5) * rect.width;
      const sy = (-tmpV.y * 0.5 + 0.5) * rect.height;
      const distance = Math.hypot(sx - x, sy - y);
      const threshold = Math.max(8, screenRadius(node) + 6);
      if (distance <= threshold && distance < bestDistance) {
        best = node;
        bestDistance = distance;
      }
    }
    return best;
  }

  let pointerDown = null;
  let pickFrame = 0;
  let lastPointer = null;
  let dragging = false;

  mount.addEventListener('pointerdown', (event) => {
    pointerDown = { x: event.clientX, y: event.clientY };
    dragging = false;
  });
  mount.addEventListener('pointermove', (event) => {
    if (pointerDown && Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y) > 4) {
      dragging = true;
    }
    lastPointer = { x: event.clientX, y: event.clientY };
    if (pickFrame) return;
    pickFrame = requestAnimationFrame(() => {
      pickFrame = 0;
      const node = lastPointer ? pickNode(lastPointer.x, lastPointer.y) : null;
      const next = node ? node.id : null;
      if (next !== (hovered?.id || null)) {
        hovered = node;
        mount.style.cursor = node ? 'pointer' : 'grab';
        // 悬停会临时展开该页面的全部关系（含默认隐藏的弱边），可见集可能变化。
        refreshAfterVisibilityChange();
      }
      if (node && lastPointer) {
        tooltip.hidden = false;
        tooltip.innerHTML = nodeTooltip(node);
        const rect = mount.getBoundingClientRect();
        tooltip.style.transform = `translate(${Math.round(lastPointer.x - rect.left + 14)}px, ${Math.round(lastPointer.y - rect.top + 12)}px)`;
      } else {
        tooltip.hidden = true;
      }
    });
  });
  mount.addEventListener('pointerleave', () => {
    hovered = null;
    tooltip.hidden = true;
    mount.style.cursor = 'grab';
    refreshAfterVisibilityChange();
  });
  // 兜底：指针在窗口外松开 / 窗口失焦时，别让「按下中」的状态粘住（否则下一次拖拽会被当成点击，
  // 观感就是「球突然拖不动了」）。重置我们自己的手势状态并恢复默认光标。
  const resetPointerState = () => {
    pointerDown = null;
    dragging = false;
    const hadHover = Boolean(hovered);
    hovered = null;
    tooltip.hidden = true;
    if (typeof window !== 'undefined') mount.style.cursor = 'grab';
    if (hadHover && !selectedId) refreshAfterVisibilityChange();
  };
  // 注意：不能在 window 的 capture 阶段监听 pointerup 去重置 —— 那会先于 mount 上的点击判定执行，
  // 把 pointerDown 提前清掉，导致「点节点打开详情」失效（别加回去）。
  window.addEventListener('pointercancel', resetPointerState, true);
  window.addEventListener('blur', resetPointerState);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') resetPointerState();
  });
  // 画布本身也不接受原生拖拽（防止从 canvas 上起来的 drag 抢走指针）。
  mount.addEventListener('dragstart', (event) => event.preventDefault());
  mount.addEventListener('pointerup', (event) => {
    const start = pointerDown;
    pointerDown = null;
    if (dragging || !start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
    const node = pickNode(event.clientX, event.clientY);
    if (node) onNodeClick?.(node);
    else onBackgroundClick?.();
  });

  function nodeTooltip(node) {
    const type = TYPE_LABELS[node.type] || node.type || '';
    const lamp = node.lamp === 'red' ? '有矛盾' : node.lamp === 'green' ? '已复核' : '待复核';
    return `<b>${escapeHtml(node.title || node.id)}</b><span>${escapeHtml(type)} · ${escapeHtml(lamp)}</span>`;
  }

  // 呼吸与选中环脉冲。
  //
  // 以前是 `setInterval(…, 220ms)`：一秒只跳 4~5 次，圈是一格一格变大的，看着就是「卡顿」。
  // 现在跟着帧循环走（每帧一次 sin），60fps 连续；开销仍然很小（只改少量 alpha 与一个 Sprite 的 scale）。
  function stepPulse(now) {
    if (reducedMotion) return;
    const t = now / 1000;
    if (lit.size > 0 && nodeBuffers) {
      let touched = false;
      for (let i = 0; i < nodes.length; i += 1) {
        if (!lit.has(nodes[i].id)) continue;
        nodeBuffers.alphas[i] = 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(t * 3.2 + i));
        touched = true;
      }
      if (touched) {
        for (const points of [haloPoints, corePoints]) points.geometry.attributes.aAlpha.needsUpdate = true;
      }
    }
    if (selectedId && selectedRing.material.opacity > 0) {
      const node = byId.get(selectedId);
      if (node) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 2.4);
        const scale = nodeSize(node) * (2.0 + 0.35 * pulse);
        selectedRing.scale.set(scale, scale, 1);
      }
    }
  }

  // ── 帧循环：只做标签投影与呼吸；节点/连线都是静态缓冲 ──
  let lastLabel = 0;
  function frame(now) {
    if (disposed) return;
    stepVisualTween(now);
    stepCameraTween(now);
    stepPulse(now);
    if (now - lastLabel > 60) {
      lastLabel = now;
      positionLabels();
    }
    rafId = requestAnimationFrame(frame);
  }
  rafId = requestAnimationFrame(frame);

  // ── 相机 ──
  function cameraDistance() {
    return Graph.camera().position.length();
  }

  function defaultDistance() {
    return sceneRadius * 3.2;
  }

  /**
   * 给定期望的最终相机姿态（eye → target）求屏幕右向量。
   * 用 THREE.Matrix4.lookAt 而不是相机当前矩阵：它与 Object3D.lookAt/OrbitControls 同一套算法，
   * 连「视线与 up 平行」时的 epsilon 兜底都一致，补间结束后节点才会真的落在这个方向上。
   */
  function cameraRightFor(eye, target) {
    const matrix = new THREE.Matrix4().lookAt(
      new THREE.Vector3(eye.x, eye.y, eye.z),
      new THREE.Vector3(target.x, target.y, target.z),
      Graph.camera().up,
    );
    return new THREE.Vector3().setFromMatrixColumn(matrix, 0).normalize();
  }

  function resetView(animate = true) {
    rotate = rotatePreferred && dim === 3 && !selectedId && !isolated;
    controls.autoRotate = rotate;
    // 类型隔离：颜色已经打散，镜头改成「框住该类型的全部节点」（3D / 2D 都走 fitNodes 的投影逻辑）。
    if (isolated) {
      const ids = nodes.filter((node) => node.type === isolated).map((node) => node.id);
      if (ids.length) {
        fitNodes(ids, 170, { animate });
        return;
      }
    }
    moveCamera({ x: 0, y: 0, z: defaultDistance() }, { x: 0, y: 0, z: 0 }, animate ? 900 : 0);
  }

  /**
   * 聚焦节点：停自转、按固定距离拉近，并一次性把节点放到「可见区」正中。
   * offsetPx > 0 = 详情抽屉在左侧（把节点往右挪），< 0 = 抽屉在右侧。
   * 只做一次相机动画，不再事后再「校正」——那正是之前点节点一顿一顿的原因。
   * 位移必须按「补间结束后的相机姿态」算：3D 是沿节点径向看过去，2D 永远沿 +Z 俯视。
   */
  function focusNode(id, { animate = true, offsetPx = 0, distance } = {}) {
    const node = byId.get(id);
    if (!node) return false;
    rotate = false;
    controls.autoRotate = false;
    const viewDistance = Math.min(Math.max(distance ?? sceneRadius * 1.35, sceneRadius * 0.6), sceneRadius * 2.6);
    const camera = Graph.camera();
    const fov = (camera.fov * Math.PI) / 180;
    const worldPerPixel = (2 * Math.tan(fov / 2) * viewDistance) / Math.max(1, mount.clientHeight);

    let position;
    let target;
    if (dim === 2) {
      // 2D：相机保持沿 +Z 俯视，右向量就是 (1,0,0)，只挪 target/距离。其它语义与 3D 一致。
      // （沿节点径向看过去会把压扁的圆盘看成一条线。）
      const shiftX = -offsetPx * worldPerPixel;
      position = new THREE.Vector3(node.x + shiftX, node.y, viewDistance);
      target = new THREE.Vector3(node.x + shiftX, node.y, 0);
    } else {
      const dir = new THREE.Vector3(node.x, node.y, node.z);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      dir.normalize();
      position = new THREE.Vector3(node.x, node.y, node.z).addScaledVector(dir, viewDistance);
      target = new THREE.Vector3(node.x, node.y, node.z);
      if (offsetPx !== 0) {
        // 最终 eye-target 就是节点径向 dir；用它算右向量，不能取「当前相机」的右向量
        // （两者方向差多少，节点就偏多少像素）。
        const shift = cameraRightFor(position, target).multiplyScalar(-offsetPx * worldPerPixel);
        position.add(shift);
        target.add(shift);
      }
    }
    moveCamera({ x: position.x, y: position.y, z: position.z }, { x: target.x, y: target.y, z: target.z }, animate ? 780 : 0);
    return true;
  }

  /**
   * 把镜头框到一组节点上（3D 沿该组质心径向看过去，2D 固定 +Z 俯视）。
   * @param {string[]} ids
   * @param {number} [pad]
   * @param {{ animate?: boolean }} [options]
   */
  function fitNodes(ids, pad = 160, { animate = true } = {}) {
    const set = new Set(ids);
    if (!set.size) return;
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (const node of nodes) {
      if (!set.has(node.id)) continue;
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      minZ = Math.min(minZ, node.z);
      maxX = Math.max(maxX, node.x);
      maxY = Math.max(maxY, node.y);
      maxZ = Math.max(maxZ, node.z);
    }
    if (!Number.isFinite(minX)) return;
    const center = new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, dim === 2 ? 0 : (minZ + maxZ) / 2);
    const radius = Math.max(40, Math.hypot(maxX - minX, maxY - minY, dim === 2 ? 0 : maxZ - minZ) / 2 + pad / 2);
    const fov = (Graph.camera().fov * Math.PI) / 180;
    const viewDistance = radius / Math.tan(fov / 2) + pad;
    if (dim === 2) {
      // 2D：同样只能沿 +Z 俯视，否则压平的圆盘会被看成一条线。
      moveCamera(
        { x: center.x, y: center.y, z: viewDistance },
        { x: center.x, y: center.y, z: 0 },
        animate ? 900 : 0,
      );
      return;
    }
    const dir = center.lengthSq() > 1e-6 ? center.clone().normalize() : new THREE.Vector3(0, 0, 1);
    moveCamera(
      { x: center.x + dir.x * viewDistance, y: center.y + dir.y * viewDistance, z: center.z + dir.z * viewDistance },
      { x: center.x, y: center.y, z: center.z },
      animate ? 900 : 0,
    );
  }

  function setDim(nextDim) {
    if (nextDim !== 2 && nextDim !== 3) return;
    dim = nextDim;
    // 不调 Graph.numDimensions()：它会把节点数组改造成自己的内部结构（z 变成 NaN），
    // 我们自己只压平缓冲里的 z，镜头沿 +z 看，就足够「2D 俯视」了。
    if (nextDim === 2) {
      for (const node of nodes) {
        node.__z = node.__z ?? node.z;
        node.z = 0;
        node.fz = 0;
      }
      syncNodePositions();
      // 2D 俯视：隔离中就框住该类型的节点，否则回到整球默认视距。
      if (isolated) resetView(!reducedMotion);
      else moveCamera({ x: 0, y: 0, z: defaultDistance() }, { x: 0, y: 0, z: 0 }, 700);
    } else {
      for (const node of nodes) {
        if (node.__z != null) {
          node.z = node.__z;
          node.fz = node.__z;
        }
      }
      syncNodePositions();
      resetView(!reducedMotion);
    }
    rotate = rotatePreferred && dim === 3 && !selectedId && !isolated;
    controls.autoRotate = rotate;
    applyVisualState();
  }

  function setLabels(on) {
    labelsOn = Boolean(on);
    updateLabelSet();
  }

  function setRotate(on) {
    rotatePreferred = Boolean(on);
    rotate = rotatePreferred && dim === 3 && !selectedId && !isolated;
    controls.autoRotate = rotate;
    return rotate;
  }

  /**
   * 换配色方案 / 重算颜色：只把节点的类型色写回缓冲（node.__color → baseColors/colors），
   * **不重建几何、不动相机、不重排标签**，所以切换和拖取色器都是即时且不掉帧的。
   * 退役页仍然是灰色（颜色由 applyVisualState 按 node.status 决定）。
   *
   * 取色一律走 util.js 的 typeColor/conflictColor/accentColor（= 基准色板 + 调色盘覆盖），
   * 所以调色盘改一个色，只要再调一次这里就能全局生效。
   *
   * ⚠️ 设计文档 §8.8 的坑：方案没变、只有覆盖变了的时候（调色盘）必须传 `force: true`，
   * 否则下面这行 early return 会把新颜色吞掉。
   * @param {'a'|'b'|'c'} scheme
   * @param {{ force?: boolean }} [options] force：即使 scheme 没变也重算颜色（覆盖值变了）
   * @returns {'a'|'b'|'c'} 生效后的方案
   */
  function setPalette(scheme, { force = false } = {}) {
    if (!isPalette(scheme)) return palette;
    if (scheme === palette && !force) return palette;
    palette = scheme;
    for (const node of nodes) node.__color = new THREE.Color(typeColor(node.type, palette));
    // 矛盾环的颜色也随方案换（炉火换冷青、双极换朱红），已存在的 Sprite 要就地改材质色。
    conflictTint = new THREE.Color(conflictColor(palette));
    for (const sprite of conflictRings.values()) sprite.material.color.set(conflictTint);
    // 选中环 / 选中标签的描边色同样就地换（冰河=琥珀，炉火/双极=冰白）。
    syncSelectionAccent();
    applyVisualState({ tween: false });
    return palette;
  }

  function setSelected(id) {
    const had = Boolean(selectedId);
    selectedId = id || null;
    // 选中会把该页面的全部原始关系（含默认隐藏的单向边）加入可见集；取消选中再收回。
    const changed = syncVisibleLinks();
    if (had && !selectedId) {
      // 取消选中 → 回到默认远景并恢复自转
      resetView(!reducedMotion);
      applyVisualState({ tween: !changed });
      return;
    }
    if (selectedId) {
      rotate = false;
      controls.autoRotate = false;
    } else {
      rotate = rotatePreferred && dim === 3 && !isolated;
      controls.autoRotate = rotate;
    }
    applyVisualState({ tween: !changed });
  }

  /**
   * 「全部关系」开关：true = 画全部无向线（双向互链仍是一条线）；false = 只画默认主干。
   * @param {boolean} on
   * @returns {boolean}
   */
  function setShowAll(on) {
    const next = Boolean(on);
    if (next === showAllPairs) return showAllPairs;
    showAllPairs = next;
    refreshAfterVisibilityChange();
    return showAllPairs;
  }

  function setLit(ids) {
    lit = new Set(ids || []);
    applyVisualState();
  }

  function setIsolated(typeId) {
    isolated = typeId || null;
    if (isolated) {
      rotate = false;
      controls.autoRotate = false;
    } else {
      rotate = rotatePreferred && dim === 3 && !selectedId;
      controls.autoRotate = rotate;
    }
    applyVisualState();
    if (isolated) resetView(!reducedMotion);
  }

  function screenXY(id) {
    const node = byId.get(id);
    if (!node) return null;
    const camera = Graph.camera();
    const projected = new THREE.Vector3(node.x, node.y, node.z).project(camera);
    const rect = mount.getBoundingClientRect();
    return {
      x: rect.left + (projected.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-projected.y * 0.5 + 0.5) * rect.height,
      z: projected.z,
      visible: projected.z > -1 && projected.z < 1,
    };
  }

  function dimmedCount() {
    return nodes.filter((node) => isDimmed(node)).length;
  }

  function destroy() {
    disposed = true;
    cancelAnimationFrame(rafId);
    if (labelTimer) cancelAnimationFrame(labelTimer);
    resizeObserver.disconnect();
    for (const element of labelEls.values()) element.remove();
    labelEls.clear();
    tooltip.remove();
    try {
      Graph._destructor?.();
    } catch {
      /* 已销毁 */
    }
    mount.replaceChildren();
  }

  return {
    graph: Graph,
    setData,
    setDim,
    setLabels,
    setRotate,
    setPalette,
    setSelected,
    setLit,
    setIsolated,
    setShowAll,
    focusNode,
    fitNodes,
    resetView,
    screenXY,
    dimmedCount,
    destroy,
    get nodes() { return nodes; },
    /** 当前可见的无向线（默认主干 + 焦点展开；「全部关系」时为全量）。 */
    get links() { return links; },
    /** 全量无向对（双向互链已合并），每条带 weight / backbone / mutual。 */
    get pairs() { return allPairs; },
    get pairCount() { return allPairs.length; },
    /** 原始有向边数（graph.edges 的长度；等于顶部「连线」统计口径）。 */
    get edgeCount() { return allEdges.length; },
    get backboneCount() { return allPairs.filter((pair) => pair.backbone).length; },
    get hiddenPairCount() { return allPairs.filter((pair) => !pair.backbone).length; },
    get showAll() { return showAllPairs; },
    get nodeCount() { return nodes.length; },
    get labelCount() { return labelEls.size; },
    get is2D() { return dim === 2; },
    get dim() { return dim; },
    get rotate() { return rotate; },
    get labels() { return labelsOn; },
    get palette() { return palette; },
    /** 当前方案下选中环 / 选中标签的描边色（十六进制，不带 #，与 nodeColorHex 同格式）。 */
    get accentHex() { return accentTint.getHexString(); },
    camera() { return Graph.camera(); },
    cameraPosition() {
      const p = Graph.camera().position;
      return { x: p.x, y: p.y, z: p.z };
    },
    /** three 的 info.autoReset 默认 true，这里读到的就是「上一帧」的数字。 */
    renderInfo() {
      try {
        const renderer = Graph.renderer();
        return {
          calls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          width: Graph.width(),
          height: Graph.height(),
        };
      } catch {
        return { calls: 0, triangles: 0, width: 0, height: 0 };
      }
    },
    cameraDistance,
    /** 状态变了（退役/复核）后重算一次颜色与透明度。 */
    refreshVisuals: applyVisualState,
    /** 某节点当前在缓冲里的颜色（十六进制），退役页会变成 556273。 */
    nodeColorHex(id) {
      const index = nodes.findIndex((node) => node.id === id);
      if (index < 0 || !nodeBuffers) return '';
      const base = nodeBuffers.baseColors;
      // 缓冲里是线性空间的值，getHexString() 会转回 sRGB（#556273 才不会变成 #171f2c）。
      return new THREE.Color()
        .setRGB(base[index * 3], base[index * 3 + 1], base[index * 3 + 2])
        .getHexString();
    },
  };
}
