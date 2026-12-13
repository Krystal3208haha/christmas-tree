// ============================================================
// app.js — 纯视觉手势识别 + 全部 UI 交互
// ============================================================
import { bootScene, addPhoto, removePhoto, getScreenPhotos, highlightPhoto, pulsePhoto } from "./main.js?v=20261213f";
import { createHandVision } from "./gesture-vision.js?v=20261213f";
import { gesture, photos, bus } from "./store.js?v=20261213f";

console.log("✅ app.js loaded");
const gestureDebugEnabled = new URLSearchParams(location.search).has("debugGesture");
if (gestureDebugEnabled) window.__xmasGestureDebug = gesture;

/* --------------------- DOM --------------------- */
const $ = (id) => document.getElementById(id);
const root = $("experience");
const els = {
  intro: $("intro"),
  startCamera: $("start-camera"),
  startLabel: $("start-camera-label"),
  startDemo: $("start-demo"),
  loadStatus: $("load-status"),
  loadStatusText: $("load-status-text"),
  cameraPanel: $("camera-panel"),
  cameraClose: $("camera-close"),
  cameraToggle: $("camera-toggle"),
  webcam: $("webcam"),
  overlay: $("hand-overlay"),
  handCount: $("hand-count"),
  tracking: $("camera-tracking"),
  videoPlaceholder: $("video-placeholder"),
  gesturePill: $("gesture-pill"),
  gestureTitle: $("gesture-title"),
  gestureSub: $("gesture-sub"),
  gestureMeter: $("gesture-meter"),
  gestureDock: $("gesture-dock"),
  trail: $("trail-canvas"),
  fullscreen: $("fullscreen-btn"),
  memoryBtn: $("memory-btn"),
  memoryPanel: $("memory-panel"),
  memoryScrim: $("panel-scrim"),
  memoryClose: $("memory-close"),
  memoryList: $("memory-list"),
  memoryCount: $("memory-count"),
  dropzone: $("dropzone"),
  fileInput: $("memory-file"),
  textInput: $("memory-text"),
  textAdd: $("memory-add-text"),
  viewer: $("photo-viewer"),
  viewerCard: $("viewer-card"),
  viewerImage: $("focus-image"),
  viewerTitle: $("viewer-title"),
  viewerDesc: $("viewer-desc"),
  viewerClose: $("viewer-close"),
  toast: $("toast"),
  toastText: $("toast-text"),
  toastStar: $("toast-star"),
  dedicationName: $("dedication-name"),
  dedicationFoot: $("dedication-foot"),
  dedicationEdit: $("dedication-edit"),
  dedicationEditor: $("dedication-editor"),
  dedicationEditorScrim: $("dedication-editor-scrim"),
  dedicationEditorClose: $("dedication-editor-close"),
  dedicationEditorSave: $("dedication-editor-save"),
  dedicationInput: $("dedication-input"),
  dedicationCount: $("dedication-count"),
  dedicationPreviewName: $("dedication-preview-name"),
  wishQuote: $("wish-quote"),
  wishQuoteText: $("wish-quote-text"),
  wishQuoteEn: $("wish-quote-en"),
  cinemaBtn: $("cinema-btn"),
  cinemaExit: $("cinema-exit"),
  welcomeCard: $("welcome-card"),
  welcomeClose: $("welcome-close"),
};

/* --------------------- 状态 --------------------- */
const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const learnConfig = { previewMode: false, takeover: false };
function resetRecognition() {}
function syncCinemaButton() {
  const label = els.cinemaBtn?.querySelector("span");
  if (label) label.textContent = learnConfig.previewMode ? "退出观赏" : "净屏观赏";
  els.cinemaBtn?.classList.toggle("is-on", !!learnConfig.previewMode);
  els.cinemaBtn?.setAttribute("aria-pressed", String(!!learnConfig.previewMode));
}
function setPreviewMode(on) {
  learnConfig.previewMode = !!on;
  root.classList.toggle("is-cinema", learnConfig.previewMode);
  syncCinemaButton();
  return learnConfig.previewMode;
}
function togglePreviewMode() { return setPreviewMode(!learnConfig.previewMode); }
const handVision = createHandVision({ width: 160, height: 120 });
let visionCandidateMode = "idle";
let visionCandidateSince = 0;
let visionCandidateFrames = 0;
let visionStableMode = "idle";
let visionLastPresentAt = 0;
let visionSpinValue = 0;

let stream = null;
let loopRunning = false;
let lastVideoTime = -1;
let lastDetectAt = -1;
let detectErrorAt = 0;
const DETECT_INTERVAL_MS = isMobileDevice ? 50 : 0;
let overlayCtx = els.overlay.getContext("2d");
let trailCtx = els.trail.getContext("2d");
const pinchStates = [false, false];
const pointStates = [false, false];   // 指向迟滞状态，防止边界抖动
const peaceStates = [false, false];   // ✌ 迟滞状态
// 迟滞「宽松保持」的最长时长：超过就强制过期清零。
// 根因：宽松保持条件让旧手势赖着不走，以前只有「手移出画面」的无手分支才清零，
// 所以切换手势必须把手移出去。现在超时自动过期，切换无需再移手。
const HYST_HOLD_MS = 140;
const pinchSince = [0, 0];
const pointSince = [0, 0];
const peaceSince = [0, 0];
let viewerState = { open: false, id: null, anim: null, capAnim: null, closeAnim: null };
let viewerAutoCloseTimer = null;

// ✌ 文案展示状态
let wishAnimating = false;
let lastWishIndex = -1;

// 手势平滑 / 手掌旋转追踪
let smoothOpenness = 0;
let smoothScale = 1;
let lastPalmAngle = null;
let lastPalmAngleTime = 0;
let lastHandSeenAt = 0;
let smoothSpin = 0;
let peacePrev = false;       // 上一帧 ✌ 状态，用于边沿触发
let peaceCooldownUntil = 0;  // ✌ 触发冷却
let currentLandmarks = [];  // 当前帧手部关键点，供全屏追踪可视化使用
let leadHandIdx = 0;        // 主导手索引（做「9」手势检测用）
let trackingVisible = true; // 全屏追踪可视化开关（V 键切换）

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const now = () => performance.now();

/**
 * 一键重置所有手势识别状态。
 * 快速切换手势时，迟滞状态 / 冷却 / 边沿检测可能卡在旧手势上，
 * 以前只能把手移出摄像头框再放进来触发「无手分支」来清零。
 * 现在按 R 直接瞬时清干净，下一帧立刻按新手势重新判定。
 */
function resetGestureState() {
  pinchStates[0] = pinchStates[1] = false;
  pointStates[0] = pointStates[1] = false;
  peaceStates[0] = peaceStates[1] = false;
  pinchSince[0] = pinchSince[1] = 0;
  pointSince[0] = pointSince[1] = 0;
  peaceSince[0] = peaceSince[1] = 0;
  peacePrev = false;
  peaceCooldownUntil = 0;
  lastPalmAngle = null;
  lastPalmAngleTime = 0;
  lastHandSeenAt = 0;
  smoothSpin = 0;
  smoothOpenness = 0;
  resetRecognition();           // 清 ML 侧预测/保持/边沿
  showToast("识别状态已重置 · 请重新摆手势", 1500);
}

/* --------------------- 手势调试面板（按 D 键显示/隐藏） --------------------- */
let debugOn = false;
let debugPanel = null;
function ensureDebugPanel() {
  if (debugPanel) return debugPanel;
  debugPanel = document.createElement("div");
  Object.assign(debugPanel.style, {
    position: "fixed", right: "14px", bottom: "14px", zIndex: "99999",
    background: "rgba(8,14,26,.9)", color: "#dfe9ff", padding: "11px 13px",
    borderRadius: "12px", font: "11.5px/1.65 ui-monospace, Menlo, Consolas, monospace",
    border: "1px solid rgba(160,200,255,.28)", backdropFilter: "blur(10px)",
    pointerEvents: "none", minWidth: "250px", whiteSpace: "pre-wrap",
    boxShadow: "0 10px 40px rgba(0,0,0,.45)",
  });
  document.body.appendChild(debugPanel);
  return debugPanel;
}
window.addEventListener("keydown", (e) => {
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === "d" || e.key === "D") {
    debugOn = !debugOn;
    const p = ensureDebugPanel();
    p.style.display = debugOn ? "block" : "none";
    if (debugOn) showToast("手势调试面板已开启（再按 D 关闭）", 2200);
  }
  if (e.key === "v" || e.key === "V") {
    trackingVisible = !trackingVisible;
    showToast(trackingVisible ? "手势追踪可视化已开启" : "手势追踪可视化已关闭", 1800);
  }
  if (e.key === "r" || e.key === "R") {
    resetGestureState();
  }
  if (e.key === "p" || e.key === "P") {
    const on = togglePreviewMode();
    showToast(on ? "净屏观赏 · 树仍随手而动（点右上「退出观赏」或按 P 返回）" : "已退出净屏观赏", 2000);
  }
});

