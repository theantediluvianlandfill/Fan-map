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
    readout: document.getElementById('readout'),
    measureList: document.getElementById('measure-list'),
    scaleStatus: document.getElementById('scale-status'),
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
  let pendingHeading = null;
  let scaleMode = false;
  let scaleDraft = null;
  let selectedId = null;
  let editingLabel = null;
  let toastTimer = 0;
  let spacePan = false;

  function emptyState() {
    return {
      photo: null,
      fan: { x: 0, y: 0, rot: 0, mode: 'up', opacity: 0.8, lineWidth: 2, radius: 200 },
      photoRot: 0,
      view: { zoom: 1, panX: 0, panY: 0 },
      lines: [],
      fanLabels: {},
      labelsOn: true,
      grid: { on: false, spacing: 50, followFan: false },
      scale: null,
      lock: false,
    };
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function snapshot() {
    return clone({
      photoRot: state.photoRot,
      fan: state.fan,
      view: { zoom: view.zoom, panX: view.panX, panY: view.panY },
      lines: state.lines,
      fanLabels: state.fanLabels,
      labelsOn: state.labelsOn,
      grid: state.grid,
      scale: state.scale,
      lock: state.lock,
    });
  }

  function restoreSnap(snap) {
    state.photoRot = snap.photoRot;
    state.fan = clone(snap.fan);
    view.zoom = snap.view.zoom;
    view.panX = snap.view.panX;
    view.panY = snap.view.panY;
    state.lines = clone(snap.lines);
    state.fanLabels = clone(snap.fanLabels);
    state.labelsOn = snap.labelsOn;
    state.grid = clone(snap.grid);
    state.scale = clone(snap.scale);
    state.lock = snap.lock;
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

  function rayLabels(mode) {
    const labels = [];
    if (mode === '360') {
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

  function resize() {
    view.dpr = Math.max(1, window.devicePixelRatio || 1);
    view.cssW = window.innerWidth;
    view.cssH = window.innerHeight;
    canvas.width = Math.round(view.cssW * view.dpr);
    canvas.height = Math.round(view.cssH * view.dpr);
    canvas.style.width = `${view.cssW}px`;
    canvas.style.height = `${view.cssH}px`;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    draw();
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
    const labels = rayLabels(state.fan.mode);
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
      target.lineWidth = (line.id === selectedId ? state.fan.lineWidth + 1.5 : state.fan.lineWidth) / view.zoom;
      target.lineCap = 'round';
      target.beginPath();
      target.moveTo(ends.a.x, ends.a.y);
      target.lineTo(ends.b.x, ends.b.y);
      target.stroke();
      target.fillStyle = line.color;
      for (const pt of [ends.a, ends.b, { x: line.x, y: line.y }]) {
        target.beginPath();
        target.arc(pt.x, pt.y, 5 / view.zoom, 0, Math.PI * 2);
        target.fill();
      }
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
    const labels = rayLabels(state.fan.mode);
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
    drawLines(ctx);
    ctx.restore();
    drawLeadersAndLabels();
  }

  function hitLabel(sx, sy) {
    if (!state.photo) return null;
    const labels = rayLabels(state.fan.mode);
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
    els.lock.setAttribute('aria-pressed', state.lock ? 'true' : 'false');
    els.lock.classList.toggle('on', state.lock);
    els.lock.textContent = state.lock ? 'Locked' : 'Lock';
    document.getElementById('fan-rot-val').textContent = state.fan.rot.toFixed(2);
    document.getElementById('photo-rot-val').textContent = state.photoRot.toFixed(2);
    document.getElementById('fan-rot-input').value = state.fan.rot.toFixed(2);
    document.getElementById('photo-rot-input').value = state.photoRot.toFixed(2);
    els.opacity.value = String(Math.round(state.fan.opacity * 100));
    document.getElementById('opacity-val').textContent = String(Math.round(state.fan.opacity * 100));
    els.lineWidth.value = String(state.fan.lineWidth);
    document.getElementById('width-val').textContent = state.fan.lineWidth.toFixed(1);
    els.labelsOn.checked = state.labelsOn;
    els.gridOn.checked = state.grid.on;
    els.gridFollow.checked = state.grid.followFan;
    els.gridSpacing.value = String(state.grid.spacing);
    els.gridUnit.textContent = state.scale ? UNIT_LABEL[state.scale.unit] : 'px';
    els.readout.hidden = !state.photo;
    if (window.innerWidth <= 720 && !els.readout.dataset.opened) els.readout.classList.add('collapsed');
    updateReadout();
    updateLineEditor();
    syncUndo();
  }

  function updateReadout() {
    if (!state.photo) return;
    if (state.scale) {
      els.scaleStatus.textContent = `Scale: ${state.scale.real} ${UNIT_LABEL[state.scale.unit]} reference`;
    } else {
      els.scaleStatus.textContent = 'Scale not set';
    }
    els.measureList.innerHTML = '';
    for (const line of state.lines) {
      const item = document.createElement('li');
      item.textContent = `${defaultLabelText(line)}${line.hidden ? ' (hidden)' : ''}`;
      els.measureList.appendChild(item);
    }
  }

  function updateLineEditor() {
    const line = selectedLine();
    els.lineEditor.hidden = !line;
    if (!line) return;
    document.getElementById('line-heading').value = String(line.heading);
    const ppu = pixelsPerUnit();
    document.getElementById('line-len-a').value = ppu ? (line.lenA / ppu).toFixed(2) : line.lenA.toFixed(1);
    document.getElementById('line-len-b').value = ppu ? (line.lenB / ppu).toFixed(2) : line.lenB.toFixed(1);
    document.getElementById('line-color').value = line.color;
    document.getElementById('line-hidden').checked = line.hidden;
    document.getElementById('line-label').value = line.labelCustom ? line.labelText : defaultLabelText(line);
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
    };
    const currently = els.panel.dataset.open;
    const next = currently === name ? null : name;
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
    };
    if (next && btnMap[next]) document.getElementById(btnMap[next]).setAttribute('aria-expanded', 'true');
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
    state.fanLabels = {};
    selectedId = null;
    pendingHeading = null;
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
      view: { zoom: view.zoom, panX: view.panX, panY: view.panY, fitZoom: view.fitZoom },
      lines: state.lines,
      fanLabels: state.fanLabels,
      labelsOn: state.labelsOn,
      grid: state.grid,
      scale: state.scale,
      lock: state.lock,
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
      state.lines = Array.isArray(data.lines) ? data.lines : [];
      state.fanLabels = data.fanLabels || {};
      state.labelsOn = data.labelsOn !== false;
      state.grid = { ...state.grid, ...(data.grid || {}) };
      state.scale = data.scale || null;
      state.lock = Boolean(data.lock);
      if (data.view) {
        view.zoom = data.view.zoom || 1;
        view.panX = data.view.panX || 0;
        view.panY = data.view.panY || 0;
        view.fitZoom = data.view.fitZoom || view.fitZoom;
      } else {
        fitPhoto();
      }
      selectedId = null;
      pendingHeading = null;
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
    for (const label of rayLabels(state.fan.mode)) {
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
      hidden: false,
      labelX: pt.x + 36,
      labelY: pt.y - 36,
      labelText: '',
      labelCustom: false,
    };
    state.lines.push(line);
    selectedId = line.id;
    pendingHeading = null;
    canvas.style.cursor = 'grab';
    syncUi();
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
      gesture = {
        type: 'pinch',
        startDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        startZoom: view.zoom,
        startPanX: view.panX,
        startPanY: view.panY,
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      pushHistory();
      return;
    }
    const p = canvasPoint(event);
    if (pendingHeading != null) {
      pushHistory();
      addDroppedLine(screenToPhoto(p.x, p.y), pendingHeading);
      gesture = { type: 'none' };
      return;
    }
    if (scaleMode) {
      const pt = screenToPhoto(p.x, p.y);
      scaleDraft = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
      gesture = { type: 'scale' };
      return;
    }
    const labelHit = hitLabel(p.x, p.y);
    if (labelHit) {
      pushHistory();
      gesture = { type: 'label', hit: labelHit, start: p, moved: false };
      return;
    }
    const endHit = hitLineEnd(p.x, p.y);
    if (endHit) {
      pushHistory();
      selectedId = endHit.line.id;
      gesture = { type: 'length', id: endHit.line.id, side: endHit.side };
      syncUi();
      draw();
      return;
    }
    const lineHit = hitLine(p.x, p.y);
    if (lineHit) {
      selectedId = lineHit.id;
      gesture = { type: 'select' };
      syncUi();
      draw();
      return;
    }
    if (hitFanCenter(p.x, p.y)) {
      pushHistory();
      gesture = { type: 'fan', startPhoto: screenToPhoto(p.x, p.y), origX: state.fan.x, origY: state.fan.y };
      return;
    }
    pushHistory();
    gesture = { type: 'pan', start: p, panX: view.panX, panY: view.panY };
    canvas.classList.add('panning');
  }

  function onPointerMove(event) {
    if (!pointers.has(event.pointerId) && event.pointerType !== 'mouse') return;
    if (pointers.has(event.pointerId)) pointers.set(event.pointerId, canvasPoint(event));
    if (!gesture) return;
    const p = canvasPoint(event);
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
    if (gesture.type === 'length') {
      const line = state.lines.find((item) => item.id === gesture.id);
      if (!line) return;
      const pt = screenToPhoto(p.x, p.y);
      const dir = headingDir(line.heading, state.fan.rot);
      const proj = (pt.x - line.x) * dir.x + (pt.y - line.y) * dir.y;
      if (gesture.side === 'A') line.lenA = Math.max(4, proj);
      else line.lenB = Math.max(4, -proj);
      updateLineEditor();
      updateReadout();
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
    if (pointers.size < 2 && gesture && gesture.type === 'pinch') gesture = null;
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
        pendingHeading = h;
        canvas.style.cursor = 'crosshair';
        openPanel(null);
        toast(`Tap the photo to drop a ${h}° line`);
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
      const p = canvasPoint(event);
      zoomAt(event.deltaY < 0 ? 1.12 : 1 / 1.12, p.x, p.y);
    }, { passive: false });

    document.getElementById('btn-readout-toggle').addEventListener('click', () => {
      els.readout.classList.toggle('collapsed');
      els.readout.dataset.opened = els.readout.classList.contains('collapsed') ? '' : '1';
    });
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
      pendingHeading = wrap360(value);
      canvas.style.cursor = 'crosshair';
      openPanel(null);
      toast(`Tap the photo to drop a ${pendingHeading}° line`);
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
      const lenA = Number(document.getElementById('line-len-a').value);
      const lenB = Number(document.getElementById('line-len-b').value);
      const ppu = pixelsPerUnit();
      if (Number.isFinite(heading)) line.heading = wrap360(heading);
      if (lenA > 0) line.lenA = ppu ? lenA * ppu : lenA;
      if (lenB > 0) line.lenB = ppu ? lenB * ppu : lenB;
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
    for (const id of ['line-heading', 'line-len-a', 'line-len-b', 'line-color', 'line-hidden', 'line-label']) {
      document.getElementById(id).addEventListener('change', () => applyLineField(true));
    }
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
        history: history.length,
        pendingHeading,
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
