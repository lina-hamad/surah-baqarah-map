(() => {
  'use strict';
  const source = window.SURAH_TREE_DATA;
  if (!source || !source.root) throw new Error('تعذّر تحميل بيانات الخريطة.');
  const STORAGE_KEY = 'bq-topic-network-edits-v2';
  const VERSE_CACHE_KEY = 'bq-quran-verses-cache-v1';
  const EQURAN_URL = 'https://equran.me/read-2.html';
  const QURAN_JSON_URL = 'https://quran.com.ly/assets/data/quran-by-surah.json';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PALETTE = [
    { edge:'#168B82', soft:'#EAF6F3', pale:'#F7FCFA' },
    { edge:'#D17A25', soft:'#FFF2E4', pale:'#FFFAF4' },
    { edge:'#6575C8', soft:'#EEF0FF', pale:'#F9F9FF' },
    { edge:'#BC5C83', soft:'#FBEAF1', pale:'#FFF8FB' },
    { edge:'#438D61', soft:'#EAF5ED', pale:'#F8FCF8' },
    { edge:'#B47735', soft:'#F8F0E5', pale:'#FDFBF7' },
    { edge:'#4389AF', soft:'#EAF4FA', pale:'#F7FBFE' },
    { edge:'#9465AD', soft:'#F3ECF8', pale:'#FCF9FE' },
    { edge:'#7C923A', soft:'#F1F5E6', pale:'#FBFCF6' },
    { edge:'#C26651', soft:'#FBEDE8', pale:'#FFFAF8' }
  ];
  const MIN_TREE_WIDTH = 760;
  const H_PADDING = 28;
  const MAIN_ROW_GAP = 62;
  const CARD_ROW_GAP = 16;
  let data = clone(source);
  let nodeMap = new Map();
  let parentMap = new Map();
  let levelMap = new Map();
  let expanded = new Set(['root']);
  let selectedId = null;
  let query = '';
  let zoom = 1;
  let graphWidth = 1400;
  let graphHeight = 1000;
  let editorMode = 'edit';
  let editorNodeId = null;
  let editorParentId = null;
  let positions = new Map();
  let rootPosition = null;
  let mainRows = [];
  let subGridMeta = new Map();
  let verseStore = null;
  let verseLoadPromise = null;
  let activeVerseNode = null;

  const el = id => document.getElementById(id);
  const graphSvg = el('graphSvg');
  const edgeLayer = el('edgeLayer');
  const nodeLayer = el('nodeLayer');
  const graphViewport = el('graphViewport');
  const graphStage = el('graphStage');
  const inspector = el('inspector');
  const editorBackdrop = el('editorBackdrop');
  const originalData = clone(source);

  // نصوص العقد في طبقة HTML فوق الـSVG، لا داخل foreignObject:
  // محرك Safari (متصفحات الآيفون والآيباد) يكدّس محتواه في زاوية الخريطة.
  const cardLayer = document.createElement('div');
  cardLayer.className = 'card-layer';
  cardLayer.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;transform-origin:0 0';
  graphStage.append(cardLayer);

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function cleanTitle(value, root=false) {
    let t = String(value || '').trim();
    if (root) t = t.replace(/^الخيط الناظم للسورة\s*[:：]\s*/, '');
    t = t.replace(/^(?:الآيات|الآية|آية|الآيتين)\s+[^:：–—-]+\s*(?:[:：]\s*|[–—-]\s*)/, '');
    return t.trim();
  }
  function verseLabel(count) {
    if (count === 1) return 'آية واحدة';
    if (count === 2) return 'آيتان';
    if (count >= 3 && count <= 10) return `${count} آيات`;
    return `${count} آية`;
  }
  function normalize(s) {
    return String(s || '').toLowerCase().normalize('NFD')
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي');
  }
  function parseCount(range) {
    const s = String(range || '').trim().replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    if (!s) return null;
    if (/السورة كاملة|كاملة|نهاية السورة/.test(s) && !/\d/.test(s)) return 286;
    const nums = (s.match(/\d+/g) || []).map(Number);
    if (!nums.length) return null;
    if (/[–—-]|\bحتى\b|\bالى\b|\bإلى\b/.test(s) && nums.length >= 2) return Math.abs(nums[1] - nums[0]) + 1;
    return nums.length;
  }
  function indexTree() {
    nodeMap = new Map(); parentMap = new Map(); levelMap = new Map();
    const walk = (node, parent=null, level=0) => {
      node.title = cleanTitle(node.title, level===0);
      nodeMap.set(node.id, node);
      levelMap.set(node.id, level);
      if (parent) parentMap.set(node.id, parent.id);
      (node.children || []).forEach(ch => walk(ch, node, level+1));
    };
    walk(data.root);
  }
  function loadSaved() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.root && Array.isArray(parsed.root.children)) data = parsed;
      }
    } catch (e) { /* التخزين قد لا يكون متاحاً عند فتح الملف محلياً في بعض المتصفحات */ }
    fixSavedOrder();
    indexTree();
  }
  // من لديه نسخة محفوظة بالترتيب القديم للعنوان 2 (28–39 قبل 23–27) تُرتّب له مرة واحدة دون المساس بتعديلاته
  function fixSavedOrder() {
    try {
      const key='bq-topic-order-fix-s2';
      if (localStorage.getItem(key)) return;
      const node=data.root.children.find(n=>n.id==='s2');
      const kids=node && node.children;
      if (kids && kids.map(n=>n.id).join()==='s2-1,s2-2,s2-3,s2-4,s2-5,s2-6') {
        kids.push(kids.splice(2,1)[0]);
        renumberChildren(node);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      }
      localStorage.setItem(key,'1');
    } catch (e) { /* لا تخزين */ }
  }
  function saveData() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      el('saveStatus').textContent = 'حُفظت التعديلات في هذا المتصفح';
    } catch (e) {
      el('saveStatus').textContent = 'تعذّر الحفظ المحلي؛ صدّر نسخة JSON للاحتفاظ بالتعديلات';
    }
  }
  function descendants(node) {
    const out=[];
    (node.children||[]).forEach(ch => { out.push(ch); out.push(...descendants(ch)); });
    return out;
  }
  function allNodes() { return [...nodeMap.values()]; }
  function nodeMatches(node) {
    return !query || normalize(`${node.number} ${node.title} ${node.range||''}`).includes(query);
  }
  function subtreeMatches(node) {
    return nodeMatches(node) || (node.children||[]).some(subtreeMatches);
  }
  function openAncestors(id) {
    let parentId = parentMap.get(id);
    while (parentId) { expanded.add(parentId); parentId = parentMap.get(parentId); }
  }
  function nodeHeight(node, width, level) {
    const title = node.title || '';
    const charsPerLine = Math.max(15, Math.floor((width - 42) / (level <= 1 ? 7.8 : 7.0)));
    const lines = Math.max(1, Math.ceil(title.length / charsPerLine));
    const hasMeta = Boolean(node.range || node.count !== undefined || node.warning);
    const base = level===0 ? 96 : level===1 ? 80 : level===2 ? 72 : 70;
    const lineHeight = level===0 ? 25 : level===1 ? 21 : 19;
    const min = level===0 ? 162 : level===1 ? 154 : level===2 ? 144 : 138;
    // Reserve a small control strip at the top and a footer for the verse button/metadata.
    return Math.max(min, base + lines * lineHeight + (hasMeta ? 27 : 12) + 34);
  }
  function screenColumns(width) {
    if (width >= 1850) return 4;
    if (width >= 1400) return 3;
    if (width >= 720) return 2;
    return 1;
  }
  function makePosition(node, level, x, y, width, branchIndex, parentId=null) {
    const height = nodeHeight(node, width, level);
    const pos = { node, level, x, y, width, height, endY:y+height, children:[], branchIndex, parentId };
    positions.set(node.id, pos);
    return pos;
  }
  function layoutSubtree(node, level, x, y, width, branchIndex, parentId) {
    const pos = makePosition(node, level, x, y, width, branchIndex, parentId);
    if (expanded.has(node.id) && (node.children||[]).length) {
      let cursor = y + pos.height + 26;
      const inset = Math.min(14, Math.max(6, width * .035));
      for (const child of node.children) {
        if (query && !subtreeMatches(child)) continue;
        const childPos = layoutSubtree(child, level+1, x+inset, cursor, width-inset, branchIndex, node.id);
        pos.children.push(childPos);
        cursor = childPos.endY + 14;
      }
      if (pos.children.length) pos.endY = pos.children[pos.children.length-1].endY;
    }
    return pos;
  }
  function layoutMainBranch(node, x, y, width, branchIndex) {
    const mainPos = makePosition(node, 1, x, y, width, branchIndex, 'root');
    mainPos.childRows = [];
    if (!expanded.has(node.id) || !(node.children||[]).length) return mainPos;

    const children = (node.children||[]).filter(ch => !query || subtreeMatches(ch));
    const columns = graphWidth >= 600 && width >= 340 ? 2 : 1;
    const gap = 13;
    const rightRailSpace = 22;
    const usableWidth = width - rightRailSpace;
    const childWidth = (usableWidth - gap*(columns-1)) / columns;
    let cursorY = y + mainPos.height + 46;
    const rowCount = Math.ceil(children.length / columns);
    for (let row=0; row<rowCount; row++) {
      const rowChildren = [];
      let rowEnd = cursorY;
      for (let col=0; col<columns; col++) {
        const index = row*columns + col;
        const child = children[index];
        if (!child) continue;
        const childX = x + usableWidth - childWidth - col*(childWidth+gap);
        const childPos = layoutSubtree(child, 2, childX, cursorY, childWidth, branchIndex, node.id);
        mainPos.children.push(childPos);
        rowChildren.push(childPos);
        rowEnd = Math.max(rowEnd, childPos.endY);
      }
      mainPos.childRows.push({ y:cursorY, children:rowChildren, spineX:x+width-7 });
      cursorY = rowEnd + CARD_ROW_GAP;
    }
    if (mainPos.children.length) mainPos.endY = cursorY - CARD_ROW_GAP;
    return mainPos;
  }
  function layoutTree() {
    positions = new Map();
    subGridMeta = new Map();
    mainRows = [];
    const viewportWidth = Math.max(320, graphViewport.clientWidth || window.innerWidth);
    // الشاشات الضيقة تعرض شجرة اللاب نفسها (عمودان وأسهم) مصغّرة
    graphWidth = Math.max(MIN_TREE_WIDTH, viewportWidth - 2);
    const padding = graphWidth < 720 ? 12 : H_PADDING;
    const columns = screenColumns(graphWidth);
    const columnGap = graphWidth < 720 ? 12 : 24;
    const groupWidth = (graphWidth - 2*padding - columnGap*(columns-1)) / columns;
    const rootWidth = Math.min(760, Math.max(260, graphWidth * .54));
    const rootX = (graphWidth-rootWidth)/2;
    const root = makePosition(data.root,0,rootX,30,rootWidth,0,null);
    root.children=[];

    if (expanded.has('root') && (data.root.children||[]).length) {
      const mainNodes = data.root.children.filter(n => !query || subtreeMatches(n));
      let cursorY = root.y + root.height + 88;
      const rowCount = Math.ceil(mainNodes.length/columns);
      for (let row=0; row<rowCount; row++) {
        const rowNodes=[];
        let rowEnd=cursorY;
        for (let col=0; col<columns; col++) {
          const index=row*columns+col;
          const node=mainNodes[index];
          if (!node) continue;
          // The original order runs right-to-left.
          const x = graphWidth-padding-groupWidth-col*(groupWidth+columnGap);
          const branchIndex = (data.root.children.indexOf(node)) % PALETTE.length;
          const pos=layoutMainBranch(node,x,cursorY,groupWidth,branchIndex);
          rowNodes.push(pos);
          root.children.push(pos);
          rowEnd=Math.max(rowEnd,pos.endY);
        }
        mainRows.push({ y:cursorY, nodes:rowNodes, busY:cursorY-22 });
        cursorY=rowEnd+MAIN_ROW_GAP;
      }
      root.endY = cursorY;
    }
    rootPosition=root;
    const maxY = Math.max(root.endY, ...[...positions.values()].map(p=>p.endY));
    graphHeight = maxY + 70;
    return { root, width:graphWidth, height:graphHeight };
  }
  function svgEl(name, attrs={}) {
    const node = document.createElementNS(SVG_NS, name);
    Object.entries(attrs).forEach(([k,v]) => node.setAttribute(k, String(v)));
    return node;
  }
  function htmlEl(name, className, text) {
    const n = document.createElement(name);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function nodeKind(level) {
    return ['الخيط الناظم','عنوان رئيسي','عنوان فرعي','عنوان فرعي متداخل'][level] || 'عنوان فرعي';
  }
  function addArrowPath(d, color, level=1) {
    const markerId = `arrow-${color.replace('#','')}`;
    const defs = graphSvg.querySelector('defs');
    if (defs && !defs.querySelector(`[id="${markerId}"]`)) {
      const marker = svgEl('marker', { id:markerId, markerWidth:10, markerHeight:10, refX:8, refY:5, orient:'auto', markerUnits:'strokeWidth' });
      marker.append(svgEl('path', { d:'M0,0 L10,5 L0,10 z', fill:color }));
      defs.append(marker);
    }
    const path = svgEl('path', {
      d,
      class:`edge edge-level-${level}`,
      stroke:color,
      'marker-end':`url(#${markerId})`
    });
    edgeLayer.append(path);
  }
  function addCurvedConnection(parent, child, color) {
    const sx=parent.x+parent.width/2;
    const sy=parent.y+parent.height;
    const ex=child.x+child.width/2;
    const ey=child.y;
    const dx=ex-sx;
    const dy=Math.max(1,ey-sy);
    const reach=parent.level===0?Math.min(138,Math.max(65,dy*.43)):Math.min(78,Math.max(34,dy*.36));
    const returnReach=parent.level===0?Math.min(100,Math.max(42,dy*.23)):Math.min(58,Math.max(26,dy*.24));
    const c1x=sx+dx*.16;
    const c2x=ex-dx*.16;
    const d=`M ${sx} ${sy} C ${c1x} ${sy+reach}, ${c2x} ${ey-returnReach}, ${ex} ${ey}`;
    addArrowPath(d,color,Math.min(child.level,3));
  }
  function addEdges() {
    edgeLayer.replaceChildren();
    if (!rootPosition) return;
    // Smooth fan-out from the root to every main topic.
    rootPosition.children.forEach(child=>{
      addCurvedConnection(rootPosition,child,PALETTE[child.branchIndex].edge);
    });
    // Curved, color-matched arrows connect each topic to its immediate subtopics.
    for (const pos of positions.values()) {
      if (pos.level===0 || !pos.children || !pos.children.length) continue;
      const color=PALETTE[pos.branchIndex].edge;
      pos.children.forEach(child=>addCurvedConnection(pos,child,color));
    }
  }
  function appendHighlightedTitle(target, titleText) {
    const text = String(titleText || '');
    const markerPatterns = [
      /(?:\s*[–—-]\s*)?(?:تحوي|يحوي|يتضمن|تتضمن)\s+موضوع\s+اعتراضي[^.]*/gu,
      /موضوع\s+اعتراضي[^.]*/gu,
      /(?:ويعترضها|ويعترضه|ويعترضهما|يعترضها|يعترضه|يعترضهما|اعترضها|اعترضه|ويتخللها|ويتخلله|يتخللها|يتخلله|تتخللها|تتخلله)\s+[^.]+/gu
    ];
    const matches = [];
    for (const pattern of markerPatterns) {
      for (const match of text.matchAll(pattern)) {
        if (match[0].trim()) matches.push({start:match.index, end:match.index+match[0].length, value:match[0].trim()});
      }
    }
    matches.sort((a,b)=>a.start-b.start);
    let cursor = 0;
    for (const match of matches) {
      if (match.start < cursor) continue;
      if (match.start > cursor) target.append(htmlEl('span','title-part',text.slice(cursor,match.start)));
      const badge = htmlEl('span','interrupt-phrase',match.value.replace(/^[–—-]\s*/,'').trim());
      target.append(badge);
      cursor = match.end;
    }
    if (cursor < text.length) target.append(htmlEl('span','title-part',text.slice(cursor)));
  }
  function renderNode(pos) {
    const {node, level, x, y, width, height, branchIndex} = pos;
    const palette=PALETTE[branchIndex] || PALETTE[0];
    const group = svgEl('g', {
      transform:`translate(${x},${y})`,
      class:`graph-node level-${level}${selectedId===node.id?' selected':''}${query&&nodeMatches(node)?' search-match':''}`,
      'data-id':node.id,
      tabindex:'0', role:'button',
      'aria-label':`${node.number}: ${node.title}`,
      style:`--node-color:${palette.edge};--node-soft:${palette.soft};--node-pale:${palette.pale}`
    });
    let shape;
    if (level===0) {
      shape = svgEl('rect', { x:0, y:0, width, height, rx:9, ry:9, class:'node-shell' });
    } else if (level===1) {
      // Main topics: softly beveled capsule-like shape, distinct from the root.
      const d = `M 34 0 H ${width-34} Q ${width} 0 ${width} 25 V ${height-25} Q ${width} ${height} ${width-34} ${height} H 34 Q 0 ${height} 0 ${height-25} V 25 Q 0 0 34 0 Z`;
      shape = svgEl('path', { d, class:'node-shell node-shell-main' });
    } else if (level===2) {
      // Subtopics: softly organic lozenge, not a standard rectangle.
      const d = `M 25 0 C ${width*.34} 2 ${width*.68} -2 ${width-27} 0 C ${width-7} 1 ${width+2} 19 ${width} ${height/2} C ${width-2} ${height-19} ${width-7} ${height-1} ${width-27} ${height} C ${width*.68} ${height+2} ${width*.34} ${height-2} 25 ${height} C 7 ${height-1} -2 ${height-18} 0 ${height/2} C -2 18 7 1 25 0 Z`;
      shape = svgEl('path', { d, class:'node-shell node-shell-sub' });
    } else {
      // Deepest topics: compact rounded lozenge to distinguish the final level.
      shape = svgEl('rect', { x:0, y:0, width, height, rx:28, ry:28, class:'node-shell node-shell-leaf' });
    }
    group.append(shape);
    const holder = htmlEl('div',`card-holder level-${level}`);
    holder.style.cssText = `position:absolute;cursor:pointer;left:${x}px;top:${y}px;width:${width}px;height:${height}px;--node-color:${palette.edge};--node-soft:${palette.soft};--node-pale:${palette.pale}`;
    const card = htmlEl('div',`node-html${level===0?' root-html':''}`);
    const top = htmlEl('div','node-top');
    const number = htmlEl('span','node-number',node.number || '—');
    const kind = htmlEl('span','node-kind',nodeKind(level));
    const controls = htmlEl('div','node-controls');
    const verseBtn = htmlEl('button','node-verse','الآيات');
    verseBtn.type='button';
    verseBtn.title='عرض الآيات الواقعة ضمن هذا العنوان';
    verseBtn.setAttribute('aria-label',`عرض آيات ${node.number}`);
    verseBtn.addEventListener('click',ev=>{ev.stopPropagation();showVerses(node);});
    const kids = node.children || [];
    const canExpand = kids.length>0;
    const isExpanded = expanded.has(node.id);
    const toggle = htmlEl('button','node-toggle',canExpand?(isExpanded?'−':'+'):'·');
    toggle.type='button';
    toggle.disabled=!canExpand;
    toggle.setAttribute('aria-label',canExpand?(isExpanded?'إخفاء الفروع':'إظهار الفروع'):'لا توجد فروع');
    toggle.addEventListener('click',ev=>{ev.stopPropagation(); toggleNode(node.id);});
    controls.append(verseBtn,toggle);
    top.append(number,kind,controls);
    const title = htmlEl('div','node-title');
    appendHighlightedTitle(title,node.title);
    const meta = htmlEl('div','node-meta');
    if (node.range) meta.append(htmlEl('span','range',`الآيات: ${node.range}`));
    if (node.count !== null && node.count !== undefined && Number.isFinite(Number(node.count))) meta.append(htmlEl('span','count',verseLabel(Number(node.count))));
    if (node.warning) meta.append(htmlEl('span','node-warning-mark','تنبيه للمراجعة'));
    card.append(top,title,meta);
    holder.append(card);
    holder.addEventListener('click',()=>selectNode(node.id));
    cardLayer.append(holder);
    group.addEventListener('click',()=>selectNode(node.id));
    group.addEventListener('keydown',ev=>{ if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();selectNode(node.id);} });
    nodeLayer.append(group);
    (pos.children||[]).forEach(renderNode);
  }
  function setGraphSize() {
    graphSvg.setAttribute('viewBox',`0 0 ${graphWidth} ${graphHeight}`);
    graphSvg.setAttribute('width',graphWidth);
    graphSvg.setAttribute('height',graphHeight);
    const scaledWidth = graphWidth * zoom;
    const scaledHeight = graphHeight * zoom;
    graphSvg.style.width = `${scaledWidth}px`;
    graphSvg.style.height = `${scaledHeight}px`;
    cardLayer.style.transform = `scale(${zoom})`;
    graphStage.style.width = `${scaledWidth}px`;
    graphStage.style.height = `${scaledHeight}px`;
    // When zoomed out, use equal side margins so the complete graph stays centered.
    // When it is wider than the viewport, leave the start edge reachable for scrolling.
    const sideMargin = Math.max(0, (graphViewport.clientWidth - scaledWidth) / 2);
    graphStage.style.marginLeft = `${sideMargin}px`;
    graphStage.style.marginRight = `${sideMargin}px`;
  }
  function centerGraphHorizontally() {
    const scaledWidth = graphWidth * zoom;
    graphViewport.scrollLeft = Math.max(0, (scaledWidth - graphViewport.clientWidth) / 2);
  }
  function render() {
    indexTree();
    const {root} = layoutTree();
    edgeLayer.replaceChildren(); nodeLayer.replaceChildren(); cardLayer.replaceChildren();
    addEdges();
    renderNode(root);
    setGraphSize();
    el('zoomValue').textContent = `${Math.round(zoom*100)}%`;
    const visible = positions.size;
    el('nodeCount').textContent = ` ${visible} عقدة ظاهرة من ${nodeMap.size}`;
    const matches = query ? allNodes().filter(nodeMatches).length : 0;
    el('emptySearch').hidden = !query || matches>0;
  }
  function toggleNode(id) {
    if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
    render();
  }
  function showInspector(id) {
    const node = nodeMap.get(id);
    if (!node) return;
    const level = levelMap.get(id) || 0;
    const parent = parentMap.get(id) ? nodeMap.get(parentMap.get(id)) : null;
    el('inspectorNumber').textContent = node.number || '—';
    el('inspectorTitle').textContent = node.title;
    el('inspectorRange').textContent = node.range || 'غير محدد';
    el('inspectorCount').textContent = node.count !== null && node.count !== undefined && Number.isFinite(Number(node.count)) ? verseLabel(Number(node.count)) : 'غير محدد';
    el('inspectorLevel').textContent = nodeKind(level);
    el('inspectorWarning').hidden = !node.warning;
    el('inspectorWarning').textContent = node.warning || '';
    el('inspectorParent').textContent = parent ? `يتفرع من: ${parent.number} — ${parent.title}` : 'هذه هي العقدة الجذرية للخريطة.';
    el('addChild').hidden = level>=3;
    el('deleteNode').hidden = level===0;
    updateMoveButtons(id);
    inspector.hidden=false;
    requestAnimationFrame(()=>inspector.scrollIntoView({behavior:'smooth',block:'nearest'}));
  }
  function selectNode(id) {
    selectedId=id;
    showInspector(id);
    render();
  }
  function updateMoveButtons(id) {
    const parentId = parentMap.get(id);
    const parent = parentId ? findNode(parentId) : null;
    const siblings = parent && parent.children ? parent.children : [];
    const index = siblings.findIndex(n=>n.id===id);
    const disabled = index < 0 || siblings.length < 2;
    el('moveRight').hidden = !parent;
    el('moveLeft').hidden = !parent;
    el('moveRight').disabled = disabled || index===0;
    el('moveLeft').disabled = disabled || index===siblings.length-1;
  }
  function renumberChildren(parent) {
    (parent.children || []).forEach((child,index)=>{
      child.number = parent.id==='root' ? String(index+1) : `${parent.number}.${index+1}`;
      renumberChildren(child);
    });
  }
  function moveSelectedNode(direction) {
    if (!selectedId || selectedId==='root') return;
    const parentId = parentMap.get(selectedId);
    const parent = parentId ? findNode(parentId) : null;
    if (!parent || !Array.isArray(parent.children)) return;
    const index = parent.children.findIndex(n=>n.id===selectedId);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= parent.children.length) return;
    const [node] = parent.children.splice(index,1);
    parent.children.splice(next,0,node);
    renumberChildren(parent);
    indexTree();
    saveData();
    render();
    showInspector(selectedId);
  }
  function setZoom(next) {
    zoom=Math.max(.35,Math.min(1.8,Math.round(next*100)/100));
    setGraphSize();
    centerGraphHorizontally();
    el('zoomValue').textContent=`${Math.round(zoom*100)}%`;
  }
  function fitWidth() {
    const available = Math.max(280, graphViewport.clientWidth-18);
    zoom=Math.max(.35,Math.min(1.15,available/graphWidth));
    setGraphSize();
    centerGraphHorizontally();
    el('zoomValue').textContent=`${Math.round(zoom*100)}%`;
    graphViewport.scrollTop=0;
  }
  // تكبير حول نقطة معيّنة من الشاشة، كي تبقى تحت الأصابع
  function zoomAt(next, clientX, clientY) {
    const before=graphStage.getBoundingClientRect();
    const gx=(clientX-before.left)/zoom, gy=(clientY-before.top)/zoom;
    zoom=Math.max(.35,Math.min(1.8,next));
    setGraphSize();
    const after=graphStage.getBoundingClientRect();
    graphViewport.scrollLeft+=after.left+gx*zoom-clientX;
    graphViewport.scrollTop+=after.top+gy*zoom-clientY;
    el('zoomValue').textContent=`${Math.round(zoom*100)}%`;
  }
  function findNode(id) { return nodeMap.get(id) || null; }
  function getAutoNumber(parentId) {
    const parent = findNode(parentId);
    const children = parent.children || [];
    if (parentId==='root') {
      const nums=children.map(n=>Number(n.number)).filter(Number.isFinite);
      return String((nums.length?Math.max(...nums):0)+1);
    }
    const prefix = `${parent.number}.`;
    const nums=children.map(n=>String(n.number).startsWith(prefix)?Number(String(n.number).slice(prefix.length)):NaN).filter(Number.isFinite);
    return `${parent.number}.${(nums.length?Math.max(...nums):0)+1}`;
  }
  function openEditor(mode, nodeId=null, parentId=null) {
    editorMode=mode; editorNodeId=nodeId; editorParentId=parentId;
    const isAdd=mode==='add';
    const node=isAdd?null:findNode(nodeId);
    el('editorTitle').textContent=isAdd?'إضافة عقدة جديدة':'تعديل العقدة';
    el('formNumber').value=isAdd?getAutoNumber(parentId):(node.number||'');
    el('formTitle').value=isAdd?'':node.title;
    el('formRange').value=isAdd?'':(node.range||'');
    el('formCount').value=isAdd?'':(node.count??'');
    el('formNumber').readOnly=isAdd && parentId!=='root';
    editorBackdrop.hidden=false;
    setTimeout(()=>el('formTitle').focus(),0);
  }
  function closeEditor() { editorBackdrop.hidden=true; }
  function saveEditor(ev) {
    ev.preventDefault();
    const number=el('formNumber').value.trim();
    const title=cleanTitle(el('formTitle').value.trim());
    const range=el('formRange').value.trim();
    const countInput=el('formCount').value.trim();
    if (!number || !title) return;
    const count=countInput===''?parseCount(range):Number(countInput);
    if (editorMode==='edit') {
      const node=findNode(editorNodeId);
      if (!node) return;
      node.number=number; node.title=title; node.range=range;
      if (count!==null && count!==undefined && Number.isFinite(count)) node.count=count; else delete node.count;
    } else {
      const parent=findNode(editorParentId);
      if (!parent) return;
      if (!Array.isArray(parent.children)) parent.children=[];
      const id=`user-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
      const newNode={id,number,title,range,count:Number.isFinite(count)?count:null,children:[]};
      if (newNode.count===null) delete newNode.count;
      parent.children.push(newNode);
      expanded.add(parent.id);
      selectedId=id;
    }
    closeEditor();
    indexTree(); saveData(); render();
    if (selectedId) showInspector(selectedId);
  }
  function deleteSelectedNode() {
    if (!selectedId || selectedId==='root') return;
    const node=findNode(selectedId);
    const parentId=parentMap.get(selectedId);
    const parent=findNode(parentId);
    if (!node || !parent) return;
    const removedCount=1+descendants(node).length;
    const label=removedCount===1?'العقدة المحددة':`العقدة المحددة وفروعها التابعة (${removedCount} عقد)`;
    if (!confirm(`هل تريد حذف ${label}؟ لا يمكن التراجع عن هذا الإجراء إلا باستيراد نسخة احتياطية.`)) return;
    parent.children=(parent.children||[]).filter(child=>child.id!==selectedId);
    renumberChildren(parent);
    descendants(node).forEach(child=>expanded.delete(child.id));
    expanded.delete(selectedId);
    selectedId=null;
    inspector.hidden=true;
    indexTree(); saveData(); render();
  }
  function normalizeArabicDigits(value) {
    return String(value).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  }
  function toArabicDigits(value) {
    return String(value).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
  }
  function verseNumbersForRange(range) {
    const raw = String(range || '').trim();
    if (!raw || /السورة كاملة|كاملة|نهاية السورة/.test(raw) && !/\d/.test(normalizeArabicDigits(raw))) return Array.from({length:286},(_,i)=>i+1);
    const normalized = normalizeArabicDigits(raw);
    const nums = (normalized.match(/\d+/g) || []).map(Number).filter(n=>n>=1 && n<=286);
    if (!nums.length) return [];
    if (/[–—-]|حتى|إلى|الى/.test(normalized) && nums.length>=2) {
      const start=Math.min(nums[0],nums[1]), end=Math.max(nums[0],nums[1]);
      return Array.from({length:end-start+1},(_,i)=>start+i);
    }
    return [...new Set(nums)].sort((a,b)=>a-b);
  }
  function readVerseCache() {
    try {
      const parsed=JSON.parse(localStorage.getItem(VERSE_CACHE_KEY)||'null');
      if (parsed && Array.isArray(parsed.verses) && parsed.verses.length===286) return parsed;
    } catch(e) {}
    return null;
  }
  function parseEquranHTML(html) {
    const doc = new DOMParser().parseFromString(html,'text/html');
    const links = [...doc.querySelectorAll('a[href*="/popup/ayah"]')];
    const items=[];
    for (const link of links) {
      const raw=link.textContent.replace(/\s+/g,' ').trim();
      const match=raw.match(/[（(]\s*([٠-٩0-9]+)\s*[）)]\s*$/);
      if (!match) continue;
      const number=Number(normalizeArabicDigits(match[1]));
      const text=raw.replace(/[（(]\s*[٠-٩0-9]+\s*[）)]\s*$/,'').replace(/^[۞\s]+/,'').trim();
      if (number>=1 && number<=286 && text) items.push({number,text});
    }
    const unique=[...new Map(items.map(v=>[v.number,v])).values()].sort((a,b)=>a.number-b.number);
    if (unique.length!==286) throw new Error('لم تُستخرج الآيات كاملة من صفحة Equran.');
    return {source:'Equran.me — نسخة المدينة المنورة، رواية حفص',verses:unique};
  }
  async function loadQuranVerses() {
    if (verseStore) return verseStore;
    if (verseLoadPromise) return verseLoadPromise;
    verseLoadPromise=(async()=>{
      const cached=readVerseCache();
      if (cached) { verseStore=cached; return cached; }
      let firstError=null;
      // Primary: read the exact page supplied by the user, when its CORS policy permits it.
      try {
        const response=await fetch(EQURAN_URL,{mode:'cors',cache:'force-cache'});
        if (!response.ok) throw new Error(`Equran HTTP ${response.status}`);
        const html=await response.text();
        const parsed=parseEquranHTML(html);
        verseStore=parsed;
        try { localStorage.setItem(VERSE_CACHE_KEY,JSON.stringify(parsed)); } catch(e) {}
        return parsed;
      } catch(error) { firstError=error; }
      // Fallback: Uthmani Hafs JSON repository with CORS enabled, for browsers that block Equran's page.
      try {
        const response=await fetch(QURAN_JSON_URL,{mode:'cors',cache:'force-cache'});
        if (!response.ok) throw new Error(`Quran JSON HTTP ${response.status}`);
        const payload=await response.json();
        const surah=Array.isArray(payload) ? payload.find(item=>Number(item.id)===2 || item.name==='البقرة') : null;
        const verses=(surah?.verses||[]).map(v=>({number:Number(v.aya),text:String(v.text||'')})).filter(v=>v.number>=1&&v.number<=286&&v.text);
        if (verses.length!==286) throw new Error('مستودع الآيات لم يُرجع 286 آية كاملة.');
        const parsed={source:'مستودع quran-json عبر quran.com.ly — الرسم العثماني، رواية حفص',verses};
        verseStore=parsed;
        try { localStorage.setItem(VERSE_CACHE_KEY,JSON.stringify(parsed)); } catch(e) {}
        return parsed;
      } catch(error) {
        throw new Error(`تعذّر تحميل نص الآيات من المصدرين. ${error.message || firstError?.message || ''}`);
      }
    })();
    try { return await verseLoadPromise; }
    finally { verseLoadPromise=null; }
  }
  async function showVerses(node) {
    activeVerseNode=node;
    const backdrop=el('verseBackdrop');
    el('verseTitle').textContent=`آيات العنوان ${node.number || ''}`;
    el('verseSubtitle').textContent=node.title || '';
    el('verseRange').textContent=`النطاق: ${node.range || 'غير محدد'}`;
    el('verseStatus').textContent='جارٍ استحضار الآيات…';
    el('verseSource').textContent='';
    el('verseList').replaceChildren();
    el('retryVerses').hidden=true;
    backdrop.hidden=false;
    try {
      const store=await loadQuranVerses();
      const byNumber=new Map(store.verses.map(v=>[Number(v.number),v.text]));
      const numbers=verseNumbersForRange(node.range);
      if (!numbers.length) throw new Error('لم أتمكن من تفسير نطاق الآيات المسجل لهذه العقدة.');
      const text=htmlEl('p','verse-text');
      if (numbers.includes(1)) {
        // البسملة في سطر مستقل فوق الآية الأولى
        el('verseList').append(htmlEl('p','verse-basmala','بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ'));
      }
      let missing=0;
      for (const number of numbers) {
        const verseText=byNumber.get(number);
        if (!verseText) { missing++; continue; }
        text.append(document.createTextNode(`${verseText} `));
        text.append(htmlEl('span','verse-number',`۞${toArabicDigits(number)}۞`));
        text.append(document.createTextNode(' '));
      }
      el('verseList').append(text);
      el('verseStatus').textContent=missing ? `عُرضت ${numbers.length-missing} آية، وتعذّر العثور على ${missing}.` : `عدد الآيات المعروضة: ${numbers.length}`;
      el('verseSource').textContent=`مصدر البيانات: ${store.source}. خط العرض: KFGQPC Hafs v18.`;
    } catch(error) {
      el('verseStatus').textContent=error.message || 'تعذّر تحميل الآيات.';
      el('retryVerses').hidden=false;
    }
  }
  function exportData() {
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download='خريطة-سورة-البقرة-بيانات.json';
    document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function importData(file) {
    const reader=new FileReader();
    reader.onload=()=>{
      try {
        const parsed=JSON.parse(String(reader.result));
        const candidate=parsed.root?parsed:{title:source.title,root:parsed};
        if (!candidate.root || !Array.isArray(candidate.root.children)) throw new Error('invalid');
        data=candidate; selectedId=null; expanded=new Set(['root']); indexTree(); saveData(); render(); inspector.hidden=true;
        el('saveStatus').textContent='تم استيراد البيانات وحفظها';
      } catch(e) { alert('تعذّر استيراد الملف. تأكد من اختيار ملف JSON صادر من هذه الخريطة.'); }
    };
    reader.readAsText(file,'utf-8');
  }
  function resetData() {
    if (!confirm('سيؤدي ذلك إلى حذف التعديلات المحفوظة في هذا المتصفح واستعادة العناوين الأصلية. هل تتابع؟')) return;
    data=clone(originalData); selectedId=null; expanded=new Set(['root']);
    try { localStorage.removeItem(STORAGE_KEY); } catch(e) {}
    indexTree(); render(); inspector.hidden=true;
    el('saveStatus').textContent='تمت استعادة النسخة الأصلية';
  }

  // Search and map controls
  el('searchInput').addEventListener('input',ev=>{
    query=normalize(ev.target.value.trim());
    el('clearSearch').hidden=!ev.target.value;
    if(query) allNodes().forEach(n=>{ if(nodeMatches(n)) openAncestors(n.id); });
    render();
  });
  el('clearSearch').addEventListener('click',()=>{ el('searchInput').value=''; query=''; el('clearSearch').hidden=true; render(); });
  el('expandAll').addEventListener('click',()=>{ allNodes().forEach(n=>{if((n.children||[]).length) expanded.add(n.id);}); render(); });
  el('collapseAll').addEventListener('click',()=>{ expanded=new Set(['root']); render(); });
  el('zoomIn').addEventListener('click',()=>setZoom(zoom+.1));
  el('zoomOut').addEventListener('click',()=>setZoom(zoom-.1));
  el('fitWidth').addEventListener('click',fitWidth);
  el('addMain').addEventListener('click',()=>openEditor('add',null,'root'));
  el('editNode').addEventListener('click',()=>{if(selectedId)openEditor('edit',selectedId);});
  el('addChild').addEventListener('click',()=>{if(selectedId && (levelMap.get(selectedId)||0)<3)openEditor('add',null,selectedId);});
  el('deleteNode').addEventListener('click',deleteSelectedNode);
  el('moveRight').addEventListener('click',()=>moveSelectedNode(-1));
  el('moveLeft').addEventListener('click',()=>moveSelectedNode(1));
  el('closeVerses').addEventListener('click',()=>{el('verseBackdrop').hidden=true;});
  el('retryVerses').addEventListener('click',()=>{verseLoadPromise=null;verseStore=null;showVerses(activeVerseNode || data.root);});
  el('verseBackdrop').addEventListener('click',ev=>{if(ev.target===el('verseBackdrop'))el('verseBackdrop').hidden=true;});
  el('closeInspector').addEventListener('click',()=>{inspector.hidden=true;selectedId=null;render();});
  el('nodeForm').addEventListener('submit',saveEditor);
  el('cancelEditor').addEventListener('click',closeEditor);
  el('cancelEditorTop').addEventListener('click',closeEditor);
  editorBackdrop.addEventListener('click',ev=>{if(ev.target===editorBackdrop)closeEditor();});
  el('exportData').addEventListener('click',exportData);
  el('importData').addEventListener('click',()=>el('importFile').click());
  el('importFile').addEventListener('change',ev=>{if(ev.target.files[0])importData(ev.target.files[0]);ev.target.value='';});
  el('resetData').addEventListener('click',resetData);
  window.addEventListener('keydown',ev=>{if(ev.key==='Escape'){closeEditor();el('verseBackdrop').hidden=true;}});
  // إصبعان للتكبير والتصغير؛ إصبع واحد يحرّك الخريطة
  let pinch=null;
  const touchInfo=ev=>{
    const [a,b]=ev.touches;
    return {d:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)||1,x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2};
  };
  graphViewport.addEventListener('touchstart',ev=>{ pinch=ev.touches.length===2?{d:touchInfo(ev).d,zoom}:null; },{passive:true});
  graphViewport.addEventListener('touchmove',ev=>{
    if (!pinch || ev.touches.length!==2) return;
    if (ev.cancelable) ev.preventDefault();
    const t=touchInfo(ev);
    zoomAt(pinch.zoom*t.d/pinch.d,t.x,t.y);
  },{passive:false});
  ['touchend','touchcancel'].forEach(n=>graphViewport.addEventListener(n,()=>{pinch=null;}));
  graphViewport.addEventListener('gesturestart',ev=>ev.preventDefault());

  let resizeRaf=0;
  let lastWidth=window.innerWidth;
  window.addEventListener('resize',()=>{
    // شريط العنوان ولوحة المفاتيح يغيّران الارتفاع فقط؛ أما قلب الجهاز فيغيّر العرض
    if (window.innerWidth===lastWidth) return;
    lastWidth=window.innerWidth;
    cancelAnimationFrame(resizeRaf);
    resizeRaf=requestAnimationFrame(()=>{ render(); fitWidth(); });
  });

  loadSaved();
  expanded=new Set(['root']);
  render();
  requestAnimationFrame(fitWidth);
})();