// 训练面板的「重置识别」按钮 → 清规则层迟滞状态（ML 侧已由面板清）
bus.on("ui:reset-gesture", () => {
  pinchStates[0] = pinchStates[1] = false;
  pointStates[0] = pointStates[1] = false;
  peaceStates[0] = peaceStates[1] = false;
  pinchSince[0] = pinchSince[1] = 0;
  pointSince[0] = pointSince[1] = 0;
  peaceSince[0] = peaceSince[1] = 0;
  peacePrev = false;
  peaceCooldownUntil = 0;
  lastPalmAngle = null;
  lastPalmAngleTime = 0;
  lastHandSeenAt = 0;
  smoothSpin = 0;
});
function renderDebug(text) {
  if (!debugOn) return;
  ensureDebugPanel().textContent = text;
}

/* ============================================================
   一、Toast
   ============================================================ */
let toastTimer = null;
function showToast(msg, dur = 2600) {
  els.toastText.textContent = msg;
  els.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("is-visible"), dur);
}
bus.on("ui:toast", ({ msg, dur }) => showToast(msg, dur));

/* ============================================================
   一·五、题字（To: xxx）—— 编辑 / 自适应字号 / 本地保存
   ============================================================ */
const DEDICATION_KEY = "xmas-dedication-v1";
let dedicationText = "亲爱的";

// 依据字数与中文占比计算合适的字号，保证长文本不会撑破容器或遮挡圣诞树
function fitName(el, text) {
  const chars = [...(text || "")];
  const n = chars.length;
  // 中文/全角按 1 个宽字符计，英文数字按 0.58 计，得到「视觉宽度」
  const width = chars.reduce((s, c) => s + (/[\u2E80-\u9FFF\uFF00-\uFFEF]/.test(c) ? 1 : 0.58), 0) || 1;
  const isNarrow = window.innerWidth <= 720;
  const maxFont = isNarrow ? 28 : 44;
  const minFont = isNarrow ? 15 : 16;
  // 单行能容纳的视觉字符数（随屏宽变化）；超出后按行数与宽度综合缩小
  const maxLineWidth = isNarrow ? 7 : 9;
  let size = maxFont;
  if (width > maxLineWidth) {
    // 目标：控制在约 3 行内，同时字号不低于 minFont
    size = (maxFont * maxLineWidth * 3) / (width * 2.0);
  }
  size = Math.max(minFont, Math.min(maxFont, Math.round(size)));
  el.style.setProperty("--name-size", size + "px");
  // 长文本改为左对齐更整齐，短文本保持自然
  el.style.letterSpacing = n > 24 ? "0.01em" : "0.03em";
}

function applyDedication(text) {
  dedicationText = (text ?? "").trim();
  els.dedicationName.textContent = dedicationText;
  els.dedicationPreviewName.textContent = dedicationText;
  fitName(els.dedicationName, dedicationText);
  fitName(els.dedicationPreviewName, dedicationText);
}

function saveDedication() {
  const value = els.dedicationInput.value.trim();
  applyDedication(value);
  try { localStorage.setItem(DEDICATION_KEY, dedicationText); } catch (e) { /* 隐私模式下忽略 */ }
  closeDedicationEditor();
  showToast(value ? "这份心意，已刻上这棵树 ✦" : "已清空题字", 2600);
}

function openDedicationEditor() {
  els.dedicationInput.value = dedicationText;
  updateDedicationCount();
  fitName(els.dedicationPreviewName, dedicationText);
  els.dedicationEditor.classList.add("is-open");
  root.classList.add("panel-open");
  setTimeout(() => { els.dedicationInput.focus(); els.dedicationInput.setSelectionRange(999, 999); }, 260);
}
function closeDedicationEditor() {
  els.dedicationEditor.classList.remove("is-open");
  root.classList.remove("panel-open");
}
function updateDedicationCount() {
  const n = els.dedicationInput.value.length;
  els.dedicationCount.textContent = n + " 字";
}

els.dedicationEdit.addEventListener("click", (e) => { e.stopPropagation(); openDedicationEditor(); });
els.dedicationEditorClose.addEventListener("click", closeDedicationEditor);
els.dedicationEditorScrim.addEventListener("click", closeDedicationEditor);
els.dedicationEditorSave.addEventListener("click", saveDedication);
els.dedicationInput.addEventListener("input", () => {
  updateDedicationCount();
  fitName(els.dedicationPreviewName, els.dedicationInput.value);
  els.dedicationPreviewName.textContent = els.dedicationInput.value;
});
els.dedicationInput.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); saveDedication(); }
});
window.addEventListener("resize", () => {
  fitName(els.dedicationName, dedicationText);
  if (els.dedicationEditor.classList.contains("is-open")) fitName(els.dedicationPreviewName, els.dedicationInput.value);
});

// 初始化：读取本地保存的题字
(() => {
  let saved = "亲爱的";
  try { saved = localStorage.getItem(DEDICATION_KEY) ?? "亲爱的"; } catch (e) { /* 忽略 */ }
  applyDedication(saved);
})();

/* ============================================================
   二、纯视觉识别状态
   ============================================================ */
function setStatus(text, kind = "") {
  els.loadStatusText.textContent = text;
  els.loadStatus.classList.toggle("is-ready", kind === "ready");
  els.loadStatus.classList.toggle("is-error", kind === "error");
}

setStatus("纯视觉手势已就绪 · 点击开启摄像头", "ready");

function stabilizeVisionMode(a, t) {
  const raw = a.present ? (a.mode || "idle") : "idle";
  if (a.present) visionLastPresentAt = t;
  if (raw !== visionCandidateMode) {
    visionCandidateMode = raw;
    visionCandidateSince = t;
    visionCandidateFrames = 1;
  } else {
    visionCandidateFrames++;
  }

  const rule = raw === "peace"
    ? { frames: 9, ms: 560 }
    : raw === "spin"
      ? { frames: 5, ms: 320 }
      : raw === "fist" || raw === "open"
        ? { frames: 6, ms: 380 }
        : { frames: a.present ? 8 : 12, ms: a.present ? 420 : 650 };

  if (raw !== visionStableMode
      && visionCandidateFrames >= rule.frames
      && t - visionCandidateSince >= rule.ms) {
    visionStableMode = raw;
  }

  if (!a.present && t - visionLastPresentAt > 650) {
    visionStableMode = "idle";
    visionCandidateMode = "idle";
    visionCandidateFrames = 0;
  }
  return visionStableMode;
}

