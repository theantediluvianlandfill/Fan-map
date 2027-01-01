(() => {
  const FAN_MODES = ['up', 'down', '360'];
  const LINE_COLORS = ['#d4af37', '#e61e1e', '#ffffff', '#4fd2ff', '#7CFF6B', '#ff7ad9'];
  const MAX_HISTORY = 120;
  const UNIT_LABEL = { ft: 'ft', in: 'in', m: 'm', mi: 'mi', km: 'km' };

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const els = {
    hint: document.getElementById('drop-hint'),
    photoFile: document.getElementById('photo-file'),
    loadFile: document.getElementById('load-file'),
    panel: document.getElementById('panel'),
    fanMode: document.getElementById('btn-fan-mode'),
    lock: document.getElementById('btn-lock'),
    lineEditor: document.getElementById('line-editor'),
    toast: document.getElementById('toast'),
    headingGrid: document.getElementById('heading-grid'),
    opacity: document.getElementById('opacity'),
    lineWidth: document.getElementById('line-width'),
    labelsOn: document.getElementById('labels-on'),
    gridOn: document.getElementById('grid-on'),
    gridSpacing: document.getElementById('grid-spacing'),
    gridFollow: document.getElementById('grid-follow-fan'),
    gridUnit: document.getElementById('grid-spacing-unit'),
  };

  const logo = new Image();
  logo.src = './logo.png';

  const view = { zoom: 1, panX: 0, panY: 0, fitZoom: 1, cssW: 1, cssH: 1, dpr: 1 };
  let photoImage = null;
  let state = emptyState();
  let history = [];
  let future = [];
  let gesture = null;
  let pointers = new Map();
  let scaleMode = false;
  let scaleDraft = null;
  let selectedId = null;
  let editingLabel = null;
  let toastTimer = 0;
  let spacePan = false;
  let wheelHistoryArmed = false;
  let wheelHistoryTimer = 0;
  let moveFanMode = false;

  function emptyState() {
    return {
      photo: null,
      fan: { x: 0, y: 0, rot: 0, mode: 'up', opacity: 0.8, lineWidth: 2, radius: 200 },
      overlay: 'fan',
      lastFanMode: 'up',
      photoRot: 0,
      view: { zoom: 1, panX: 0, panY: 0 },
      lines: [],
      fanLabels: {},
      labelsOn: true,
      grid: { on: false, spacing: 50, followFan: false },
      scale: null,
      lock: false,
      lastLineWidth: 2,
    };
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function snapshot() {
    return clone({
      photoRot: state.photoRot,
      fan: state.fan,
      overlay: state.overlay,
      lastFanMode: state.lastFanMode,
      view: { zoom: view.zoom, panX: view.panX, panY: view.panY },
      lines: state.lines,
      fanLabels: state.fanLabels,
      labelsOn: state.labelsOn,
      grid: state.grid,
      scale: state.scale,
      lock: state.lock,
      lastLineWidth: state.lastLineWidth,
    });
  }

  function restoreSnap(snap) {
    state.photoRot = snap.photoRot;
    state.fan = clone(snap.fan);
    state.overlay = snap.overlay === 'compass' ? 'compass' : 'fan';
    state.lastFanMode = FAN_MODES.includes(snap.lastFanMode) ? snap.lastFanMode : state.fan.mode;
    view.zoom = snap.view.zoom;
    view.panX = snap.view.panX;
    view.panY = snap.view.panY;
    state.lines = clone(snap.lines);
    state.fanLabels = clone(snap.fanLabels);
    state.labelsOn = snap.labelsOn;
    state.grid = clone(snap.grid);
    state.scale = clone(snap.scale);
    state.lock = snap.lock;
    state.lastLineWidth = Number(snap.lastLineWidth) || 2;
    selectedId = null;
    syncUi();
    draw();
  }

  function pushHistory() {
    history.push(snapshot());
    if (history.length > MAX_HISTORY) history.shift();
    future = [];
    syncUndo();
  }

  function undo() {
    if (!history.length) return;
    future.push(snapshot());
    restoreSnap(history.pop());
    syncUndo();
  }

  function redo() {
    if (!future.length) return;
    history.push(snapshot());
    restoreSnap(future.pop());
    syncUndo();
  }

  function clearHistory() {
    history = [];
    future = [];
    syncUndo();
  }

  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200);
  }

  function wrap360(deg) {
    return ((deg % 360) + 360) % 360;
  }

  function headingDir(heading, fanRot) {
    const h = ((heading + fanRot) * Math.PI) / 180;
    return { x: -Math.cos(h), y: -Math.sin(h) };
  }

  function activeMode() {
    return state.overlay === 'compass' ? 'compass' : state.fan.mode;
  }

  function rayLabels(mode) {
    const labels = [];
    if (mode === '360' || mode === 'compass') {
      for (let k = 0; k < 360; k += 10) labels.push(k);
    } else if (mode === 'down') {
      for (let k = 180; k <= 360; k += 10) labels.push(k === 360 ? 0 : k);
    } else {
      for (let k = 0; k <= 180; k += 10) labels.push(k);
    }
    return labels;
  }

  function isOddTen(label) {
    return label % 20 === 10;
  }

  function photoToScreen(px, py) {
    if (!state.photo) return { x: 0, y: 0 };
    const cx = state.photo.w / 2;
    const cy = state.photo.h / 2;
    const dx = px - cx;
    const dy = py - cy;
    const rad = (state.photoRot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    return {
      x: view.cssW / 2 + view.panX + rx * view.zoom,
      y: view.cssH / 2 + view.panY + ry * view.zoom,
    };
  }

  function screenToPhoto(sx, sy) {
    if (!state.photo) return { x: 0, y: 0 };
    const rx = (sx - view.cssW / 2 - view.panX) / view.zoom;
    const ry = (sy - view.cssH / 2 - view.panY) / view.zoom;
    const rad = (-state.photoRot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = rx * cos - ry * sin;
    const dy = rx * sin + ry * cos;
    return { x: dx + state.photo.w / 2, y: dy + state.photo.h / 2 };
  }

  function dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function pixelsPerUnit() {
    if (!state.scale) return null;
    const len = Math.hypot(state.scale.x2 - state.scale.x1, state.scale.y2 - state.scale.y1);
    if (!(len > 0) || !(state.scale.real > 0)) return null;
    return len / state.scale.real;
  }

  function formatLength(px) {
    const ppu = pixelsPerUnit();
    if (!ppu) return `${px.toFixed(1)} px`;
    return `${(px / ppu).toFixed(2)} ${UNIT_LABEL[state.scale.unit] || state.scale.unit}`;
  }

  function linePixelLength(line) {
    return line.lenA + line.lenB;
  }

  function defaultLabelText(line) {
    const heading = `${Number(line.heading).toFixed(line.heading % 1 ? 1 : 0)}°`;
    if (pixelsPerUnit()) return `${heading} · ${formatLength(linePixelLength(line))}`;
    return heading;
  }

  function fanLabelText(label) {
    return `${label}°`;
  }

  function ensureFanLabel(label) {
    const key = String(label);
    if (!state.fanLabels[key]) {
      state.fanLabels[key] = {
        ox: 0,
        oy: 0,
        text: fanLabelText(label),
        custom: false,
        dragged: false,
      };
    }
    return state.fanLabels[key];
  }

  function fanLabelPhotoPos(label) {
    const meta = ensureFanLabel(label);
    if (meta.dragged) return { x: state.fan.x + meta.ox, y: state.fan.y + meta.oy };
    const dir = headingDir(label, state.fan.rot);
    const pad = 26 / Math.max(view.zoom, 0.001);
    return {
      x: state.fan.x + dir.x * (state.fan.radius + pad),
      y: state.fan.y + dir.y * (state.fan.radius + pad),
    };
  }

  function lineEndpoints(line) {
    const dir = headingDir(line.heading, state.fan.rot);
    return {
      a: { x: line.x + dir.x * line.lenA, y: line.y + dir.y * line.lenA },
      b: { x: line.x - dir.x * line.lenB, y: line.y - dir.y * line.lenB },
      dir,
    };
  }

  function fitPhoto() {
    if (!state.photo) return;
    const padX = 24;
    const padY = 150;
    const zx = (view.cssW - padX * 2) / state.photo.w;
    const zy = (view.cssH - padY * 2) / state.photo.h;
    view.fitZoom = Math.max(0.02, Math.min(zx, zy));
    view.zoom = view.fitZoom;
    view.panX = 0;
    view.panY = 0;
  }

  function clampZoom(z) {
    const min = view.fitZoom;
    const max = Math.max(1, view.fitZoom) * 8;
    return Math.max(min, Math.min(max, z));
  }

  function layoutChrome() {
    const top = document.getElementById('topbar').offsetHeight;
    const bottom = document.getElementById('bottom').offsetHeight;
    document.documentElement.style.setProperty('--topbar-h', `${top}px`);
    document.documentElement.style.setProperty('--bottom-h', `${bottom}px`);
    const editor = els.lineEditor;
    if (!editor.hidden) {
      const gap = 8;
      const available = Math.max(120, window.innerHeight - top - bottom - gap * 2);
      const maxH = window.innerWidth <= 720 ? Math.min(220, available) : available;
      editor.style.maxHeight = `${maxH}px`;
      if (window.innerWidth <= 720) {
        editor.style.top = 'auto';
        editor.style.bottom = `${bottom + gap}px`;
      } else {
        editor.style.top = `${top + gap}px`;
        editor.style.bottom = 'auto';
      }
    }
  }

  function resize() {
    view.dpr = Math.max(1, window.devicePixelRatio || 1);
    view.cssW = window.innerWidth;
    view.cssH = window.innerHeight;
    canvas.width = Math.round(view.cssW * view.dpr);
    canvas.height = Math.round(view.cssH * view.dpr);
    canvas.style.width = `${view.cssW}px`;
    canvas.style.height = `${view.cssH}px`;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    layoutChrome();
    draw();
  }

  function viewCenterPhoto() {
    const top = document.getElementById('topbar').offsetHeight;
    const bottom = document.getElementById('bottom').offsetHeight;
    return screenToPhoto(view.cssW / 2, top + (view.cssH - top - bottom) / 2);
  }

  function selectedUnlockedLine() {
    const line = selectedLine();
    return line && !line.locked ? line : null;
  }

  function scaleLineLengths(line, factor) {
    line.lenA = Math.max(4, line.lenA * factor);
    line.lenB = Math.max(4, line.lenB * factor);
  }

  function applyPhotoTransform(target) {
    target.translate(view.cssW / 2 + view.panX, view.cssH / 2 + view.panY);
    target.rotate((state.photoRot * Math.PI) / 180);
    target.scale(view.zoom, view.zoom);
    target.translate(-state.photo.w / 2, -state.photo.h / 2);
  }

  function drawGrid(target) {
    if (!state.grid.on || !state.photo) return;
    const ppu = pixelsPerUnit();
    const spacing = ppu ? state.grid.spacing * ppu : state.grid.spacing;
    if (!(spacing > 1)) return;
    target.save();
    target.strokeStyle = 'rgba(212, 175, 55, 0.35)';
    target.lineWidth = 1 / view.zoom;
    const rot = state.grid.followFan ? state.fan.rot : 0;
    target.translate(state.fan.x, state.fan.y);
    target.rotate((rot * Math.PI) / 180);
    const extent = Math.hypot(state.photo.w, state.photo.h);
    const start = -Math.ceil(extent / spacing) * spacing;
    const end = Math.ceil(extent / spacing) * spacing;
    target.beginPath();
    for (let x = start; x <= end; x += spacing) {
      target.moveTo(x, -extent);
      target.lineTo(x, extent);
    }
    for (let y = start; y <= end; y += spacing) {
      target.moveTo(-extent, y);
      target.lineTo(extent, y);
    }
    target.stroke();
    target.restore();
  }

  function drawFan(target) {
    const labels = rayLabels(activeMode());
    target.save();
    target.globalAlpha = state.fan.opacity;
    target.lineCap = 'round';
    target.lineWidth = state.fan.lineWidth / view.zoom;
    for (const label of labels) {
      const dir = headingDir(label, state.fan.rot);
      target.strokeStyle = isOddTen(label) ? '#E61E1E' : '#FFFFFF';
      target.beginPath();
      target.moveTo(state.fan.x, state.fan.y);
      target.lineTo(state.fan.x + dir.x * state.fan.radius, state.fan.y + dir.y * state.fan.radius);
      target.stroke();
    }
    target.restore();

    target.save();
    target.fillStyle = '#d4af37';
    target.strokeStyle = '#111';
    target.lineWidth = 2 / view.zoom;
    target.beginPath();
    target.arc(state.fan.x, state.fan.y, 8 / view.zoom, 0, Math.PI * 2);
    target.fill();
    target.stroke();
    target.restore();
  }

  function drawLines(target) {
    for (const line of state.lines) {
      if (line.hidden) continue;
      const ends = lineEndpoints(line);
      target.save();
      target.strokeStyle = line.color;
      target.lineWidth = lineWidthOf(line) / view.zoom;
      target.lineCap = 'round';
      target.beginPath();
      target.moveTo(ends.a.x, ends.a.y);
      target.lineTo(ends.b.x, ends.b.y);
      target.stroke();
      target.restore();
    }
    if (state.scale) {
      target.save();
      target.strokeStyle = '#7CFF6B';
      target.lineWidth = 2 / view.zoom;
      target.setLineDash([8 / view.zoom, 6 / view.zoom]);
      target.beginPath();
      target.moveTo(state.scale.x1, state.scale.y1);
      target.lineTo(state.scale.x2, state.scale.y2);
      target.stroke();
      target.restore();
    }
    if (scaleDraft) {
      target.save();
      target.strokeStyle = '#7CFF6B';
      target.lineWidth = 2 / view.zoom;
      target.beginPath();
      target.moveTo(scaleDraft.x1, scaleDraft.y1);
      target.lineTo(scaleDraft.x2, scaleDraft.y2);
      target.stroke();
      target.restore();
    }
  }

  function syncLineThickness(line) {
    const slider = document.getElementById('line-thickness');
    const preview = document.getElementById('line-thickness-preview');
    if (!slider || !preview || !line) return;
    const width = lineWidthOf(line);
    slider.value = String(width);
    const pctx = preview.getContext('2d');
    pctx.clearRect(0, 0, preview.width, preview.height);
    pctx.strokeStyle = line.color || '#d4af37';
    pctx.lineWidth = width;
    pctx.lineCap = 'round';
    pctx.beginPath();
    pctx.moveTo(8, preview.height / 2);
    pctx.lineTo(preview.width - 8, preview.height / 2);
    pctx.stroke();
  }

  function setSelectedLineWidth(value, record) {
    const line = selectedLine();
    if (!line) return;
    if (record) pushHistory();
    line.width = lineWidthOf({ width: value });
    state.lastLineWidth = line.width;
    syncLineThickness(line);
    draw();
  }

  function lineWidthOf(line) {
    const width = Number(line && line.width);
    return Number.isFinite(width) ? Math.max(0.5, Math.min(12, width)) : 2;
  }

  function drawJoinDot(target, x, y, widthPx, color) {
    target.fillStyle = color;
    target.beginPath();
    target.arc(x, y, Math.max(0.25, widthPx / 2), 0, Math.PI * 2);
    target.fill();
  }

  function drawScreenLabel(text, x, y, color) {
    ctx.font = '700 13px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function drawLeadersAndLabels() {
    if (!state.photo) return;
    const labels = rayLabels(activeMode());
    for (const label of labels) {
      const dir = headingDir(label, state.fan.rot);
      const tip = photoToScreen(
        state.fan.x + dir.x * state.fan.radius,
        state.fan.y + dir.y * state.fan.radius,
      );
      const meta = ensureFanLabel(label);
      const labelPt = fanLabelPhotoPos(label);
      const pos = photoToScreen(labelPt.x, labelPt.y);
      if (state.labelsOn) {
        ctx.strokeStyle = 'rgba(212,175,55,0.8)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
        drawJoinDot(ctx, tip.x, tip.y, state.fan.lineWidth, isOddTen(label) ? '#E61E1E' : '#FFFFFF');
      }
      drawScreenLabel(meta.custom ? meta.text : fanLabelText(label), pos.x, pos.y, isOddTen(label) ? '#E61E1E' : '#FFFFFF');
    }

    if (!state.labelsOn) return;
    for (const line of state.lines) {
      if (line.hidden) continue;
      const anchor = photoToScreen(line.x, line.y);
      const pos = photoToScreen(line.labelX, line.labelY);
      ctx.strokeStyle = line.color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(anchor.x, anchor.y);
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();
      drawJoinDot(ctx, anchor.x, anchor.y, lineWidthOf(line), line.color);
      const text = line.labelCustom ? line.labelText : defaultLabelText(line);
      drawScreenLabel(text, pos.x, pos.y, line.color);
    }
  }

  function draw() {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.cssW, view.cssH);
    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, view.cssW, view.cssH);
    if (!state.photo || !photoImage) return;
    ctx.save();
    applyPhotoTransform(ctx);
    ctx.drawImage(photoImage, 0, 0, state.photo.w, state.photo.h);
    drawGrid(ctx);
    drawFan(ctx);
    if (state.overlay === 'compass') drawCompass(ctx);
    drawLines(ctx);
    ctx.restore();
    drawLeadersAndLabels();
    drawFanHandles();
  }

  function drawCompass(target) {
    const radius = compassRingRadius();
    target.save();
    target.globalAlpha = state.fan.opacity;
    target.lineCap = 'butt';
    for (let deg = 0; deg < 360; deg += 1) {
      const dir = headingDir(deg, state.fan.rot);
      const outer = radius * 1.08;
      const inner = deg % 10 === 0 ? radius * 0.98 : deg % 5 === 0 ? radius * 1.015 : radius * 1.045;
      target.strokeStyle = deg % 10 === 0 ? (isOddTen(deg) ? '#E61E1E' : '#FFFFFF') : 'rgba(255,255,255,0.85)';
      target.lineWidth = (deg % 5 === 0 ? 1.6 : 1) / view.zoom;
      target.beginPath();
      target.moveTo(state.fan.x + dir.x * inner, state.fan.y + dir.y * inner);
      target.lineTo(state.fan.x + dir.x * outer, state.fan.y + dir.y * outer);
      target.stroke();
    }
    target.restore();
  }

  function drawFanHandles() {
    if (!state.photo) return;
    const { center, move } = fanHandlePoints();
    ctx.save();
    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(center.x - 10, center.y);
    ctx.lineTo(center.x + 10, center.y);
    ctx.moveTo(center.x, center.y - 10);
    ctx.lineTo(center.x, center.y + 10);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(center.x, center.y);
    ctx.lineTo(move.x, move.y);
    ctx.stroke();
    ctx.fillStyle = '#d4af37';
    ctx.beginPath();
    ctx.arc(move.x, move.y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawLineMoveHandle();

    if (state.overlay === 'compass') {
      const radiusPx = compassRingRadius() * view.zoom;
      const step = window.innerWidth > 720 && radiusPx > 280 ? 5 : 10;
      for (let deg = 0; deg < 360; deg += step) {
        if (step === 10 && deg % 10 !== 0) continue;
        const dir = headingDir(deg, state.fan.rot);
        const pos = photoToScreen(
          state.fan.x + dir.x * compassRingRadius() * 1.16,
          state.fan.y + dir.y * compassRingRadius() * 1.16,
        );
        if (step === 5 && deg % 10 !== 0) {
          drawScreenLabel(`${deg}°`, pos.x, pos.y, '#f0d78c');
        }
      }
    }
  }

  function hitLabel(sx, sy) {
    if (!state.photo) return null;
    const labels = rayLabels(activeMode());
    for (const label of labels) {
      const labelPt = fanLabelPhotoPos(label);
      const pos = photoToScreen(labelPt.x, labelPt.y);
      if (Math.hypot(sx - pos.x, sy - pos.y) <= 22) return { kind: 'fan', label };
    }
    if (!state.labelsOn) return null;
    for (let i = state.lines.length - 1; i >= 0; i -= 1) {
      const line = state.lines[i];
      if (line.hidden) continue;
      const pos = photoToScreen(line.labelX, line.labelY);
      if (Math.hypot(sx - pos.x, sy - pos.y) <= 22) return { kind: 'line', id: line.id };
    }
    return null;
  }

  function hitLineEnd(sx, sy) {
    for (let i = state.lines.length - 1; i >= 0; i -= 1) {
      const line = state.lines[i];
      if (line.hidden) continue;
      const ends = lineEndpoints(line);
      const a = photoToScreen(ends.a.x, ends.a.y);
      const b = photoToScreen(ends.b.x, ends.b.y);
      if (Math.hypot(sx - a.x, sy - a.y) <= 16) return { line, side: 'A' };
      if (Math.hypot(sx - b.x, sy - b.y) <= 16) return { line, side: 'B' };
    }
    return null;
  }

  function pointToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function hitLine(sx, sy) {
    for (let i = state.lines.length - 1; i >= 0; i -= 1) {
      const line = state.lines[i];
      if (line.hidden) continue;
      const ends = lineEndpoints(line);
      const a = photoToScreen(ends.a.x, ends.a.y);
      const b = photoToScreen(ends.b.x, ends.b.y);
      if (pointToSegment(sx, sy, a.x, a.y, b.x, b.y) <= 12) return line;
    }
    return null;
  }

  function hitFanCenter(sx, sy) {
    const c = photoToScreen(state.fan.x, state.fan.y);
    return Math.hypot(sx - c.x, sy - c.y) <= 18;
  }

  function selectedLine() {
    return state.lines.find((line) => line.id === selectedId) || null;
  }

  function syncUndo() {
    document.getElementById('btn-undo').disabled = !history.length;
    document.getElementById('btn-redo').disabled = !future.length;
  }

  function modeLabel(mode) {
    if (mode === 'down') return 'Down';
    if (mode === '360') return '360°';
    return 'Up';
  }

  function syncUi() {
    els.hint.hidden = Boolean(state.photo);
    els.fanMode.textContent = `Fan: ${modeLabel(state.fan.mode)}`;
    const compassBtn = document.getElementById('btn-compass');
    compassBtn.textContent = state.overlay === 'compass' ? 'Compass' : 'Fan';
    compassBtn.setAttribute('aria-pressed', state.overlay === 'compass' ? 'true' : 'false');
    compassBtn.classList.toggle('on', state.overlay === 'compass');
    els.lock.setAttribute('aria-pressed', state.lock ? 'true' : 'false');
    els.lock.classList.toggle('on', state.lock);
    els.lock.textContent = state.lock ? 'Locked' : 'Lock';
    document.getElementById('fan-rot-val').textContent = state.fan.rot.toFixed(2);
    document.getElementById('photo-rot-val').textContent = state.photoRot.toFixed(2);
    document.getElementById('fan-rot-input').value = state.fan.rot.toFixed(2);
    document.getElementById('photo-rot-input').value = state.photoRot.toFixed(2);
    const moveBtn = document.getElementById('btn-move-fan');
    moveBtn.setAttribute('aria-pressed', moveFanMode ? 'true' : 'false');
    moveBtn.classList.toggle('on', moveFanMode);
    els.opacity.value = String(Math.round(state.fan.opacity * 100));
    document.getElementById('opacity-val').textContent = String(Math.round(state.fan.opacity * 100));
    els.lineWidth.value = String(state.fan.lineWidth);
    document.getElementById('width-val').textContent = state.fan.lineWidth.toFixed(1);
    syncRayControls();
    els.labelsOn.checked = state.labelsOn;
    els.gridOn.checked = state.grid.on;
    els.gridFollow.checked = state.grid.followFan;
    els.gridSpacing.value = String(state.grid.spacing);
    els.gridUnit.textContent = state.scale ? UNIT_LABEL[state.scale.unit] : 'px';
    updateLineEditor();
    syncUndo();
    layoutChrome();
  }

  function lengthReadout(line) {
    const total = linePixelLength(line);
    const sides = `${line.lenA.toFixed(1)} / ${line.lenB.toFixed(1)} px`;
    if (pixelsPerUnit()) return `Length: ${formatLength(total)} (${sides})`;
    return `Length: ${sides}`;
  }

  function updateLineEditor() {
    const line = selectedLine();
    els.lineEditor.hidden = !line || !els.panel.hidden;
    if (!line) return;
    document.getElementById('line-heading').value = String(line.heading);
    document.getElementById('line-length-readout').textContent = lengthReadout(line);
    document.getElementById('line-color').value = line.color;
    document.getElementById('line-hidden').checked = line.hidden;
    document.getElementById('line-label').value = line.labelCustom ? line.labelText : defaultLabelText(line);
    syncLineThickness(line);
    const lockBtn = document.getElementById('btn-line-lock');
    lockBtn.textContent = line.locked ? 'Unlock' : 'Lock';
    document.getElementById('line-hint').textContent = line.locked
      ? 'Locked. Unlock to change length or position.'
      : 'Pinch to set length. Drag anywhere to move. Lock when done.';
    layoutChrome();
  }

  function openPanel(name) {
    const map = {
      'rotate-fan': 'panel-rotate-fan',
      'rotate-photo': 'panel-rotate-photo',
      drop: 'panel-drop',
      scale: 'panel-scale',
      grid: 'panel-grid',
      labels: 'panel-labels',
      opacity: 'panel-opacity',
      rays: 'panel-rays',
    };
    const next = name || null;
    els.panel.hidden = !next;
    els.panel.dataset.open = next || '';
    for (const id of Object.values(map)) document.getElementById(id).hidden = true;
    if (next && map[next]) document.getElementById(map[next]).hidden = false;
    for (const btn of document.querySelectorAll('#bottom-buttons .btn')) {
      btn.setAttribute('aria-expanded', 'false');
    }
    const btnMap = {
      'rotate-fan': 'btn-rotate-fan',
      'rotate-photo': 'btn-rotate-photo',
      drop: 'btn-drop',
      scale: 'btn-scale',
      grid: 'btn-grid',
      labels: 'btn-labels',
      opacity: 'btn-opacity',
      rays: 'btn-rays',
    };
    if (next && btnMap[next]) document.getElementById(btnMap[next]).setAttribute('aria-expanded', 'true');
    updateLineEditor();
    layoutChrome();
  }

  function closePanel() {
    openPanel(null);
  }

  function rotateAroundFan(delta) {
    const before = photoToScreen(state.fan.x, state.fan.y);
    state.photoRot = wrap360(state.photoRot + delta);
    const after = photoToScreen(state.fan.x, state.fan.y);
    view.panX += before.x - after.x;
    view.panY += before.y - after.y;
  }

  function applyRotation(which, delta, record) {
    if (!state.photo) return;
    if (record) pushHistory();
    if (state.lock) {
      rotateAroundFan(delta);
    } else if (which === 'fan') {
      state.fan.rot = wrap360(state.fan.rot + delta);
    } else {
      state.photoRot = wrap360(state.photoRot + delta);
    }
    syncUi();
    draw();
  }

  function setRotation(which, value) {
    if (!state.photo || !Number.isFinite(value)) return;
    pushHistory();
    if (state.lock) {
      const current = state.photoRot;
      rotateAroundFan(value - current);
    } else if (which === 'fan') {
      state.fan.rot = wrap360(value);
    } else {
      state.photoRot = wrap360(value);
    }
    syncUi();
    draw();
  }

  async function decodeImage(blob) {
    if (window.createImageBitmap) {
      try {
        const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        return bmp;
      } catch {
        /* fall through */
      }
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not read that image'));
        el.src = url;
      });
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function setPhotoFromBlob(blob, name, dataUrl) {
    const image = await decodeImage(blob);
    const w = image.width;
    const h = image.height;
    photoImage = image;
    state = emptyState();
    state.photo = {
      w,
      h,
      name: name || 'photo',
      mime: blob.type || 'image/png',
      dataUrl: dataUrl || (await blobToDataUrl(blob)),
    };
    state.fan.x = w / 2;
    state.fan.y = h / 2;
    state.fan.radius = 0.42 * Math.min(w, h);
    syncRayControls();
    state.fanLabels = {};
    selectedId = null;
    scaleMode = false;
    scaleDraft = null;
    fitPhoto();
    clearHistory();
    syncUi();
    draw();
    toast('Photo loaded');
  }

  async function loadPhotoFile(file) {
    if (!file) return;
    const type = (file.type || '').toLowerCase();
    const name = file.name || 'photo';
    const ok = /image\/(jpeg|png|webp|heic|heif)/.test(type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(name);
    if (!ok && type && !type.startsWith('image/')) {
      toast('Use a JPG, PNG, WebP, or HEIC photo');
      return;
    }
    try {
      await setPhotoFromBlob(file, name);
    } catch (err) {
      toast(err.message || 'Could not open that photo');
    }
  }

  function stampName(prefix, ext) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${prefix}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.${ext}`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function saveSetup() {
    if (!state.photo) {
      toast('Load a photo first');
      return;
    }
    const payload = {
      format: 'photo-fan-viewer',
      version: 1,
      savedAt: new Date().toISOString(),
      photo: state.photo,
      photoRot: state.photoRot,
      fan: state.fan,
      overlay: state.overlay,
      lastFanMode: state.lastFanMode,
      view: { zoom: view.zoom, panX: view.panX, panY: view.panY, fitZoom: view.fitZoom },
      lines: state.lines,
      fanLabels: state.fanLabels,
      labelsOn: state.labelsOn,
      grid: state.grid,
      scale: state.scale,
      lock: state.lock,
      lastLineWidth: state.lastLineWidth,
    };
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    downloadBlob(blob, stampName('photo-fan', 'json'));
    toast('Setup saved');
  }

  async function loadSetupFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data || data.format !== 'photo-fan-viewer' || !data.photo || !data.photo.dataUrl) {
        throw new Error('That file is not a Photo Fan save');
      }
      const res = await fetch(data.photo.dataUrl);
      const blob = await res.blob();
      const image = await decodeImage(blob);
      photoImage = image;
      state = emptyState();
      state.photo = data.photo;
      state.photo.w = image.width;
      state.photo.h = image.height;
      state.photoRot = Number(data.photoRot) || 0;
      state.fan = { ...state.fan, ...data.fan };
      state.fan.radius = clampRayLength(Number(state.fan.radius) || compassRingRadius());
      if (state.fan.mode === 'compass') state.fan.mode = '360';
      state.lastFanMode = FAN_MODES.includes(data.lastFanMode) ? data.lastFanMode : state.fan.mode;
      state.overlay = data.overlay === 'compass' || data.fan.mode === 'compass' ? 'compass' : 'fan';
      if (!FAN_MODES.includes(state.fan.mode)) state.fan.mode = state.lastFanMode;
      state.lines = Array.isArray(data.lines)
        ? data.lines.map((line) => ({ ...line, locked: line.locked !== false, width: lineWidthOf(line) }))
        : [];
      state.fanLabels = data.fanLabels || {};
      state.labelsOn = data.labelsOn !== false;
      state.grid = { ...state.grid, ...(data.grid || {}) };
      state.scale = data.scale || null;
      state.lock = Boolean(data.lock);
      state.lastLineWidth = lineWidthOf({ width: data.lastLineWidth });
      if (data.view) {
        view.zoom = data.view.zoom || 1;
        view.panX = data.view.panX || 0;
        view.panY = data.view.panY || 0;
        view.fitZoom = data.view.fitZoom || view.fitZoom;
      } else {
        fitPhoto();
      }
      selectedId = null;
      scaleMode = false;
      clearHistory();
      syncUi();
      draw();
      toast('Setup loaded');
    } catch (err) {
      toast(err.message || 'Could not load that file');
    }
  }

  function renderExportCanvas() {
    const rot = ((state.photoRot % 360) + 360) % 360;
    const rad = (rot * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const outW = Math.max(1, Math.round(state.photo.w * cos + state.photo.h * sin));
    const outH = Math.max(1, Math.round(state.photo.w * sin + state.photo.h * cos));
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const octx = out.getContext('2d');
    octx.fillStyle = '#000';
    octx.fillRect(0, 0, outW, outH);
    octx.save();
    octx.translate(outW / 2, outH / 2);
    octx.rotate(rad);
    octx.translate(-state.photo.w / 2, -state.photo.h / 2);
    octx.drawImage(photoImage, 0, 0, state.photo.w, state.photo.h);
    const savedZoom = view.zoom;
    view.zoom = 1;
    drawGrid(octx);
    drawFan(octx);
    if (state.overlay === 'compass') drawCompass(octx);
    drawLines(octx);
    view.zoom = savedZoom;

    const toExport = (px, py) => {
      const dx = px - state.photo.w / 2;
      const dy = py - state.photo.h / 2;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      return { x: outW / 2 + dx * c - dy * s, y: outH / 2 + dx * s + dy * c };
    };

    octx.font = '700 16px "Segoe UI", sans-serif';
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    for (const label of rayLabels(activeMode())) {
      const dir = headingDir(label, state.fan.rot);
      const tip = toExport(state.fan.x + dir.x * state.fan.radius, state.fan.y + dir.y * state.fan.radius);
      const meta = ensureFanLabel(label);
      const labelPt = fanLabelPhotoPos(label);
      const pos = toExport(labelPt.x, labelPt.y);
      if (state.labelsOn) {
        octx.strokeStyle = 'rgba(212,175,55,0.85)';
        octx.lineWidth = 1.5;
        octx.beginPath();
        octx.moveTo(tip.x, tip.y);
        octx.lineTo(pos.x, pos.y);
        octx.stroke();
        drawJoinDot(octx, tip.x, tip.y, state.fan.lineWidth, isOddTen(label) ? '#E61E1E' : '#FFFFFF');
      }
      const text = meta.custom ? meta.text : fanLabelText(label);
      octx.lineWidth = 4;
      octx.strokeStyle = 'rgba(0,0,0,0.85)';
      octx.strokeText(text, pos.x, pos.y);
      octx.fillStyle = isOddTen(label) ? '#E61E1E' : '#FFFFFF';
      octx.fillText(text, pos.x, pos.y);
    }
    if (state.labelsOn) {
      for (const line of state.lines) {
        if (line.hidden) continue;
        const anchor = toExport(line.x, line.y);
        const pos = toExport(line.labelX, line.labelY);
        octx.strokeStyle = line.color;
        octx.lineWidth = 1.5;
        octx.beginPath();
        octx.moveTo(anchor.x, anchor.y);
        octx.lineTo(pos.x, pos.y);
        octx.stroke();
        drawJoinDot(octx, anchor.x, anchor.y, lineWidthOf(line), line.color);
        const text = line.labelCustom ? line.labelText : defaultLabelText(line);
        octx.lineWidth = 4;
        octx.strokeStyle = 'rgba(0,0,0,0.85)';
        octx.strokeText(text, pos.x, pos.y);
        octx.fillStyle = line.color;
        octx.fillText(text, pos.x, pos.y);
      }
    }
    octx.restore();

    if (logo.complete && logo.naturalWidth) {
      const size = Math.max(48, Math.round(Math.min(outW, outH) * 0.12));
      octx.drawImage(logo, outW - size - 16, outH - size - 16, size, size);
    }
    return out;
  }

  function exportImage() {
    if (!state.photo || !photoImage) {
      toast('Load a photo first');
      return;
    }
    const out = renderExportCanvas();
    out.toBlob((blob) => {
      if (!blob) {
        toast('Could not export image');
        return;
      }
      downloadBlob(blob, stampName('photo-fan', 'png'));
      toast('Image exported');
    }, 'image/png');
  }

  function addDroppedLine(pt, heading) {
    const len = 0.16 * Math.min(state.photo.w, state.photo.h);
    const line = {
      id: `L${Date.now()}${Math.floor(Math.random() * 1000)}`,
      x: pt.x,
      y: pt.y,
      heading: wrap360(heading),
      lenA: len,
      lenB: len,
      color: LINE_COLORS[state.lines.length % LINE_COLORS.length],
      width: state.lastLineWidth || 2,
      hidden: false,
      locked: false,
      labelX: pt.x + 56,
      labelY: pt.y - 56,
      labelText: '',
      labelCustom: false,
    };
    state.lines.push(line);
    selectedId = line.id;
    canvas.style.cursor = 'grab';
    closePanel();
    syncUi();
    draw();
    toast('Pinch to set length. Drag anywhere to move. Lock when done.');
  }

  function dropLineAtViewCenter(heading) {
    if (!state.photo) return;
    pushHistory();
    addDroppedLine(viewCenterPhoto(), heading);
  }

  function compassRingRadius() {
    if (!state.photo) return state.fan.radius;
    return 0.42 * Math.min(state.photo.w, state.photo.h);
  }

  function rayLengthLimits() {
    if (!state.photo) return { min: 20, max: 400 };
    const minDim = Math.min(state.photo.w, state.photo.h);
    const diag = Math.hypot(state.photo.w, state.photo.h);
    return { min: Math.max(16, minDim * 0.08), max: diag * 1.6 };
  }

  function clampRayLength(value) {
    const { min, max } = rayLengthLimits();
    return Math.max(min, Math.min(max, value));
  }

  function fullRayLength() {
    if (!state.photo) return state.fan.radius;
    const corners = [
      [0, 0],
      [state.photo.w, 0],
      [0, state.photo.h],
      [state.photo.w, state.photo.h],
    ];
    let farthest = 0;
    for (const [x, y] of corners) {
      farthest = Math.max(farthest, Math.hypot(x - state.fan.x, y - state.fan.y));
    }
    return clampRayLength(farthest);
  }

  function setRayLength(value, record) {
    if (!state.photo) return;
    if (record) pushHistory();
    state.fan.radius = clampRayLength(value);
    syncRayControls();
    draw();
  }

  function syncRayControls() {
    const slider = document.getElementById('ray-length');
    if (!slider || !state.photo) return;
    const { min, max } = rayLengthLimits();
    slider.min = String(min);
    slider.max = String(max);
    slider.step = '1';
    slider.value = String(state.fan.radius);
    document.getElementById('ray-length-val').textContent = String(Math.round(state.fan.radius));
  }

  function fanHandlePoints() {
    const center = photoToScreen(state.fan.x, state.fan.y);
    const move = { x: center.x + 70, y: center.y };
    return { center, move };
  }

  function hitFanMoveHandle(sx, sy) {
    const { move } = fanHandlePoints();
    return Math.hypot(sx - move.x, sy - move.y) <= 18;
  }

  function lineMoveHandlePoints(line) {
    const center = photoToScreen(line.x, line.y);
    const dir = headingDir(line.heading, state.fan.rot);
    const screenDir = photoToScreen(line.x + dir.x * 40, line.y + dir.y * 40);
    const dx = screenDir.x - center.x;
    const dy = screenDir.y - center.y;
    const len = Math.hypot(dx, dy) || 1;
    return {
      center,
      move: { x: center.x - (dy / len) * 72, y: center.y + (dx / len) * 72 },
    };
  }

  function hitLineMoveHandle(sx, sy) {
    const line = selectedUnlockedLine();
    if (!line || line.hidden) return false;
    const { move } = lineMoveHandlePoints(line);
    return Math.hypot(sx - move.x, sy - move.y) <= 18;
  }

  function drawLineMoveHandle() {
    const line = selectedUnlockedLine();
    if (!line || line.hidden) return;
    const { center, move } = lineMoveHandlePoints(line);
    ctx.save();
    ctx.strokeStyle = '#ffe14a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(center.x, center.y);
    ctx.lineTo(move.x, move.y);
    ctx.stroke();
    ctx.fillStyle = '#ffe14a';
    ctx.beginPath();
    ctx.arc(move.x, move.y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111';
    ctx.stroke();
    ctx.restore();
  }

  function nudgeSelectedLine(dx, dy) {
    const line = selectedUnlockedLine();
    if (!line) return;
    pushHistory();
    const origin = photoToScreen(line.x, line.y);
    const next = screenToPhoto(origin.x + dx, origin.y + dy);
    const label = photoToScreen(line.labelX, line.labelY);
    const nextLabel = screenToPhoto(label.x + dx, label.y + dy);
    line.x = next.x;
    line.y = next.y;
    line.labelX = nextLabel.x;
    line.labelY = nextLabel.y;
    draw();
  }

  function beginRelativeLineMove(line, p) {
    pushHistory();
    gesture = {
      type: 'move-line',
      id: line.id,
      start: p,
      origX: line.x,
      origY: line.y,
      origLabelX: line.labelX,
      origLabelY: line.labelY,
      moved: false,
      closeOnTap: true,
    };
  }

  function nudgeFan(dx, dy) {
    if (!state.photo) return;
    pushHistory();
    const origin = photoToScreen(state.fan.x, state.fan.y);
    const next = screenToPhoto(origin.x + dx, origin.y + dy);
    state.fan.x = next.x;
    state.fan.y = next.y;
    draw();
  }

  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function onPointerDown(event) {
    if (!state.photo) return;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      /* Some synthetic or already-released pointers cannot be captured. */
    }
    pointers.set(event.pointerId, canvasPoint(event));
    if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const unlocked = selectedUnlockedLine();
      if (unlocked) {
        gesture = {
          type: 'line-pinch',
          id: unlocked.id,
          startDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
          startLenA: unlocked.lenA,
          startLenB: unlocked.lenB,
        };
      } else {
        gesture = {
          type: 'pinch',
          startDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
          startZoom: view.zoom,
          startPanX: view.panX,
          startPanY: view.panY,
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
        };
      }
      pushHistory();
      return;
    }
    const p = canvasPoint(event);
    if (scaleMode) {
      const pt = screenToPhoto(p.x, p.y);
      scaleDraft = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
      gesture = { type: 'scale' };
      return;
    }
    const endHit = hitLineEnd(p.x, p.y);
    if (endHit && !endHit.line.locked) {
      pushHistory();
      selectedId = endHit.line.id;
      gesture = { type: 'length', id: endHit.line.id, side: endHit.side };
      syncUi();
      draw();
      return;
    }
    const unlocked = selectedUnlockedLine();
    if (unlocked && hitLineMoveHandle(p.x, p.y)) {
      beginRelativeLineMove(unlocked, p);
      gesture.closeOnTap = false;
      return;
    }
    const lineHit = hitLine(p.x, p.y);
    if (lineHit && (!unlocked || lineHit.id !== unlocked.id)) {
      selectedId = lineHit.id;
      if (!lineHit.locked) beginRelativeLineMove(lineHit, p);
      else gesture = { type: 'select' };
      if (gesture) gesture.closeOnTap = false;
      syncUi();
      draw();
      return;
    }
    if (unlocked) {
      beginRelativeLineMove(unlocked, p);
      return;
    }
    if (hitFanMoveHandle(p.x, p.y) || hitFanCenter(p.x, p.y)) {
      pushHistory();
      gesture = { type: 'fan', startPhoto: screenToPhoto(p.x, p.y), origX: state.fan.x, origY: state.fan.y };
      return;
    }
    const labelHit = hitLabel(p.x, p.y);
    if (labelHit) {
      pushHistory();
      gesture = { type: 'label', hit: labelHit, start: p, moved: false };
      return;
    }
    if (moveFanMode) {
      pushHistory();
      gesture = { type: 'fan', startPhoto: screenToPhoto(p.x, p.y), origX: state.fan.x, origY: state.fan.y, start: p };
      return;
    }
    pushHistory();
    gesture = { type: 'pan', start: p, panX: view.panX, panY: view.panY, moved: false };
    canvas.classList.add('panning');
  }

  function onPointerMove(event) {
    if (!pointers.has(event.pointerId) && event.pointerType !== 'mouse') return;
    if (pointers.has(event.pointerId)) pointers.set(event.pointerId, canvasPoint(event));
    if (!gesture) return;
    const p = canvasPoint(event);
    if (gesture.type === 'line-pinch' && pointers.size >= 2) {
      const pts = [...pointers.values()];
      const distNow = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const line = state.lines.find((item) => item.id === gesture.id);
      if (line && !line.locked) {
        const factor = distNow / (gesture.startDist || 1);
        line.lenA = Math.max(4, gesture.startLenA * factor);
        line.lenB = Math.max(4, gesture.startLenB * factor);
        updateLineEditor();
        draw();
      }
      return;
    }
    if (gesture.type === 'pinch' && pointers.size >= 2) {
      const pts = [...pointers.values()];
      const distNow = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      view.zoom = clampZoom(gesture.startZoom * (distNow / (gesture.startDist || 1)));
      view.panX = gesture.startPanX + (midX - gesture.midX);
      view.panY = gesture.startPanY + (midY - gesture.midY);
      draw();
      return;
    }
    if (gesture.type === 'pan') {
      gesture.moved = gesture.moved || Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) > 4;
      view.panX = gesture.panX + (p.x - gesture.start.x);
      view.panY = gesture.panY + (p.y - gesture.start.y);
      draw();
      return;
    }
    if (gesture.type === 'fan') {
      const now = screenToPhoto(p.x, p.y);
      state.fan.x = gesture.origX + (now.x - gesture.startPhoto.x);
      state.fan.y = gesture.origY + (now.y - gesture.startPhoto.y);
      draw();
      return;
    }
    if (gesture.type === 'move-line') {
      const line = state.lines.find((item) => item.id === gesture.id);
      if (!line || line.locked) return;
      gesture.moved = gesture.moved || Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) > 4;
      const origin = photoToScreen(gesture.origX, gesture.origY);
      const next = screenToPhoto(origin.x + (p.x - gesture.start.x), origin.y + (p.y - gesture.start.y));
      const labelOrigin = photoToScreen(gesture.origLabelX, gesture.origLabelY);
      const nextLabel = screenToPhoto(labelOrigin.x + (p.x - gesture.start.x), labelOrigin.y + (p.y - gesture.start.y));
      line.x = next.x;
      line.y = next.y;
      line.labelX = nextLabel.x;
      line.labelY = nextLabel.y;
      draw();
      return;
    }
    if (gesture.type === 'length') {
      const line = state.lines.find((item) => item.id === gesture.id);
      if (!line || line.locked) return;
      const pt = screenToPhoto(p.x, p.y);
      const dir = headingDir(line.heading, state.fan.rot);
      const proj = (pt.x - line.x) * dir.x + (pt.y - line.y) * dir.y;
      if (gesture.side === 'A') line.lenA = Math.max(4, proj);
      else line.lenB = Math.max(4, -proj);
      updateLineEditor();
      draw();
      return;
    }
    if (gesture.type === 'label') {
      gesture.moved = gesture.moved || Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) > 4;
      const pt = screenToPhoto(p.x, p.y);
      if (gesture.hit.kind === 'fan') {
        const meta = ensureFanLabel(gesture.hit.label);
        meta.dragged = true;
        meta.ox = pt.x - state.fan.x;
        meta.oy = pt.y - state.fan.y;
      } else {
        const line = state.lines.find((item) => item.id === gesture.hit.id);
        if (line) {
          line.labelX = pt.x;
          line.labelY = pt.y;
        }
      }
      draw();
      return;
    }
    if (gesture.type === 'scale' && scaleDraft) {
      const pt = screenToPhoto(p.x, p.y);
      scaleDraft.x2 = pt.x;
      scaleDraft.y2 = pt.y;
      draw();
    }
  }

  function onPointerUp(event) {
    pointers.delete(event.pointerId);
    canvas.classList.remove('panning');
    if (gesture && gesture.type === 'label' && !gesture.moved) {
      history.pop();
      syncUndo();
      openLabelEditor(gesture.hit);
    }
    if (gesture && gesture.type === 'scale' && scaleDraft) {
      const len = Math.hypot(scaleDraft.x2 - scaleDraft.x1, scaleDraft.y2 - scaleDraft.y1);
      if (len < 4) {
        scaleDraft = null;
        toast('Drag a longer scale line');
      } else {
        toast('Now type the real length and apply scale');
        openPanel('scale');
      }
      scaleMode = false;
    }
    if (gesture && gesture.type === 'move-line' && !gesture.moved && gesture.closeOnTap && pointers.size === 0) {
      history.pop();
      syncUndo();
      closePanel();
    }
    if (gesture && gesture.type === 'pan' && !gesture.moved && pointers.size === 0) {
      history.pop();
      syncUndo();
      closePanel();
    }
    if (pointers.size < 2 && gesture && (gesture.type === 'pinch' || gesture.type === 'line-pinch')) gesture = null;
    if (pointers.size === 0) gesture = null;
    draw();
  }

  function openLabelEditor(hit) {
    editingLabel = hit;
    const box = document.getElementById('label-edit');
    const input = document.getElementById('label-edit-input');
    if (hit.kind === 'fan') {
      const meta = ensureFanLabel(hit.label);
      input.value = meta.custom ? meta.text : fanLabelText(hit.label);
    } else {
      const line = state.lines.find((item) => item.id === hit.id);
      input.value = line ? (line.labelCustom ? line.labelText : defaultLabelText(line)) : '';
    }
    box.hidden = false;
    input.focus();
  }

  function zoomAt(factor, sx, sy) {
    if (!state.photo) return;
    const before = screenToPhoto(sx, sy);
    view.zoom = clampZoom(view.zoom * factor);
    const after = photoToScreen(before.x, before.y);
    view.panX += sx - after.x;
    view.panY += sy - after.y;
    draw();
  }

  function buildHeadingGrid() {
    els.headingGrid.innerHTML = '';
    for (let h = 0; h < 360; h += 10) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn${isOddTen(h) ? ' odd' : ''}`;
      btn.textContent = `${h}°`;
      btn.addEventListener('click', () => {
        dropLineAtViewCenter(h);
      });
      els.headingGrid.appendChild(btn);
    }
  }

  function bind() {
    window.addEventListener('resize', resize);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', (event) => {
      if (!state.photo) return;
      event.preventDefault();
      const unlocked = selectedUnlockedLine();
      if (unlocked) {
        if (!wheelHistoryArmed) {
          pushHistory();
          wheelHistoryArmed = true;
        }
        clearTimeout(wheelHistoryTimer);
        wheelHistoryTimer = setTimeout(() => {
          wheelHistoryArmed = false;
        }, 400);
        scaleLineLengths(unlocked, event.deltaY < 0 ? 1.06 : 1 / 1.06);
        updateLineEditor();
        draw();
        return;
      }
      const p = canvasPoint(event);
      zoomAt(event.deltaY < 0 ? 1.12 : 1 / 1.12, p.x, p.y);
    }, { passive: false });

    document.getElementById('btn-panel-close').addEventListener('click', closePanel);
    document.getElementById('btn-line-x').addEventListener('click', () => {
      selectedId = null;
      syncUi();
      draw();
    });
    document.getElementById('btn-move-fan').addEventListener('click', () => {
      moveFanMode = !moveFanMode;
      syncUi();
      toast(moveFanMode ? 'Drag anywhere to move the fan' : 'Move fan off');
    });
    for (const btn of document.querySelectorAll('[data-nudge]')) {
      btn.addEventListener('click', () => {
        const [dx, dy] = btn.dataset.nudge.split(',').map(Number);
        nudgeFan(dx, dy);
      });
    }
    for (const btn of document.querySelectorAll('[data-line-nudge]')) {
      btn.addEventListener('click', () => {
        const [dx, dy] = btn.dataset.lineNudge.split(',').map(Number);
        nudgeSelectedLine(dx, dy);
      });
    }
    document.getElementById('btn-photo').addEventListener('click', () => els.photoFile.click());
    document.getElementById('btn-photo-hint').addEventListener('click', () => els.photoFile.click());
    els.photoFile.addEventListener('change', () => loadPhotoFile(els.photoFile.files && els.photoFile.files[0]));
    document.getElementById('btn-save').addEventListener('click', saveSetup);
    document.getElementById('btn-load').addEventListener('click', () => els.loadFile.click());
    els.loadFile.addEventListener('change', () => loadSetupFile(els.loadFile.files && els.loadFile.files[0]));
    document.getElementById('btn-export').addEventListener('click', exportImage);
    document.getElementById('btn-undo').addEventListener('click', undo);
    document.getElementById('btn-redo').addEventListener('click', redo);
    document.getElementById('btn-zoom-in').addEventListener('click', () => {
      pushHistory();
      zoomAt(1.2, view.cssW / 2, view.cssH / 2);
    });
    document.getElementById('btn-zoom-out').addEventListener('click', () => {
      pushHistory();
      zoomAt(1 / 1.2, view.cssW / 2, view.cssH / 2);
    });

    els.fanMode.addEventListener('click', () => {
      if (!state.photo) return;
      pushHistory();
      const index = FAN_MODES.indexOf(state.fan.mode);
      state.fan.mode = FAN_MODES[(index + 1) % FAN_MODES.length];
      state.lastFanMode = state.fan.mode;
      state.overlay = 'fan';
      syncUi();
      draw();
    });
    document.getElementById('btn-compass').addEventListener('click', () => {
      if (!state.photo) return;
      pushHistory();
      if (state.overlay === 'compass') {
        state.overlay = 'fan';
        state.fan.mode = state.lastFanMode;
      } else {
        state.lastFanMode = state.fan.mode;
        state.overlay = 'compass';
      }
      syncUi();
      draw();
    });
    document.getElementById('btn-rotate-fan').addEventListener('click', () => openPanel('rotate-fan'));
    document.getElementById('btn-rotate-photo').addEventListener('click', () => openPanel('rotate-photo'));
    document.getElementById('btn-drop').addEventListener('click', () => openPanel('drop'));
    document.getElementById('btn-scale').addEventListener('click', () => openPanel('scale'));
    document.getElementById('btn-grid').addEventListener('click', () => openPanel('grid'));
    document.getElementById('btn-labels').addEventListener('click', () => openPanel('labels'));
    document.getElementById('btn-opacity').addEventListener('click', () => openPanel('opacity'));
    document.getElementById('btn-rays').addEventListener('click', () => {
      syncRayControls();
      openPanel('rays');
    });
    document.getElementById('ray-length').addEventListener('pointerdown', () => pushHistory());
    document.getElementById('ray-length').addEventListener('input', () => {
      setRayLength(Number(document.getElementById('ray-length').value), false);
    });
    for (const btn of document.querySelectorAll('[data-ray]')) {
      btn.addEventListener('click', () => setRayLength(state.fan.radius + Number(btn.dataset.ray), true));
    }
    document.getElementById('btn-ray-full').addEventListener('click', () => setRayLength(fullRayLength(), true));
    els.lock.addEventListener('click', () => {
      if (!state.photo) return;
      pushHistory();
      state.lock = !state.lock;
      syncUi();
      toast(state.lock ? 'Photo and fan rotate together' : 'Photo and fan rotate separately');
    });

    for (const btn of document.querySelectorAll('[data-rot]')) {
      btn.addEventListener('click', () => applyRotation(btn.dataset.rot, Number(btn.dataset.delta), true));
    }
    document.getElementById('fan-rot-input').addEventListener('change', (event) => {
      setRotation('fan', Number(event.target.value));
    });
    document.getElementById('photo-rot-input').addEventListener('change', (event) => {
      setRotation('photo', Number(event.target.value));
    });
    document.getElementById('btn-fan-reset').addEventListener('click', () => {
      if (!state.photo) return;
      pushHistory();
      if (state.lock) rotateAroundFan(-state.photoRot);
      state.fan.rot = 0;
      if (state.lock) state.photoRot = 0;
      syncUi();
      draw();
    });
    document.getElementById('btn-photo-reset').addEventListener('click', () => {
      if (!state.photo) return;
      pushHistory();
      if (state.lock) {
        rotateAroundFan(-state.photoRot);
        state.fan.rot = 0;
      }
      state.photoRot = 0;
      syncUi();
      draw();
    });

    document.getElementById('btn-custom-heading').addEventListener('click', () => {
      const value = Number(document.getElementById('custom-heading').value);
      if (!Number.isFinite(value)) {
        toast('Type a heading such as 47.5');
        return;
      }
      dropLineAtViewCenter(wrap360(value));
    });

    document.getElementById('btn-draw-scale').addEventListener('click', () => {
      if (!state.photo) return;
      scaleMode = true;
      openPanel(null);
      toast('Drag across a known length on the photo');
    });
    document.getElementById('btn-apply-scale').addEventListener('click', () => {
      const real = Number(document.getElementById('scale-length').value);
      const unit = document.getElementById('scale-unit').value;
      if (!scaleDraft && !state.scale) {
        toast('Draw a scale line first');
        return;
      }
      if (!(real > 0)) {
        toast('Type the real length');
        return;
      }
      pushHistory();
      const src = scaleDraft || state.scale;
      state.scale = { x1: src.x1, y1: src.y1, x2: src.x2, y2: src.y2, real, unit };
      scaleDraft = null;
      if (!state.grid.spacing || els.gridUnit.textContent === 'px') state.grid.spacing = real / 4 || 1;
      syncUi();
      draw();
      toast('Scale set');
    });
    document.getElementById('btn-clear-scale').addEventListener('click', () => {
      pushHistory();
      state.scale = null;
      scaleDraft = null;
      syncUi();
      draw();
    });

    els.gridOn.addEventListener('change', () => {
      pushHistory();
      state.grid.on = els.gridOn.checked;
      draw();
    });
    els.gridFollow.addEventListener('change', () => {
      pushHistory();
      state.grid.followFan = els.gridFollow.checked;
      draw();
    });
    els.gridSpacing.addEventListener('change', () => {
      const value = Number(els.gridSpacing.value);
      if (!(value > 0)) return;
      pushHistory();
      state.grid.spacing = value;
      draw();
    });
    els.labelsOn.addEventListener('change', () => {
      pushHistory();
      state.labelsOn = els.labelsOn.checked;
      draw();
    });
    els.opacity.addEventListener('pointerdown', () => pushHistory());
    els.opacity.addEventListener('input', () => {
      state.fan.opacity = Number(els.opacity.value) / 100;
      document.getElementById('opacity-val').textContent = els.opacity.value;
      draw();
    });
    els.lineWidth.addEventListener('pointerdown', () => pushHistory());
    els.lineWidth.addEventListener('input', () => {
      state.fan.lineWidth = Number(els.lineWidth.value);
      document.getElementById('width-val').textContent = state.fan.lineWidth.toFixed(1);
      draw();
    });

    const applyLineField = (record) => {
      const line = selectedLine();
      if (!line) return;
      if (record) pushHistory();
      const heading = Number(document.getElementById('line-heading').value);
      if (Number.isFinite(heading)) line.heading = wrap360(heading);
      line.color = document.getElementById('line-color').value;
      line.hidden = document.getElementById('line-hidden').checked;
      const text = document.getElementById('line-label').value.trim();
      if (text && text !== defaultLabelText(line)) {
        line.labelCustom = true;
        line.labelText = text;
      }
      syncUi();
      draw();
    };
    for (const id of ['line-heading', 'line-color', 'line-hidden', 'line-label']) {
      document.getElementById(id).addEventListener('change', () => applyLineField(true));
    }
    document.getElementById('line-thickness').addEventListener('pointerdown', () => pushHistory());
    document.getElementById('line-thickness').addEventListener('input', () => {
      setSelectedLineWidth(Number(document.getElementById('line-thickness').value), false);
    });
    for (const btn of document.querySelectorAll('[data-thick]')) {
      btn.addEventListener('click', () => {
        const line = selectedLine();
        if (!line) return;
        setSelectedLineWidth(lineWidthOf(line) + Number(btn.dataset.thick), true);
      });
    }
    document.getElementById('btn-line-lock').addEventListener('click', () => {
      const line = selectedLine();
      if (!line) return;
      pushHistory();
      line.locked = !line.locked;
      syncUi();
      draw();
      toast(line.locked ? 'Line locked' : 'Line unlocked');
    });
    document.getElementById('btn-line-delete').addEventListener('click', () => {
      if (!selectedId) return;
      pushHistory();
      state.lines = state.lines.filter((line) => line.id !== selectedId);
      selectedId = null;
      syncUi();
      draw();
    });
    document.getElementById('btn-line-close').addEventListener('click', () => {
      selectedId = null;
      syncUi();
      draw();
    });

    document.getElementById('btn-label-save').addEventListener('click', () => {
      if (!editingLabel) return;
      pushHistory();
      const text = document.getElementById('label-edit-input').value.trim();
      if (editingLabel.kind === 'fan') {
        const meta = ensureFanLabel(editingLabel.label);
        meta.text = text || fanLabelText(editingLabel.label);
        meta.custom = Boolean(text) && text !== fanLabelText(editingLabel.label);
      } else {
        const line = state.lines.find((item) => item.id === editingLabel.id);
        if (line) {
          line.labelText = text;
          line.labelCustom = Boolean(text) && text !== defaultLabelText(line);
        }
      }
      document.getElementById('label-edit').hidden = true;
      editingLabel = null;
      draw();
    });
    document.getElementById('btn-label-cancel').addEventListener('click', () => {
      document.getElementById('label-edit').hidden = true;
      editingLabel = null;
    });

    window.addEventListener('keydown', (event) => {
      if (event.key === ' ' ) spacePan = true;
      const meta = event.ctrlKey || event.metaKey;
      if (meta && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
      if (meta && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
      }
      if (event.key === '+' || event.key === '=') {
        pushHistory();
        zoomAt(1.2, view.cssW / 2, view.cssH / 2);
      }
      if (event.key === '-' || event.key === '_') {
        pushHistory();
        zoomAt(1 / 1.2, view.cssW / 2, view.cssH / 2);
      }
    });
    window.addEventListener('keyup', (event) => {
      if (event.key === ' ') spacePan = false;
    });

    window.addEventListener('paste', (event) => {
      const items = event.clipboardData && event.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) loadPhotoFile(file);
          break;
        }
      }
    });

    window.addEventListener('dragover', (event) => {
      event.preventDefault();
      document.body.classList.add('drop-target');
    });
    window.addEventListener('dragleave', () => document.body.classList.remove('drop-target'));
    window.addEventListener('drop', (event) => {
      event.preventDefault();
      document.body.classList.remove('drop-target');
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) loadPhotoFile(file);
    });
  }

  window.__photoFan = {
    getState() {
      return {
        photo: state.photo ? { w: state.photo.w, h: state.photo.h, name: state.photo.name } : null,
        photoRot: state.photoRot,
        fan: clone(state.fan),
        view: { zoom: view.zoom, panX: view.panX, panY: view.panY, fitZoom: view.fitZoom },
        lines: clone(state.lines),
        fanLabels: clone(state.fanLabels),
        labelsOn: state.labelsOn,
        grid: clone(state.grid),
        scale: clone(state.scale),
      lock: state.lock,
      lastLineWidth: state.lastLineWidth,
      overlay: state.overlay,
        lastFanMode: state.lastFanMode,
        history: history.length,
        moveFanMode,
      };
    },
    photoToScreen,
    screenToPhoto,
    renderExportCanvas,
    loadPhotoFile,
  };

  buildHeadingGrid();
  bind();
  resize();
  syncUi();
})();
