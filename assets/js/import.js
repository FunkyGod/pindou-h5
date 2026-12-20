/* Local image-to-bead preview. The full view and detail share one target matrix. */
(function () {
  'use strict';

  const sizes = {
    small: [32, 48], standard: [48, 72], complex: [64, 96],
    detailed: [80, 120], large: [128, 192]
  };
  const byId = (id) => document.getElementById(id);
  const dialog = byId('importDialog');
  const fileInput = byId('importFile');
  const sizeInput = byId('importSize');
  const zoomInput = byId('importZoom');
  const status = byId('importStatus');
  const preview = byId('importPreview');
  const map = byId('importMap');
  const detail = byId('importDetail');
  const showCodes = byId('importShowCodes');
  const colorList = byId('importColors');
  const sourceGrid = document.createElement('canvas');
  const sourceContext = sourceGrid.getContext('2d', { willReadFrequently: true });
  const beadArt = document.createElement('canvas');
  const beadSize = 10;
  const numberFormat = new Intl.NumberFormat('zh-CN');

  // Keep the original import palette stable: only the three classic levels plus neutral tones.
  // IP50 levels each carry their own source-art palette, and merging all 50 into this picker
  // would overflow the 62 color keys and shift nearest-color matches for imported images.
  const colors = new Map();
  const baseLevels = PLData.LEVELS.filter((level) => level.sourceId == null && !/^ip50-/.test(level.id));
  for (const level of (baseLevels.length ? baseLevels : PLData.LEVELS.slice(0, 3))) {
    for (const color of Object.values(level.palette)) colors.set(color.hex, color);
  }
  for (const [hex, name] of [
    ['#16141D', '墨黑'], ['#54505B', '深灰'], ['#929099', '中灰'],
    ['#C7C4CC', '浅灰'], ['#FFFFFF', '纯白']
  ]) {
    colors.set(hex, { hex, name });
  }
  const colorKeys = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const candidates = Array.from(colors.values()).slice(0, colorKeys.length).map((color, index) => ({
    ...color,
    code: String(index + 1).padStart(2, '0'),
    key: colorKeys[index],
    rgb: color.hex.slice(1).match(/../g).map((channel) => parseInt(channel, 16))
  }));
  const palette = Object.fromEntries(candidates.map((color) => [color.key, color]));

  let image = null;
  let board = null;
  let request = 0;
  let center = { x: 0, y: 0 };
  let mapBounds;
  let detailBounds;
  let inspectedCell = null;
  let highlightedColor = null;

  function nearestColor(r, g, b) {
    let best = candidates[0];
    let min = Infinity;
    for (const color of candidates) {
      const [cr, cg, cb] = color.rgb;
      const redWeight = (r + cr) / 512;
      const distance = (2 + redWeight) * (r - cr) ** 2 + 4 * (g - cg) ** 2 +
        (3 - redWeight) * (b - cb) ** 2;
      if (distance < min) {
        best = color;
        min = distance;
      }
    }
    return best.key;
  }

  function convert() {
    const [maxCols, maxRows] = sizes[sizeInput.value];
    const scale = Math.min(maxCols / image.naturalWidth, maxRows / image.naturalHeight);
    const cols = Math.max(1, Math.round(image.naturalWidth * scale));
    const rows = Math.max(1, Math.round(image.naturalHeight * scale));
    sourceGrid.width = cols;
    sourceGrid.height = rows;
    sourceContext.imageSmoothingEnabled = scale < 1;
    sourceContext.imageSmoothingQuality = 'high';
    sourceContext.drawImage(image, 0, 0, cols, rows);
    const pixels = sourceContext.getImageData(0, 0, cols, rows).data;
    const pattern = [];
    const counts = new Map();
    let count = 0;
    for (let y = 0; y < rows; y++) {
      let row = '';
      for (let x = 0; x < cols; x++) {
        const i = 4 * (y * cols + x);
        if (pixels[i + 3] < 128) {
          row += '.';
        } else {
          const key = nearestColor(pixels[i], pixels[i + 1], pixels[i + 2]);
          row += key;
          counts.set(key, (counts.get(key) || 0) + 1);
          count++;
        }
      }
      pattern.push(row);
    }
    board = { cols, rows, pattern, palette, pixels };
    center = { x: cols / 2, y: rows / 2 };
    inspectedCell = null;
    highlightedColor = null;
    byId('importDimensions').textContent = `${cols} 列 × ${rows} 行`;
    byId('importCount').textContent = `实际 ${numberFormat.format(count)} 颗豆`;
    status.textContent = count ? '' : '这个尺寸下没有可转换的有效像素。';
    PLRender.drawFullPattern(beadArt, beadSize, board);
    renderColorList(counts);
    renderInspection();
    preview.hidden = false;
    renderViews();
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(value, max));
  }

  function renderColorList(counts) {
    const entries = [...counts.entries()].sort(([keyA, countA], [keyB, countB]) =>
      countB - countA || palette[keyA].code.localeCompare(palette[keyB].code));
    byId('importColorTotal').textContent = `· ${entries.length} 色`;
    colorList.innerHTML = entries.map(([key, count]) => {
      const { hex, code, name } = palette[key];
      return `<li><button type="button" data-key="${key}" aria-pressed="false">
        <i style="--sample:${hex}" aria-hidden="true"></i><code>${code}</code>
        <span>${name}<small>${hex}</small></span><strong>${numberFormat.format(count)} 颗</strong>
      </button></li>`;
    }).join('');
  }

  function renderInspection() {
    const label = byId('importCell');
    const samples = byId('importSamples');
    samples.hidden = true;
    if (!inspectedCell) {
      label.textContent = '点一颗豆，查看原图取样色与转换结果。';
      return;
    }
    const { col, row } = inspectedCell;
    const position = `第 ${row + 1} 行 · 第 ${col + 1} 列`;
    const color = palette[board.pattern[row][col]];
    if (!color) {
      label.textContent = `${position} · 透明空格`;
      return;
    }
    const offset = (row * board.cols + col) * 4;
    const sample = '#' + [...board.pixels.subarray(offset, offset + 3)]
      .map((value) => value.toString(16).padStart(2, '0')).join('').toUpperCase();
    label.textContent = `${position} · 色号 ${color.code} ${color.name}`;
    byId('importSourceSwatch').style.setProperty('--sample', sample);
    byId('importBeadSwatch').style.setProperty('--sample', color.hex);
    byId('importSourceHex').textContent = sample;
    byId('importBeadHex').textContent = color.hex;
    samples.hidden = false;
  }

  function drawCellAnnotations(view) {
    const { x, y, width, height, left, top, scale } = detailBounds;
    const cssCellSize = scale * detail.getBoundingClientRect().width / detail.width;
    const labelsFit = cssCellSize >= 12;
    const drawCodes = showCodes.checked && labelsFit;
    byId('importCodeHelp').textContent = showCodes.checked && !labelsFit
      ? '放大局部即可显示色号。也可直接点豆查看。'
      : '色号为本游戏色板编号。点色样标出同色豆。';
    if (!drawCodes && !highlightedColor && !inspectedCell) return;

    view.save();
    view.beginPath();
    view.rect(left, top, width * scale, height * scale);
    view.clip();
    view.textAlign = 'center';
    view.textBaseline = 'middle';
    view.font = `bold ${Math.max(8, scale * 0.55)}px system-ui`;
    for (let row = Math.floor(y); row < Math.min(board.rows, Math.ceil(y + height)); row++) {
      for (let col = Math.floor(x); col < Math.min(board.cols, Math.ceil(x + width)); col++) {
        const key = board.pattern[row][col];
        const selected = inspectedCell && inspectedCell.row === row && inspectedCell.col === col;
        const px = left + (col - x) * scale;
        const py = top + (row - y) * scale;
        if (selected || key === highlightedColor) {
          view.strokeStyle = selected ? '#64388F' : '#69389D';
          view.lineWidth = selected ? 3 : Math.min(2, scale / 4);
          view.strokeRect(px + 1, py + 1, Math.max(0, scale - 2), Math.max(0, scale - 2));
        }
        if (drawCodes && key !== '.') {
          const cx = px + scale / 2;
          const cy = py + scale / 2;
          view.strokeStyle = '#FFF9F1';
          view.lineWidth = 3;
          view.lineJoin = 'round';
          view.strokeText(palette[key].code, cx, cy);
          view.fillStyle = '#442952';
          view.fillText(palette[key].code, cx, cy);
        }
      }
    }
    view.restore();
  }

  function renderViews() {
    if (!board) return;
    const { cols, rows } = board;
    const zoom = Number(zoomInput.value);
    const extent = Math.max(cols, rows) / zoom;
    const width = Math.min(cols, extent);
    const height = Math.min(rows, extent);
    const x = clamp(center.x - width / 2, 0, cols - width);
    const y = clamp(center.y - height / 2, 0, rows - height);
    const detailScale = detail.width / extent;
    const detailWidth = width * detailScale;
    const detailHeight = height * detailScale;
    const detailLeft = (detail.width - detailWidth) / 2;
    const detailTop = (detail.height - detailHeight) / 2;
    detailBounds = { x, y, width, height, left: detailLeft, top: detailTop, scale: detailScale };
    const view = detail.getContext('2d');
    view.clearRect(0, 0, detail.width, detail.height);
    view.drawImage(beadArt, x * beadSize, y * beadSize, width * beadSize, height * beadSize,
      detailLeft, detailTop, detailWidth, detailHeight);
    drawCellAnnotations(view);

    const mini = map.getContext('2d');
    const miniScale = (map.width - 10) / Math.max(cols, rows);
    const left = (map.width - cols * miniScale) / 2;
    const top = (map.height - rows * miniScale) / 2;
    mapBounds = { left, top, scale: miniScale };
    mini.clearRect(0, 0, map.width, map.height);
    mini.drawImage(beadArt, left, top, cols * miniScale, rows * miniScale);
    mini.strokeStyle = '#FFF6EA';
    mini.lineWidth = 6;
    mini.strokeRect(left + x * miniScale, top + y * miniScale, width * miniScale, height * miniScale);
    mini.strokeStyle = '#64388F';
    mini.lineWidth = 3;
    mini.strokeRect(left + x * miniScale, top + y * miniScale, width * miniScale, height * miniScale);
    byId('importScale').textContent = `${zoom}×`;
  }

  function moveToPointer(event) {
    if (!board) return;
    const rect = map.getBoundingClientRect();
    const x = (event.clientX - rect.left) * map.width / rect.width;
    const y = (event.clientY - rect.top) * map.height / rect.height;
    center.x = clamp((x - mapBounds.left) / mapBounds.scale, 0, board.cols);
    center.y = clamp((y - mapBounds.top) / mapBounds.scale, 0, board.rows);
    renderViews();
  }

  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  map.addEventListener('keydown', (event) => {
    const offset = directions[event.key];
    if (!board || !offset) return;
    event.preventDefault();
    const step = Math.max(1, Math.max(board.cols, board.rows) / Number(zoomInput.value) / 5);
    center.x = clamp(center.x + offset[0] * step, 0, board.cols);
    center.y = clamp(center.y + offset[1] * step, 0, board.rows);
    renderViews();
  });
  map.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    map.setPointerCapture(event.pointerId);
    moveToPointer(event);
  });
  map.addEventListener('pointermove', (event) => {
    if (map.hasPointerCapture(event.pointerId)) moveToPointer(event);
  });
  zoomInput.addEventListener('input', renderViews);
  showCodes.addEventListener('change', renderViews);
  colorList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-key]');
    if (!button) return;
    highlightedColor = highlightedColor === button.dataset.key ? null : button.dataset.key;
    for (const item of colorList.querySelectorAll('button')) {
      item.setAttribute('aria-pressed', String(item.dataset.key === highlightedColor));
    }
    renderViews();
  });
  detail.addEventListener('click', (event) => {
    if (!board) return;
    const rect = detail.getBoundingClientRect();
    const { x, y, width, height, left, top, scale } = detailBounds;
    const localX = (event.clientX - rect.left) * detail.width / rect.width;
    const localY = (event.clientY - rect.top) * detail.height / rect.height;
    const dx = (localX - left) / scale;
    const dy = (localY - top) / scale;
    if (dx < 0 || dy < 0 || dx >= width || dy >= height) return;
    inspectedCell = {
      col: Math.min(board.cols - 1, Math.floor(x + dx)),
      row: Math.min(board.rows - 1, Math.floor(y + dy))
    };
    renderInspection();
    renderViews();
  });
  sizeInput.addEventListener('change', () => { if (image) convert(); });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    const current = ++request;
    image = board = null;
    preview.hidden = true;
    status.textContent = '正在读取图片…';
    const url = URL.createObjectURL(file);
    try {
      if (file.type && !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        throw new Error('Unsupported image type');
      }
      const next = new Image();
      next.src = url;
      await next.decode();
      if (current !== request) return;
      image = next;
      convert();
    } catch {
      if (current === request) {
        image = board = null;
        preview.hidden = true;
        status.textContent = '无法读取这张图片，请重新选择 PNG、JPEG 或 WebP。';
        fileInput.value = '';
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  });

  byId('btnOpenImport').addEventListener('click', () => {
    byId('settingsModal').hidden = true;
    dialog.showModal();
  });
  dialog.addEventListener('close', () => byId('btnSettings').focus());
})();