function updateGestureFromVision(a) {
  const t = now();
  const stableMode = stabilizeVisionMode(a, t);
  const wasPeace = gesture.peace;
  gesture.handPresent = !!a.present;
  gesture.handCount = a.present ? 1 : 0;
  gesture.fist = stableMode === "fist";
  gesture.openPalm = stableMode === "open";
  gesture.peace = stableMode === "peace";
  gesture.ok = gesture.peace;
  gesture.pinch = false;
  gesture.point = false;
  if (a.mode === "spin" && a.spinActive) visionSpinValue = a.spin || 0;
  else visionSpinValue *= 0.82;
  gesture.spinActive = stableMode === "spin";
  gesture.spin = stableMode === "spin" ? visionSpinValue : 0;
  gesture.mode = gesture.peace ? "ok" : stableMode;
  gesture.openness = stableMode === "fist" ? 0.05
    : stableMode === "open" ? 1
    : stableMode === "peace" ? 0.55
    : (a.present ? (a.openness || 0) : 0);
  gesture.scale = 0.82 + 0.36 * gesture.openness;
  currentLandmarks = [];

  if (a.present && Number.isFinite(a.palmX) && Number.isFinite(a.palmY)) {
    gesture.palmX = a.palmX;
    gesture.palmY = a.palmY;
    gesture.palmPath.push({ x: a.palmX, y: a.palmY, t });
    const cutoff = t - 1400;
    while (gesture.palmPath.length && gesture.palmPath[0].t < cutoff) gesture.palmPath.shift();
    while (gesture.palmPath.length > 48) gesture.palmPath.shift();
    gesture.pathActive = gesture.palmPath.length > 3;
  } else {
    gesture.pathActive = false;
  }

  if (gestureDebugEnabled) {
    const d = document.documentElement.dataset;
    d.visionMode = a.mode || 'idle';
    d.visionStableMode = stableMode;
    d.visionCandidate = visionCandidateMode;
    d.visionCandidateFrames = String(visionCandidateFrames);
    d.visionArea = Number(a.area || 0).toFixed(3);
    d.visionFill = Number(a.fill || 0).toFixed(3);
    d.visionPeaks = String(a.peakCount || 0);
    d.visionProminence = Number(a.prominence || 0).toFixed(3);
    d.visionTall = String(!!a.tall);
  }

  if (gesture.peace && !wasPeace && t > peaceCooldownUntil && !wishAnimating) {
    gesture.okPulse++;
    peaceCooldownUntil = t + 2600;
  }
}

function drawVisionOverlay(a) {
  const w = els.overlay.width || 640;
  const h = els.overlay.height || 480;
  overlayCtx.clearRect(0, 0, w, h);
  if (!a.present || !a.bbox) return;
  const colors = {
    fist: "rgba(255,156,122,.95)",
    open: "rgba(139,224,179,.95)",
    spin: "rgba(143,200,255,.95)",
    peace: "rgba(255,217,138,.95)",
    idle: "rgba(255,232,184,.75)",
  };
  const color = colors[a.mode] || colors.idle;
  overlayCtx.strokeStyle = color;
  overlayCtx.fillStyle = color;
  overlayCtx.lineWidth = Math.max(2, w / 260);

  const x = a.bbox.x * w, y = a.bbox.y * h;
  const bw = a.bbox.w * w, bh = a.bbox.h * h;
  const corner = Math.min(bw, bh) * 0.22;
  overlayCtx.beginPath();
  overlayCtx.moveTo(x, y + corner); overlayCtx.lineTo(x, y); overlayCtx.lineTo(x + corner, y);
  overlayCtx.moveTo(x + bw - corner, y); overlayCtx.lineTo(x + bw, y); overlayCtx.lineTo(x + bw, y + corner);
  overlayCtx.moveTo(x + bw, y + bh - corner); overlayCtx.lineTo(x + bw, y + bh); overlayCtx.lineTo(x + bw - corner, y + bh);
  overlayCtx.moveTo(x + corner, y + bh); overlayCtx.lineTo(x, y + bh); overlayCtx.lineTo(x, y + bh - corner);
  overlayCtx.stroke();

  if (Array.isArray(a.contour)) {
    overlayCtx.globalAlpha = 0.55;
    for (const pt of a.contour) {
      overlayCtx.beginPath();
      overlayCtx.arc(pt.x * w, pt.y * h, Math.max(1.2, w / 430), 0, Math.PI * 2);
      overlayCtx.fill();
    }
    overlayCtx.globalAlpha = 1;
  }

  const cx = a.palmX * w, cy = a.palmY * h;
  const len = Math.min(w, h) * 0.12;
  overlayCtx.beginPath();
  overlayCtx.moveTo(cx, cy);
  overlayCtx.lineTo(cx + Math.cos(a.angle || 0) * len, cy + Math.sin(a.angle || 0) * len);
  overlayCtx.stroke();
  overlayCtx.beginPath();
  overlayCtx.arc(cx, cy, Math.max(2.5, w / 170), 0, Math.PI * 2);
  overlayCtx.fill();
}


/* ============================================================
   三、本地轮廓识别规则（不加载模型）
   ============================================================ */
const CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],
  [0,5],[5,6],[6,7],[7,8],
  [5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],
  [13,17],[17,18],[18,19],[19,20],[0,17],
];

function angleAt(a, b, c) {
  const v1x = a.x - b.x, v1y = a.y - b.y;
  const v2x = c.x - b.x, v2y = c.y - b.y;
  const m = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1e-6;
  return Math.acos(clamp((v1x * v2x + v1y * v2y) / m, -1, 1)) * 180 / Math.PI;
}

