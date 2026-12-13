// Pure-JS camera hand-shape recognizer (no MediaPipe, no model download).
export function createHandVision({ width = 160, height = 120 } = {}) {
  const N = width * height;
  const mask = new Uint8Array(N);
  const labels = new Int32Array(N);
  const component = new Uint8Array(N);
  const queue = new Int32Array(N);
  const boundaryX = [];
  const boundaryY = [];
  let canvas = null;
  let ctx = null;
  let lastAngle = null;
  let lastTime = 0;
  let spin = 0;
  let areaAvg = 0;
  let peacePrev = false;

  function isSkin(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    const ycbcr = y > 45 && cb >= 68 && cb <= 147 && cr >= 126 && cr <= 192;
    const rgb = r > 48 && g > 22 && b > 12 && r > g * 1.04 && r > b * 1.08
      && max - min > 10 && r - g > 4;
    return ycbcr && rgb;
  }

  function findLargestComponent() {
    labels.fill(0);
    let bestId = 0, bestScore = 0;
    let id = 0;
    for (let i = 0; i < N; i++) {
      if (!mask[i] || labels[i]) continue;
      id++;
      let head = 0, tail = 0;
      queue[tail++] = i; labels[i] = id;
      let area = 0, sx = 0, sy = 0, minX = width, maxX = -1, minY = height, maxY = -1;
      while (head < tail) {
        const p = queue[head++];
        const x = p % width, y = (p / width) | 0;
        area++; sx += x; sy += y;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x > 0) { const q = p - 1; if (mask[q] && !labels[q]) { labels[q] = id; queue[tail++] = q; } }
        if (x + 1 < width) { const q = p + 1; if (mask[q] && !labels[q]) { labels[q] = id; queue[tail++] = q; } }
        if (y > 0) { const q = p - width; if (mask[q] && !labels[q]) { labels[q] = id; queue[tail++] = q; } }
        if (y + 1 < height) { const q = p + width; if (mask[q] && !labels[q]) { labels[q] = id; queue[tail++] = q; } }
      }
      const areaNorm = area / N;
      if (areaNorm < 0.004 || areaNorm > 0.68) continue;
      const cx = sx / area / width, cy = sy / area / height;
      const centered = 1 - Math.min(1, Math.hypot(cx - 0.5, cy - 0.5) * 1.4);
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      const aspectPenalty = bw / bh > 4 || bh / bw > 4 ? 0.55 : 1;
      const fillRatio = area / Math.max(1, bw * bh);
      if (fillRatio > 0.93 && areaNorm > 0.30) continue;
      const score = areaNorm * (0.65 + centered * 0.35) * aspectPenalty * (areaNorm > 0.48 ? 0.3 : 1);
      if (score > bestScore) { bestScore = score; bestId = id; }
    }
    if (!bestId) return null;
    component.fill(0);
    let area = 0, sx = 0, sy = 0, sumXX = 0, sumYY = 0, sumXY = 0;
    let minX = width, maxX = -1, minY = height, maxY = -1;
    for (let p = 0; p < N; p++) {
      if (labels[p] !== bestId) continue;
      component[p] = 1;
      const x = p % width, y = (p / width) | 0;
      area++; sx += x; sy += y;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const cx = sx / area, cy = sy / area;
    for (let p = 0; p < N; p++) {
      if (labels[p] !== bestId) continue;
      const x = p % width - cx, y = (p / width | 0) - cy;
      sumXX += x * x; sumYY += y * y; sumXY += x * y;
    }
    return { id: bestId, area, cx, cy, minX, maxX, minY, maxY, sumXX, sumYY, sumXY };
  }

  function buildRadialProfile(c) {
    boundaryX.length = 0; boundaryY.length = 0;
    for (let p = 0; p < N; p++) {
      if (!component[p]) continue;
      const x = p % width, y = (p / width) | 0;
      if (x === 0 || y === 0 || x + 1 === width || y + 1 === height ||
          !component[p - 1] || !component[p + 1] || !component[p - width] || !component[p + width]) {
        boundaryX.push(x); boundaryY.push(y);
      }
    }
    const bins = 72;
    const profile = new Float32Array(bins);
    for (let i = 0; i < boundaryX.length; i++) {
      const dx = boundaryX[i] - c.cx, dy = boundaryY[i] - c.cy;
      const a = Math.atan2(dy, dx) + Math.PI;
      const b = Math.floor((a / (Math.PI * 2)) * bins) % bins;
      const r = Math.hypot(dx, dy);
      if (r > profile[b]) profile[b] = r;
    }
    for (let i = 0; i < bins; i++) {
      if (profile[i] > 0) continue;
      let l = 1, rr = 1;
      while (l < bins && profile[(i - l + bins) % bins] <= 0) l++;
      while (rr < bins && profile[(i + rr) % bins] <= 0) rr++;
      const p1 = profile[(i - l + bins) % bins] || 0;
      const p2 = profile[(i + rr) % bins] || 0;
      profile[i] = l / (l + rr) * p2 + rr / (l + rr) * p1;
    }
    const smooth = new Float32Array(bins);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < bins; i++) {
        smooth[i] = (profile[(i - 2 + bins) % bins] + 2 * profile[(i - 1 + bins) % bins]
          + 3 * profile[i] + 2 * profile[(i + 1) % bins] + profile[(i + 2) % bins]) / 9;
      }
      profile.set(smooth);
    }
    let minR = Infinity, maxR = 0;
    for (const r of profile) { if (r < minR) minR = r; if (r > maxR) maxR = r; }
    const range = Math.max(maxR - minR, 1e-6);
    const peaks = [];
    for (let i = 0; i < bins; i++) {
      const r = profile[i];
      if (r < minR + range * 0.28) continue;
      if (r < profile[(i - 1 + bins) % bins] || r < profile[(i + 1) % bins]) continue;
      let base = r;
      for (let k = 2; k <= 7; k++) {
        base = Math.min(base, profile[(i - k + bins) % bins], profile[(i + k) % bins]);
      }
      if (r - base < range * 0.16) continue;
      peaks.push({ i, r, prominence: (r - base) / Math.max(maxR, 1) });
    }
    peaks.sort((a, b) => a.i - b.i);
    const merged = [];
    for (const peak of peaks) {
      const prev = merged[merged.length - 1];
      if (prev && Math.min(Math.abs(peak.i - prev.i), bins - Math.abs(peak.i - prev.i)) <= 3) {
        if (peak.r > prev.r) merged[merged.length - 1] = peak;
      } else merged.push(peak);
    }
    return { peaks: merged, minR, maxR, range };
  }

  function analyzePixels(data, t = performance.now()) {
    // Estimate background from the top/side border, then keep skin-colored pixels
    // that differ from that background. This separates a hand from beige walls.
    let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
    for (let y = 0; y < Math.max(4, (height * 0.12) | 0); y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        bgR += data[i]; bgG += data[i + 1]; bgB += data[i + 2]; bgN++;
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < Math.max(3, (width * 0.04) | 0); x++) {
        for (const xx of [x, width - 1 - x]) {
          const i = (y * width + xx) * 4;
          bgR += data[i]; bgG += data[i + 1]; bgB += data[i + 2]; bgN++;
        }
      }
    }
    bgR /= bgN || 1; bgG /= bgN || 1; bgB /= bgN || 1;
    for (let p = 0, i = 0; p < N; p++, i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
      mask[p] = isSkin(r, g, b) && dist > 36 ? 1 : 0;
    }
    const c = findLargestComponent();
    if (!c) {
      lastAngle = null; spin *= 0.8; peacePrev = false;
      return { present: false, mode: 'idle', openness: 0, spin: 0, spinActive: false, peace: false, confidence: 0, peakCount: 0 };
    }
    const radial = buildRadialProfile(c);
    const bw = c.maxX - c.minX + 1, bh = c.maxY - c.minY + 1;
    const fill = c.area / Math.max(1, bw * bh);
    const tall = bh > bw * 1.25;
    const areaNorm = c.area / N;
    const prominence = radial.range / Math.max(radial.maxR, 1);
    const peakCount = radial.peaks.length;
    const strongPeaks = radial.peaks.filter(p => p.prominence > 0.36);
    let peacePair = false;
    if (strongPeaks.length === 2) {
      const [a, b] = strongPeaks;
      const sep = Math.min(Math.abs(a.i - b.i), 72 - Math.abs(a.i - b.i));
      peacePair = sep <= 13 && Math.abs(a.r - b.r) < radial.maxR * 0.32;
    }
    const orientation = 0.5 * Math.atan2(2 * c.sumXY, c.sumXX - c.sumYY);
    if (lastAngle !== null && t > lastTime && t - lastTime < 700) {
      let d = orientation - lastAngle;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const dt = Math.max((t - lastTime) / 1000, 0.03);
      const raw = Math.abs(d) > 0.008 ? -d / dt : 0;
      spin += (raw - spin) * 0.45;
    } else spin *= 0.8;
    lastAngle = orientation; lastTime = t;
    areaAvg += (areaNorm - areaAvg) * (areaAvg ? 0.06 : 1);

    let mode = 'idle';
    let confidence = 0;
    if (peacePair && tall && prominence > 0.28 && fill < 0.88) {
      mode = 'peace'; confidence = Math.min(1, 0.6 + prominence * 0.3);
    } else if (fill > 0.52 && !tall && peakCount <= 3) {
      mode = 'fist'; confidence = Math.min(1, 0.5 + fill * 0.4);
    } else if (peakCount >= 3 && prominence > 0.2 && fill < 0.58) {
      mode = 'open'; confidence = Math.min(1, 0.5 + peakCount * 0.08);
    } else if (peakCount <= 1 && fill > 0.52 && areaNorm < Math.max(0.16, areaAvg * 1.05)) {
      mode = 'fist'; confidence = Math.min(1, 0.5 + fill * 0.4);
    } else if (areaAvg > 0) {
      if (areaNorm < areaAvg * 0.72) { mode = 'fist'; confidence = 0.45; }
      else if (areaNorm > areaAvg * 1.12 && prominence > 0.14) { mode = 'open'; confidence = 0.45; }
    }
    if (Math.abs(spin) > 0.15 && mode !== 'peace' && mode !== 'fist') mode = 'spin';
    else if (mode !== 'spin') spin *= 0.72;
    const peace = mode === 'peace';
    const peacePulse = peace && !peacePrev;
    peacePrev = peace;
    const contour = [];
    const step = Math.max(1, Math.floor(boundaryX.length / 48));
    for (let i = 0; i < boundaryX.length; i += step) contour.push({ x: boundaryX[i] / width, y: boundaryY[i] / height });
    return {
      present: true, mode, peace, peacePulse,
      openness: mode === 'fist' ? 0.05 : mode === 'open' ? 1 : mode === 'peace' ? 0.55 : Math.min(1, prominence * 1.5 + peakCount * 0.05),
      spin: mode === 'spin' ? Math.max(-3.2, Math.min(3.2, spin)) : 0,
      spinActive: mode === 'spin', confidence,
      palmX: c.cx / width, palmY: c.cy / height,
      angle: orientation, area: areaNorm, fill, peakCount, prominence,
      maxR: radial.maxR, minR: radial.minR, tall, peaks: radial.peaks, contour,
      bbox: { x: c.minX / width, y: c.minY / height, w: bw / width, h: bh / height }
    };
  }

  function analyzeVideo(video, t = performance.now()) {
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!video || video.readyState < 2) return { present: false, mode: 'idle', openness: 0, spin: 0, spinActive: false, peace: false, confidence: 0, peakCount: 0 };
    ctx.drawImage(video, 0, 0, width, height);
    return analyzePixels(ctx.getImageData(0, 0, width, height).data, t);
  }

  return { analyzeVideo, analyzePixels, width, height };
}




