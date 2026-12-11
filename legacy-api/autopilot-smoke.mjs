import { workerFetch, workerOutputPath } from '../server/lib/video-worker.ts';

// Worker calls carry WORKER_SHARED_SECRET (added by workerFetch); without it they fail closed.
// Tiny valid PNG (SVG uploads are rejected by the worker since V2-M0 segment 6).
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const pngBlob = () => new Blob([Buffer.from(PNG_1X1, 'base64')], {type:'image/png'});

async function fetchOutput(videoUrl) {
  const outputPath = workerOutputPath(videoUrl);
  if (!outputPath) throw new Error('worker returned an unexpected videoUrl');
  return workerFetch(outputPath, {method:'GET', signal: AbortSignal.timeout(60000)});
}

async function renderImages() {
  const fd = new FormData();
  fd.set('prompt', 'MoltiAI 自動剪輯測試，先建立一支基礎影片，再把影片當作素材重新剪輯。');
  fd.set('cta', '立即測試');
  fd.set('musicMode', 'none');
  for (let i = 0; i < 3; i++) fd.append('images', pngBlob(), `scene-${i + 1}.png`);
  const r = await workerFetch('/render', {method:'POST', body:fd, signal: AbortSignal.timeout(180000)});
  const text = await r.text();
  if (!r.ok) throw new Error(`seed render ${r.status}: ${text.slice(0,500)}`);
  return JSON.parse(text).videoUrl;
}

async function renderMixed(seedUrl) {
  const seed = await fetchOutput(seedUrl);
  if (!seed.ok) throw new Error(`seed video fetch ${seed.status}`);
  const video = await seed.arrayBuffer();
  const fd = new FormData();
  fd.set('prompt', '用影片作為開場，接兩張圖片，自動切段並加入字幕，最後用明確 CTA 收尾。');
  fd.set('cta', '完成自動剪輯');
  fd.set('musicMode', 'none');
  fd.append('media', new Blob([video], {type:'video/mp4'}), 'seed.mp4');
  fd.append('media', pngBlob(), 'product.png');
  fd.append('media', pngBlob(), 'cta.png');
  const r = await workerFetch('/render', {method:'POST', body:fd, signal: AbortSignal.timeout(180000)});
  const text = await r.text();
  if (!r.ok) throw new Error(`mixed render ${r.status}: ${text.slice(0,800)}`);
  return JSON.parse(text);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  try {
    const started = Date.now();
    const seedUrl = await renderImages();
    const mixed = await renderMixed(seedUrl);
    const video = await fetchOutput(mixed.videoUrl);
    res.status(200).json({ok: video.ok, seedUrl, mixed, videoStatus: video.status, elapsedMs: Date.now()-started});
  } catch (error) {
    res.status(500).json({ok:false,error:error instanceof Error?error.message:String(error)});
  }
}