function classifyHand(lm, handIdx) {
  const wrist = lm[0];
  const scale = Math.max(dist2(wrist, lm[9]), 0.02);
  const fingers = [[5,6,8], [9,10,12], [13,14,16], [17,18,20]];
  let total = 0;
  const exts = [];
  for (const [mcp, pip, tip] of fingers) {
    // ① 角度法：mcp-pip-tip 夹角，越接近 180° 越直
    const deg = angleAt(lm[mcp], lm[pip], lm[tip]);
    const angleExt = clamp((deg - 60) / 82);            // 60°→0, 142°→1
    // ② 距离法：指尖到手腕 / 指根到手腕。伸直时比值明显 >1，弯曲时接近 1
    const mcpD = dist2(lm[mcp], wrist);
    const tipD = dist2(lm[tip], wrist);
    const distExt = clamp((tipD / (mcpD + 1e-6) - 1.08) / 0.55); // 1.08→0, 1.63→1
    // 融合：角度为主、距离为辅，互补两种失效姿态（侧对镜头 / 指向镜头）
    const e = clamp(angleExt * 0.7 + distExt * 0.3);
    exts.push(e);
    total += e;
  }
  const openness = total / 4;

  // 核心动作先用明确姿态判断，避免只靠连续张合度造成“手动了但树不动”。
  const fist = openness < 0.30
    || (exts[0] < 0.36 && exts[1] < 0.36 && exts[2] < 0.42 && exts[3] < 0.46);
  const openPalm = exts[0] > 0.56 && exts[1] > 0.56 && exts[2] > 0.56 && exts[3] > 0.56;

  const idx = exts[0];
  const othersMax = Math.max(exts[1], exts[2], exts[3]);
  const othersAvg = (exts[1] + exts[2] + exts[3]) / 3;

  // 食指在 PIP 关节处的弯曲角：伸直约 165°
  const indexBend = angleAt(lm[5], lm[6], lm[8]);
  // 食指指尖相对其余三指尖的「伸出距离」——比 2D 角度更抗手掌侧转
  const tipD = [8, 12, 16, 20].map((i) => dist2(lm[i], wrist));
  const indexReach = tipD[0] / ((tipD[1] + tipD[2] + tipD[3]) / 3 + 1e-6);

  // —— 拇指状态：拇指尖(4)到小指根(17)的距离相对掌长，判断拇指是否张开 ——
  const thumbSpread = dist2(lm[4], lm[17]) / scale;
  const thumbOpen = thumbSpread > 0.95;

  // 捏合：拇指尖与食指尖贴近，**且其余手指不是全弯**（全弯=握拳，必须排除）
  // 这是修复「握拳被误判为捏合」的关键：握拳时拇指搭在食指上距离也很近，
  // 但握拳的三指 exts 都很低；真正的捏合/OK 其余三指是伸开的。
  const pinchRatio = dist2(lm[4], lm[8]) / scale;
  const fingersCurled = othersAvg < 0.34;   // 其余三指基本都弯着 → 视为握拳倾向
  const tHand = performance.now();
  const wasPinch = pinchStates[handIdx];
  // 严格进入 / 宽松保持；宽松保持超过 HYST_HOLD_MS 未再满足严格条件 → 强制过期
  const pinchStrict = pinchRatio < 0.38;
  let pinch = wasPinch ? pinchRatio < 0.55 : pinchStrict;
  if (pinchStrict) pinchSince[handIdx] = tHand;
  else if (wasPinch && tHand - pinchSince[handIdx] > HYST_HOLD_MS) pinch = false;
  if (fingersCurled) pinch = false;          // 握拳优先，绝不判为捏合
  pinchStates[handIdx] = pinch;

  // ✌ 手势：食指 + 中指伸直，无名指 + 小指收起，两指尖形成明显 V 形。
  //   拇指不要和食指捏合，避免与旧的 OK/捏合动作冲突。
  const peacePose = detectPeacePose(lm, exts, scale, pinchRatio);
  const wasPeace = peaceStates[handIdx];
  let peace = wasPeace ? peacePose.loose : peacePose.strict;
  if (peacePose.strict) peaceSince[handIdx] = tHand;
  else if (wasPeace && tHand - peaceSince[handIdx] > HYST_HOLD_MS) peace = false;

  // 指向（伸食指）：食指指尖明显比其余三指伸得更远，且食指关节够直。
  //   这样即使手掌侧转/其余三指自然半弯，也能稳定识别，不再被误判为「旋掌」。
  //   带迟滞防抖：进入严格、保持宽松。
  const wasPoint = pointStates[handIdx];
  const pointOk = indexBend > 145 && indexReach > 1.22 && idx > othersMax + 0.06;
  const pointKeep = indexBend > 132 && indexReach > 1.14 && idx > othersMax + 0.02;
  let point = wasPoint ? pointKeep : pointOk;
  if (pointOk) pointSince[handIdx] = tHand;
  else if (wasPoint && tHand - pointSince[handIdx] > HYST_HOLD_MS) point = false;
  pointStates[handIdx] = point;

  // 互斥：✌(心愿文案) 优先，抑制指向/捏合，避免一个手势同时触发多种效果。
  if (peace) { point = false; pinch = false; }
  peaceStates[handIdx] = peace;

  const cx = (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5;
  const cy = (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5;

  // 手掌朝向角：融合「掌宽横轴(5→17)」与「掌长主轴(0→9)」，
  // 单用横轴在手腕翻转时角度变化不连续，融合后两个方向都稳定对称。
  const ax = lm[17].x - lm[5].x, ay = lm[17].y - lm[5].y;      // 横轴
  const bx = lm[9].x - lm[0].x, by = lm[9].y - lm[0].y;        // 主轴
  // 主轴绕横轴的关系：取主轴相对横轴旋转 90° 的朝向，取二者均值
  const angleH = Math.atan2(ay, ax);
  const angleL = Math.atan2(by, bx) - Math.PI / 2;
  // 处理角度环绕后求均值
  let diff = angleL - angleH;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const palmAngle = angleH + diff * 0.5;

  return {
    openness, fist, openPalm, pinch, point, peace, ok: peace,
    indexBend, indexReach, palmAngle, exts, thumbOpen, pinchRatio,
    palm: { x: cx, y: cy },
    pinchPoint: { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 },
    index: { x: lm[8].x, y: lm[8].y },
    pip8: lm[6], mcp8: lm[5], dip8: lm[7], thumbTip: lm[4],
  };
}

function updateGesture(results) {
  const list = results.landmarks || [];
  currentLandmarks = list;
  if (list.length) lastHandSeenAt = now();
  gesture.handCount = list.length;
  gesture.handPresent = list.length > 0;

  if (list.length === 0) {
    smoothOpenness += (0 - smoothOpenness) * 0.2;
    smoothScale += (1 - smoothScale) * 0.15;
    smoothSpin += (0 - smoothSpin) * 0.2;
    gesture.openness = smoothOpenness;
    gesture.pinch = false;
    gesture.point = false;
    gesture.scale = smoothScale;
    gesture.spin = smoothSpin;
    gesture.spinActive = false;
    gesture.peace = false;
    gesture.ok = false;
    gesture.fist = false;
    gesture.openPalm = false;
    peacePrev = false;
    if (now() - lastHandSeenAt > 350) {
      lastPalmAngle = null;
      lastPalmAngleTime = 0;
    }
    pointStates[0] = pointStates[1] = false;
    pinchStates[0] = pinchStates[1] = false;
    peaceStates[0] = peaceStates[1] = false;
    pointSince[0] = pointSince[1] = 0;
    pinchSince[0] = pinchSince[1] = 0;
    peaceSince[0] = peaceSince[1] = 0;
    gesture.pathActive = false;
    gesture.mode = "idle";
    renderDebug("未检测到手\n把手伸到摄像头前试试");
    return list;
  }

  const hs = list.map((lm, i) => classifyHand(lm, i));
  for (let i = hs.length; i < 2; i++) { pinchStates[i] = false; pointStates[i] = false; peaceStates[i] = false; }

  // 平滑张合度与缩放，消除识别抖动
  const rawOpenness = hs.reduce((s, h) => s + h.openness, 0) / hs.length;
  smoothOpenness += (rawOpenness - smoothOpenness) * 0.32;
  gesture.openness = smoothOpenness;
  const peaceNow = hs.some(h => h.peace);
  const fistNow = hs.some(h => h.fist);
  const openNow = hs.some(h => h.openPalm);
  gesture.pinch = hs.some(h => h.pinch) && !peaceNow;
  gesture.point = hs.some(h => h.point) && !peaceNow;
  gesture.peace = peaceNow;
  gesture.ok = peaceNow; // 兼容原有心愿/粒子散开链路
  gesture.fist = fistNow;
  gesture.openPalm = openNow;

  // ✌ 手势：从无到有时发一次脉冲（带冷却，避免持续触发）
  // 接管模式下交给 ML 层的边沿触发，这里跳过，避免同一手势触发两次文案
  const tPeace = now();
  const mlDriving = learnConfig.takeover && !learnConfig.previewMode;
  if (peaceNow && !peacePrev && tPeace > peaceCooldownUntil && !mlDriving) {
    gesture.okPulse++;
    peaceCooldownUntil = tPeace + 2600;
  }
  peacePrev = peaceNow;

  // 主导手：优先正在指向的，其次捏合的
  let pointerIdx = hs.findIndex(h => h.point);
  if (pointerIdx < 0) pointerIdx = hs.findIndex(h => h.pinch);
  if (pointerIdx < 0) pointerIdx = 0;
  leadHandIdx = pointerIdx;
  const pointer = hs[pointerIdx] || hs[0];
  const pincer = hs.find(h => h.pinch) || pointer;

  // —— 手掌顺/逆时针旋转 → 角速度 ——
  // 用「手腕(0)→中指根(9)」主轴与「食指根(5)→小指根(17)」横轴的组合角，
  // 比单用横轴更稳定；逐帧差分（处理 ±π 跨界）后做对称增益与快速平滑。
  const tNow = now();
  const pa = pointer.palmAngle;
  let spinActive = false;
  const palmGapMs = tNow - lastPalmAngleTime;
  if (lastPalmAngle !== null && palmGapMs >= 16 && palmGapMs < 500) {
    let d = pa - lastPalmAngle;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    // 角度死区：滤掉手掌静止时的微小抖动（原来 0.005 太小，静止也会让树缓慢自转）
    if (Math.abs(d) > 0.009) {
      const dtSec = Math.max(palmGapMs / 1000, 0.016);
      // 对称增益：两个方向用同样的放大系数，避免左小右大
      const SPIN_GAIN = 2.0;
      let rawSpin = clamp((d / dtSec) * SPIN_GAIN, -3.2, 3.2);
      // 速度级死区：极慢的角度漂移也不算"在转"，进一步稳住静止画面
      if (Math.abs(rawSpin) < 0.18) rawSpin = 0;
      // 镜像：屏幕左右翻转，旋转方向反向符合直觉
      smoothSpin += (-rawSpin - smoothSpin) * 0.5;
      spinActive = Math.abs(rawSpin) > 0;
    } else {
      smoothSpin *= 0.82; // 停转时更快衰减到静止
    }
  }
  // 旋转与「食指主导」手势互斥：
  //   伸食指 / 捏合 / 比耶时，掌心角度的变化不该被当成「旋掌」，
  //   避免「明明是伸食指却被识别成向右旋转」。
  // 比耶和握拳时不做旋掌；普通张开手掌旋转时直接驱动树。
  const indexLeading = gesture.peace || gesture.fist;
  if (indexLeading) { smoothSpin = 0; spinActive = false; }
  if (!spinActive) smoothSpin *= 0.94;
  lastPalmAngle = pa;
  lastPalmAngleTime = tNow;
  gesture.spin = smoothSpin;
  gesture.spinActive = Math.abs(smoothSpin) > 0.06 && !indexLeading;
  if (!gesture.spinActive) gesture.spin = 0;

  // 镜像到用户看到的画面
  const mx = (p) => 1 - p.x;
  gesture.indexX = mx(pointer.index);
  gesture.indexY = pointer.index.y;
  gesture.pointX = mx(pointer.index);
  gesture.pointY = pointer.index.y;
  gesture.pinchX = mx(pincer.pinchPoint);
  gesture.pinchY = pincer.pinchPoint.y;
  gesture.palmX = mx(pointer.palm.x);
  gesture.palmY = pointer.palm.y;

  // 双手：手掌间距 → 整体缩放；单手：张合度 → 轻微缩放（均平滑）
  let rawScale;
  if (hs.length >= 2) {
    const span = dist2(hs[0].palm, hs[1].palm);
    rawScale = lerp(0.72, 1.62, smoothstep(0.12, 0.68, span));
  } else {
    rawScale = 0.82 + 0.36 * gesture.openness;
  }
  smoothScale += (rawScale - smoothScale) * 0.18;
  gesture.scale = smoothScale;

  // 手掌运动路径：只写入有限数值，避免异常帧让 Canvas 渐变抛错并中断心愿触发。
  const pathX = Number.isFinite(gesture.palmX) ? gesture.palmX : 0.5;
  const pathY = Number.isFinite(gesture.palmY) ? gesture.palmY : 0.5;
  gesture.palmPath.push({ x: pathX, y: pathY, t: now() });
  const cutoff = now() - 1400;
  while (gesture.palmPath.length && gesture.palmPath[0].t < cutoff) gesture.palmPath.shift();
  while (gesture.palmPath.length > 48) gesture.palmPath.shift();
  for (let i = gesture.palmPath.length - 1; i >= 0; i--) {
    const pt = gesture.palmPath[i];
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y) || !Number.isFinite(pt.t)) {
      gesture.palmPath.splice(i, 1);
    }
  }
  gesture.pathActive = gesture.palmPath.length > 3;

  // 模式优先级：✌ > 旋掌 > 握拳 > 张开 > 其余细分手势
  gesture.mode = gesture.peace ? "ok"
    : gesture.spinActive ? "spin"
    : gesture.fist ? "fist"
    : gesture.openPalm ? "open"
    : gesture.point ? "point"
    : gesture.pinch ? "pinch"
    : gesture.openness < 0.32 ? "fist"
    : "open";

  if (debugOn) {
    const fmt = (h, i) => `手${i} 指[${h.exts.map(e => e.toFixed(2)).join(" ")}] ` +
      `弯${h.indexBend.toFixed(0)}° 伸距${(h.indexReach || 0).toFixed(2)} ` +
      `圈${h.pinchRatio.toFixed(2)} ` +
      `${h.point ? "●指" : "○"}${h.pinch ? "捏" : ""}${h.peace ? "✌" : ""} 张${h.openness.toFixed(2)}`;
    const lines = hs.map(fmt);
    lines.push(`→ 模式 ${gesture.mode}  拳${gesture.fist ? "✓" : "✗"} 张${gesture.openPalm ? "✓" : "✗"} ✌${gesture.peace ? "✓" : "✗"} 旋${gesture.spin.toFixed(2)}`);
    lines.push(`✌: 食中指伸出 + 无名小指收起`);
    lines.push(`指: 弯>145° 伸距>1.22`);
    renderDebug(lines.join("\n"));
  }

  return list;
}

/* ============================================================
   四、2D 绘制：手部骨架 + 手掌轨迹
   ============================================================ */
function drawOverlay(landmarksList) {
  const w = els.overlay.width, h = els.overlay.height;
  overlayCtx.clearRect(0, 0, w, h);
  const accent = gesture.pinch ? "#ffe6a8" : gesture.point ? "#bfe9d3" : "#f0d9a6";

  landmarksList.forEach((lm, hi) => {
    overlayCtx.strokeStyle = accent;
    overlayCtx.globalAlpha = 0.85;
    overlayCtx.lineWidth = Math.max(2, w / 420);
    overlayCtx.lineCap = "round";
    for (const [a, b] of CONNECTIONS) {
      overlayCtx.beginPath();
      overlayCtx.moveTo(lm[a].x * w, lm[a].y * h);
      overlayCtx.lineTo(lm[b].x * w, lm[b].y * h);
      overlayCtx.stroke();
    }
    for (const p of lm) {
      overlayCtx.beginPath();
      overlayCtx.arc(p.x * w, p.y * h, Math.max(2.4, w / 340), 0, Math.PI * 2);
      overlayCtx.fillStyle = "rgba(255,232,184,0.9)";
      overlayCtx.fill();
    }
    // 捏合高亮圈
    if (pinchStates[hi]) {
      const x = (lm[4].x + lm[8].x) / 2 * w;
      const y = (lm[4].y + lm[8].y) / 2 * h;
      overlayCtx.beginPath();
      overlayCtx.arc(x, y, 18, 0, Math.PI * 2);
      overlayCtx.strokeStyle = "rgba(255,226,160,0.9)";
      overlayCtx.lineWidth = 2;
      overlayCtx.stroke();
    }
    overlayCtx.globalAlpha = 1;
  });
}

function resizeTrail() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  els.trail.width = Math.floor(window.innerWidth * dpr);
  els.trail.height = Math.floor(window.innerHeight * dpr);
  els.trail.style.width = window.innerWidth + "px";
  els.trail.style.height = window.innerHeight + "px";
  trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resizeTrail);
resizeTrail();

// 全屏视觉：手掌轨迹 + 手部骨架 + 食指指尖准星（镜像坐标，与用户视角一致）
function drawTrail() {
  const W = window.innerWidth, H = window.innerHeight;
  trailCtx.clearRect(0, 0, W, H);

  // —— 手掌运动轨迹 ——
  const path = gesture.palmPath.filter(p =>
    Number.isFinite(p?.x) && Number.isFinite(p?.y) && Number.isFinite(p?.t)
  );
  if (path.length >= 3) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const age = clamp((now() - b.t) / 1400);
      const alpha = (1 - age) * 0.5;
      if (alpha <= 0) continue;
      trailCtx.beginPath();
      trailCtx.moveTo(a.x * W, a.y * H);
      trailCtx.lineTo(b.x * W, b.y * H);
      trailCtx.strokeStyle = `rgba(255,220,150,${alpha})`;
      trailCtx.lineWidth = (1 - age) * 5 + 1;
      trailCtx.lineCap = "round";
      trailCtx.stroke();
    }
    const last = path[path.length - 1];
    const g = trailCtx.createRadialGradient(last.x * W, last.y * H, 0, last.x * W, last.y * H, 26);
    g.addColorStop(0, "rgba(255,232,180,0.42)");
    g.addColorStop(1, "rgba(255,200,120,0)");
    trailCtx.fillStyle = g;
    trailCtx.beginPath();
    trailCtx.arc(last.x * W, last.y * H, 26, 0, Math.PI * 2);
    trailCtx.fill();
  }

  if (!trackingVisible || !currentLandmarks.length) return;

  // media landmark 是摄像头原始坐标（未镜像）；屏幕坐标需 x → 1-x
  const sx = (p) => (1 - p.x) * W;
  const sy = (p) => p.y * H;
  const isPoint = gesture.point;
  const line = isPoint ? "rgba(150,240,205," : "rgba(196,224,255,";
  const dot = isPoint ? "rgba(170,255,220," : "rgba(232,240,255,";

  currentLandmarks.forEach((lm) => {
    // 骨架连线（低透明度，不喧宾夺主）
    trailCtx.strokeStyle = line + "0.32)";
    trailCtx.lineWidth = 2;
    trailCtx.lineCap = "round";
    for (const [a, b] of CONNECTIONS) {
      trailCtx.beginPath();
      trailCtx.moveTo(sx(lm[a]), sy(lm[a]));
      trailCtx.lineTo(sx(lm[b]), sy(lm[b]));
      trailCtx.stroke();
    }
    // 关节小点
    trailCtx.fillStyle = dot + "0.55)";
    for (let i = 0; i < lm.length; i++) {
      trailCtx.beginPath();
      trailCtx.arc(sx(lm[i]), sy(lm[i]), i === 8 ? 3.4 : 2, 0, Math.PI * 2);
      trailCtx.fill();
    }
  });

  // —— 主导手的食指指尖准星 + 指向射线 ——
  const lead = currentLandmarks[0];
  if (lead?.[8] && Number.isFinite(lead[8].x) && Number.isFinite(lead[8].y)) {
    const ix = sx(lead[8]), iy = sy(lead[8]);
    const pip = lead[6];
    // 指向射线：从手腕→指尖方向继续延伸（镜像后的方向）
    const wx = sx(lead[0]), wy = sy(lead[0]);
    let dx = ix - wx, dy = iy - wy;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    const rayLen = 120;
    const ex = ix + dx * rayLen, ey = iy + dy * rayLen;
    const grad = trailCtx.createLinearGradient(ix, iy, ex, ey);
    grad.addColorStop(0, isPoint ? "rgba(150,240,205,0.55)" : "rgba(196,224,255,0.28)");
    grad.addColorStop(1, "rgba(196,224,255,0)");
    trailCtx.strokeStyle = grad;
    trailCtx.lineWidth = isPoint ? 2.4 : 1.4;
    trailCtx.setLineDash([7, 7]);
    trailCtx.beginPath();
    trailCtx.moveTo(ix, iy);
    trailCtx.lineTo(ex, ey);
    trailCtx.stroke();
    trailCtx.setLineDash([]);

    // 准星呼吸圆环
    const pulse = 0.5 + 0.5 * Math.sin(now() / 240);
    const baseR = isPoint ? 20 : 15;
    const ringColor = isPoint ? "rgba(150,255,215," : "rgba(255,226,170,";
    trailCtx.strokeStyle = ringColor + (0.45 + pulse * 0.4) + ")";
    trailCtx.lineWidth = 2;
    trailCtx.beginPath();
    trailCtx.arc(ix, iy, baseR + pulse * 4, 0, Math.PI * 2);
    trailCtx.stroke();
    // 十字刻度
    trailCtx.strokeStyle = ringColor + "0.8)";
    trailCtx.lineWidth = 1.6;
    for (const [x1, y1, x2, y2] of [
      [ix - baseR - 9, iy, ix - baseR + 1, iy],
      [ix + baseR - 1, iy, ix + baseR + 9, iy],
      [ix, iy - baseR - 9, ix, iy - baseR + 1],
      [ix, iy + baseR - 1, ix, iy + baseR + 9],
    ]) {
      trailCtx.beginPath();
      trailCtx.moveTo(x1, y1);
      trailCtx.lineTo(x2, y2);
      trailCtx.stroke();
    }
    // 中心光点
    const cg = trailCtx.createRadialGradient(ix, iy, 0, ix, iy, 10);
    cg.addColorStop(0, isPoint ? "rgba(210,255,235,0.95)" : "rgba(255,240,205,0.9)");
    cg.addColorStop(1, "rgba(255,255,255,0)");
    trailCtx.fillStyle = cg;
    trailCtx.beginPath();
    trailCtx.arc(ix, iy, 10, 0, Math.PI * 2);
    trailCtx.fill();
  }
}

/* ============================================================
   五、UI 状态更新
   ============================================================ */
function updateHUD() {
  const label = {
    idle: ["等待手势", "张开手掌，让树在光里舒展", 0.15],
    fist: ["握拳 · 聚合", "星光收拢，化作一棵圣诞树", 1 - gesture.openness],
    open: ["张开 · 绽放", "双手开合，缩放并扩散这棵树", gesture.openness],
    pinch: ["捏合 · 悬浮", "星光悬停散开，看着这棵树", 0.9],
    spin: ["旋掌 · 转动", "顺 / 逆时针转动手掌，让树旋转", 0.7],
    point: ["指尖 · 牵引", "食指牵引星光，让光随笔尖流动", 1],
    ok: ["✌ · 心愿", "比个耶，星光四散浮现心愿", 1],
  }[gesture.mode] || ["等待手势", "", 0.2];

  els.gestureTitle.textContent = label[0];
  els.gestureSub.textContent = label[1];
  els.gestureMeter.style.transform = `scaleX(${clamp(label[2], 0.08, 1)})`;

  const dockMode = gesture.mode === "pinch" ? "point" : gesture.mode;
  els.gestureDock.querySelectorAll(".gesture-item").forEach(item => {
    item.classList.toggle("is-active", item.dataset.gesture === dockMode);
  });

  const modeText = {
    idle: "等待手势",
    fist: "握拳",
    open: "张开",
    spin: "旋掌",
    ok: "比耶 ✌",
    point: "指向",
    pinch: "捏合",
  }[gesture.mode] || gesture.mode;
  els.handCount.textContent = gesture.handCount + " / 1 · " + modeText;
  if (gestureDebugEnabled) {
    const d = document.documentElement.dataset;
    d.gestureMode = gesture.mode;
    d.gestureSpin = gesture.spin.toFixed(3);
    d.gestureSpinActive = String(gesture.spinActive);
    d.gestureOpenness = gesture.openness.toFixed(3);
    d.gesturePalmAngle = Number.isFinite(lastPalmAngle) ? lastPalmAngle.toFixed(3) : "null";
  }
  els.cameraPanel.classList.toggle("is-tracking", gesture.handPresent);
  els.videoPlaceholder.style.opacity = gesture.handPresent ? "0" : "1";
}

/* ============================================================
   六、照片查看器常量
   ============================================================ */
const VIEWER_SHOW_MS = 3000;   // 大图展示多久后自动关闭

/* ============================================================
   六·五、✌ 手势 —— 粒子四散 + 中央随机文案
   ============================================================ */
// 小众、简洁、克制的高级短句（中文 + 一句英文落款）
const WISHES = [
  ["愿你所念，皆有回响", "may it echo back"],
  ["山高水长，后会有期", "until we meet again"],
  ["愿你被这世界温柔以待", "be gentle with you"],
  ["所爱隔山海，山海皆可平", "love can move mountains"],
  ["万物皆有裂痕，那是光照进来的地方", "the light gets in"],
  ["且将新火试新茶，诗酒趁年华", "while we still can"],
  ["愿你的孤独，都有星光作伴", "stars keep you company"],
  ["慢慢来，好戏都在烟火里", "good things take time"],
  ["你奔赴山海，我守着星光", "i keep the lights"],
  ["人间值得，你也值得", "you are worth it too"],
  ["愿风雪之后，皆是坦途", "smooth roads ahead"],
  ["把日子过成诗，把心事酿成酒", "live it like a poem"],
  ["星河滚烫，你是人间理想", "you are the ideal"],
  ["愿你历尽千帆，归来仍是少年", "stay young at heart"],
  ["所有相遇，都是久别重逢", "a long awaited reunion"],
  ["心有猛虎，细嗅蔷薇", "in the quiet, strength"],
  ["愿你手中有光，眼里有海", "light in hand, sea in eyes"],
  ["岁月悠长，星光为伴", "spanned by starlight"],
  ["若你决定灿烂，山无遮海无拦", "go, and be brilliant"],
  ["此去经年，愿你平安喜乐", "peace be with you"],
];

function showWishQuote() {
  if (wishAnimating) return;
  let i = Math.floor(Math.random() * WISHES.length);
  if (i === lastWishIndex) i = (i + 1) % WISHES.length;  // 避免连续重复
  lastWishIndex = i;
  const [zh, en] = WISHES[i];
  els.wishQuoteText.textContent = zh;
  els.wishQuoteEn.textContent = en;
  wishAnimating = true;
  gesture.wishActive = true;         // 粒子隐去，让文案成为主角

  const q = els.wishQuote;
  const text = els.wishQuoteText;
  const enEl = els.wishQuoteEn;
  const orn = q.querySelector(".wish-quote__ornament");
  [q, text, enEl, orn].forEach(el => { el.getAnimations().forEach(a => a.cancel()); });

  q.classList.add("is-visible");
  const ease = "cubic-bezier(0.16,1,0.3,1)";
  q.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: ease, fill: "forwards" });
  orn.animate([
    { opacity: 0, transform: "scaleX(0.4)" },
    { opacity: 1, transform: "scaleX(1)" },
  ], { duration: 900, delay: 120, easing: ease, fill: "forwards" });
  text.animate([
    { opacity: 0, transform: "translateY(22px)", filter: "blur(12px)", letterSpacing: "0.32em" },
    { opacity: 1, transform: "translateY(0)", filter: "blur(0)", letterSpacing: "0.16em" },
  ], { duration: 1100, delay: 180, easing: ease, fill: "forwards" });
  enEl.animate([
    { opacity: 0, transform: "translateY(10px)" },
    { opacity: 1, transform: "translateY(0)" },
  ], { duration: 800, delay: 560, easing: ease, fill: "forwards" });

  setTimeout(() => {
    q.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: "ease-in", fill: "forwards" });
    text.animate([
      { opacity: 1, transform: "translateY(0)", filter: "blur(0)" },
      { opacity: 0, transform: "translateY(-18px)", filter: "blur(10px)" },
    ], { duration: 900, easing: "ease-in", fill: "forwards" });
    setTimeout(() => {
      q.classList.remove("is-visible");
      wishAnimating = false;
      gesture.wishActive = false;    // 文案收起，粒子平滑恢复
    }, 900);
  }, 3600);
}

let lastOkPulse = 0;
function watchOkPulse() {
  if (gesture.okPulse !== lastOkPulse) {
    lastOkPulse = gesture.okPulse;
    showWishQuote();
  }
}

/* ============================================================
   七、大图查看器（每张照片不同的过渡动效）
   ============================================================ */
const VIEWER_ENTRANCES = [
  (el) => el.animate([
    { opacity: 0, transform: "translateY(60px) scale(0.6) rotate(-8deg)", filter: "blur(14px)" },
    { opacity: 1, transform: "translateY(0) scale(1) rotate(0)", filter: "blur(0)" },
  ], { duration: 900, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "perspective(1200px) rotateY(90deg) scale(0.8)" },
    { opacity: 1, transform: "perspective(1200px) rotateY(0) scale(1)" },
  ], { duration: 950, easing: "cubic-bezier(0.22,1,0.36,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "scale(0.2) rotate(180deg)", filter: "blur(8px)" },
    { opacity: 1, transform: "scale(1) rotate(0)", filter: "blur(0)" },
  ], { duration: 1000, easing: "cubic-bezier(0.34,1.56,0.64,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "translateX(-120px) rotate(-12deg)" },
    { opacity: 1, transform: "translateX(0) rotate(0)" },
  ], { duration: 850, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "translateY(-70px) scale(1.25)", filter: "blur(10px)" },
    { opacity: 1, transform: "translateY(0) scale(1)", filter: "blur(0)" },
  ], { duration: 880, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "perspective(1200px) rotateX(-85deg) scale(0.7)" },
    { opacity: 1, transform: "perspective(1200px) rotateX(0) scale(1)" },
  ], { duration: 980, easing: "cubic-bezier(0.22,1,0.36,1)", fill: "forwards" }),
];

function openViewer(rec) {
  if (!rec) return;
  if (viewerState.open && viewerState.id === rec.id) return;
  closeViewer(true);

  els.viewerImage.src = rec.src;
  els.viewerTitle.textContent = rec.caption || "圣诞回忆";
  els.viewerDesc.textContent = "有些光，只想与你一起收藏。";
  els.viewer.classList.add("is-open");
  root.classList.add("viewer-open");

  const style = rec.id % VIEWER_ENTRANCES.length;
  viewerState.closeAnim?.cancel?.();
  viewerState = { open: true, id: rec.id, anim: null, capAnim: null, closeAnim: null };
  viewerState.anim = VIEWER_ENTRANCES[style](els.viewerCard);
  viewerState.capAnim = els.viewerCard.parentElement.querySelector(".photo-viewer__caption").animate([
    { opacity: 0, transform: "translateY(16px)" },
    { opacity: 1, transform: "translateY(0)" },
  ], { duration: 800, delay: 260, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" });

  highlightPhoto(rec.id, true);

  // 展示后自动关闭，无需手动点
  clearTimeout(viewerAutoCloseTimer);
  viewerAutoCloseTimer = setTimeout(() => {
    if (viewerState.open && viewerState.id === rec.id) closeViewer();
  }, VIEWER_SHOW_MS);
}

function closeViewer(silent = false) {
  clearTimeout(viewerAutoCloseTimer);
  if (viewerState.open && !silent) {
    viewerState.closeAnim = els.viewerCard.animate([
      { opacity: 1, transform: "scale(1)" },
      { opacity: 0, transform: "scale(0.86)", filter: "blur(6px)" },
    ], { duration: 420, easing: "cubic-bezier(0.4,0,1,1)", fill: "forwards" });
  }
  viewerState.anim?.cancel?.();
  viewerState.capAnim?.cancel?.();
  els.viewerCard.style.opacity = "";
  els.viewerCard.style.transform = "";
  if (viewerState.id !== null) highlightPhoto(viewerState.id, false);
  const keepCloseAnim = viewerState.closeAnim;
  viewerState = { open: false, id: null, anim: null, capAnim: null, closeAnim: keepCloseAnim };
  els.viewer.classList.remove("is-open");
  root.classList.remove("viewer-open");
}

// 手动关闭入口（键盘/无障碍），展示后也会自动关闭
els.viewerClose.addEventListener("click", () => closeViewer());
els.viewer.querySelector(".photo-viewer__backdrop").addEventListener("click", () => closeViewer());

/* ============================================================
   八、回忆面板（照片墙）
   ============================================================ */
function renderMemory() {
  els.memoryList.innerHTML = "";
  photos.forEach((rec, i) => {
    const card = document.createElement("div");
    card.className = "memory-card";
    card.tabIndex = 0;

    const img = document.createElement("img");
    img.src = rec.src;
    img.alt = rec.caption;
    card.appendChild(img);

    const idx = document.createElement("span");
    idx.className = "memory-card__index";
    idx.textContent = String(i + 1).padStart(2, "0");
    card.appendChild(idx);

    const title = document.createElement("span");
    title.className = "memory-card__title";
    title.textContent = rec.caption;
    card.appendChild(title);

    const del = document.createElement("button");
    del.className = "memory-card__remove";
    del.setAttribute("aria-label", "删除照片");
    del.textContent = "×";
    del.addEventListener("click", (e) => { e.stopPropagation(); removePhoto(rec.id); });
    card.appendChild(del);

    const open = () => { closeMemory(); openViewer(rec); };
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    els.memoryList.appendChild(card);
  });
  els.memoryCount.textContent = String(photos.length).padStart(2, "0");
}
bus.on("photo:added", renderMemory);
bus.on("photo:removed", renderMemory);
renderMemory();

function openMemory() {
  els.memoryPanel.classList.add("is-open");
  els.memoryScrim.classList.add("is-open");
  root.classList.add("panel-open");
}
function closeMemory() {
  els.memoryPanel.classList.remove("is-open");
  els.memoryScrim.classList.remove("is-open");
  root.classList.remove("panel-open");
}
els.memoryBtn.addEventListener("click", openMemory);
els.memoryClose.addEventListener("click", closeMemory);
els.memoryScrim.addEventListener("click", closeMemory);

/** 批量添加图片文件 */
function addFiles(files) {
  let n = 0;
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    const reader = new FileReader();
    reader.onload = (e) => {
      addPhoto(e.target.result, f.name.replace(/\.[^.]+$/, ""));
      n++;
      if (n === 1) showToast("回忆已落在树上 ✦");
    };
    reader.readAsDataURL(f);
  }
  if (![...files].some(f => f.type.startsWith("image/"))) showToast("请选择图片文件");
}

els.dropzone.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
["dragenter", "dragover"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.add("is-dragging");
}));
["dragleave", "drop"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.remove("is-dragging");
}));
els.dropzone.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

/** 通过“文档”批量插入：每行一个图片链接 / data:image / 本地图片路径 */
els.textAdd.addEventListener("click", () => {
  const text = els.textInput.value.trim();
  if (!text) { showToast("先粘贴图片链接或路径"); return; }
  const tokens = text.split(/[\s,，、;；]+/).filter(Boolean);
  const valid = tokens.filter(t =>
    /^https?:\/\//i.test(t) || /^data:image\//i.test(t) || /\.(png|jpe?g|gif|webp|avif)(\?.*)?$/i.test(t)
  );
  if (!valid.length) { showToast("没识别到图片链接，请检查格式"); return; }
  valid.forEach((url, i) => {
    const name = decodeURIComponent(url.split("/").pop() || "").replace(/\?.*/, "").replace(/\.[^.]+$/, "") || `回忆 ${i + 1}`;
    addPhoto(url, name.slice(0, 12));
  });
  els.textInput.value = "";
  showToast(`已从文档插入 ${valid.length} 张照片 ✦`);
});

/* ============================================================
   九、开场 / 摄像头 / 全屏
   ============================================================ */
function hideIntro() { els.intro.classList.add("is-leaving"); }

// 自动把项目根目录里的图片挂到树上（服务器 /api/photos 扫描）。
// 只加载一次；用 url 去重，避免和用户通过面板上传的同名图重复。
let localPhotosLoaded = false;
async function loadLocalPhotos() {
  if (localPhotosLoaded) return;
  localPhotosLoaded = true;
  try {
    const res = await fetch("./api/photos");
    if (!res.ok) return;
    const data = await res.json();
    const list = Array.isArray(data.photos) ? data.photos : [];
    if (!list.length) return;
    const existing = new Set(photos.map(p => p.src));
    let added = 0;
    for (const item of list) {
      if (!item.url || existing.has(item.url)) continue;
      const caption = item.name || `回忆 ${String(added + 1).padStart(2, "0")}`;
      addPhoto(item.url, caption);
      existing.add(item.url);
      added++;
    }
    if (added) setTimeout(() => showToast(`已把 ${added} 张照片挂上树 ✦`, 2600), 500);
  } catch (e) {
    console.warn("本地照片加载失败", e);
  }
}

/* ---- 首次进入引导卡：让新用户一眼学会核心手势 + 找到净屏观赏入口 ---- */
const WELCOME_SEEN_KEY = "xmas-welcome-seen-v1";
let welcomeTimer = null;
function showWelcomeOnce() {
  let seen = false;
  try { seen = localStorage.getItem(WELCOME_SEEN_KEY) === "1"; } catch (e) { /* 忽略 */ }
  if (seen || !els.welcomeCard) return;
  const reveal = () => {
    els.welcomeCard.classList.add("is-visible");
    // 14 秒后自动收起（用户仍可随时手动关）；看过一次就不再打扰
    welcomeTimer = setTimeout(dismissWelcome, 14000);
  };
  setTimeout(reveal, 1400);
}
function dismissWelcome() {
  if (welcomeTimer) { clearTimeout(welcomeTimer); welcomeTimer = null; }
  if (!els.welcomeCard) return;
  els.welcomeCard.classList.remove("is-visible");
  try { localStorage.setItem(WELCOME_SEEN_KEY, "1"); } catch (e) { /* 忽略 */ }
}
if (els.welcomeClose) els.welcomeClose.addEventListener("click", dismissWelcome);

function enterExperience(withCamera) {
  hideIntro();
  bootScene();
  loadLocalPhotos();          // 根目录图片自动上树（无需手动删默认图/上传）
  root.classList.toggle("is-live", withCamera);
  els.cameraPanel.classList.toggle("is-visible", withCamera);
  els.cameraPanel.classList.toggle("is-collapsed", !withCamera);
  setTimeout(() => { els.intro.style.display = "none"; }, 1000);
  showWelcomeOnce();
}

async function startCamera() {
  if (stream) {
    enterExperience(true);
    startLoop();
    setStatus("纯视觉手势已就绪 · 手势控制已启用", "ready");
    return;
  }

  els.startLabel.textContent = "正在开启…";
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("当前浏览器不支持摄像头，请使用 Safari 或 Chrome 打开");
    }
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: isMobileDevice ? 480 : 640 },
        height: { ideal: isMobileDevice ? 360 : 480 },
        frameRate: { ideal: 24, max: 30 },
      },
      audio: false,
    });
    els.webcam.srcObject = stream;
    await els.webcam.play();
    els.overlay.width = els.webcam.videoWidth || 640;
    els.overlay.height = els.webcam.videoHeight || 480;
    els.webcam.classList.add("is-playing");
    lastVideoTime = -1;
    lastDetectAt = -1;
    enterExperience(true);
    startLoop();
    setStatus("纯视觉手势已就绪 · 手势控制已启用", "ready");
    els.handCount.textContent = "0 / 1 · 等待手势";
    showToast("纯视觉手势已启用 · 握拳、张开、旋掌或比耶试试 ✦", 4200);
  } catch (e) {
    console.error(e);
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      stream = null;
    }
    showToast("摄像头开启失败：" + (e.message || e.name), 5200);
  }
  els.startLabel.textContent = "开启摄像头";
}

els.startCamera.addEventListener("click", startCamera);
els.startDemo.addEventListener("click", () => {
  enterExperience(false);
  showToast("漫游模式 · 拖拽旋转，滚轮缩放，也可上传照片", 4200);
});

els.cameraToggle.addEventListener("click", () => {
  if (stream) {
    els.cameraPanel.classList.toggle("is-visible");
    startLoop();
  } else {
    setStatus("纯视觉手势已就绪 · 点击开启摄像头", "ready");
    startCamera();
  }
});
els.cameraClose.addEventListener("click", () => els.cameraPanel.classList.remove("is-visible"));

// 净屏观赏：顶栏按钮 + 右上角退出按钮（看得见的入口，不必记快捷键）
function enterCinema() {
  dismissWelcome();           // 主动进净屏即视为已了解引导，收起并记住
  setPreviewMode(true);
  showToast("净屏观赏 · 树仍随手而动，点右上「退出观赏」返回", 2400);
}
function exitCinema() {
  setPreviewMode(false);
  showToast("已退出净屏观赏", 1400);
}
els.cinemaBtn.addEventListener("click", () => {
  if (learnConfig.previewMode) exitCinema(); else enterCinema();
});
els.cinemaExit.addEventListener("click", exitCinema);

els.fullscreen.addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch (e) { showToast("全屏切换失败"); }
});
document.addEventListener("fullscreenchange", () => {
  root.classList.toggle("is-fullscreen", !!document.fullscreenElement);
});

/* ============================================================
   十、检测循环
   ============================================================ */
function startLoop() {
  if (loopRunning) return;
  loopRunning = true;

  function frame(t) {
    requestAnimationFrame(frame);
    if (!stream || els.webcam.readyState < 2) return;
    if (DETECT_INTERVAL_MS && t - lastDetectAt < DETECT_INTERVAL_MS) return;
    if (els.webcam.currentTime === lastVideoTime) return;
    lastDetectAt = t;
    lastVideoTime = els.webcam.currentTime;

    let analysis;
    try {
      analysis = handVision.analyzeVideo(els.webcam, t);
    } catch (e) {
      console.error("vision analyze", e);
      const nowMs = performance.now();
      if (nowMs - detectErrorAt > 4000) {
        detectErrorAt = nowMs;
        els.handCount.textContent = "识别异常";
        setStatus("纯视觉识别运行异常 · " + (e?.message || e), "error");
        showToast("手势识别运行异常，请刷新页面重试", 4800);
      }
      return;
    }

    updateGestureFromVision(analysis);
    watchOkPulse();
    try {
      drawVisionOverlay(analysis);
      drawTrail();
      updateHUD();
    } catch (e) {
      console.error("drawGestureFeedback", e);
    }
  }
  requestAnimationFrame(frame);
}

// 无摄像头时也保持轨迹画布干净
requestAnimationFrame(function idleDraw() {
  if (!loopRunning) drawTrail();
  requestAnimationFrame(idleDraw);
});

// 键盘快捷：Esc 关闭大图 / 面板
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (els.dedicationEditor.classList.contains("is-open")) closeDedicationEditor();
  else if (viewerState.open) closeViewer();
  else if (els.memoryPanel.classList.contains("is-open")) closeMemory();
  else if (learnConfig.previewMode) exitCinema();
});

console.log("✅ 全部交互已绑定");










