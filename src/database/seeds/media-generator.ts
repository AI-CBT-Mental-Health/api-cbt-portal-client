/**
 * Media generator — tải/tạo ảnh, video, tài liệu về local `storage/media/`.
 *
 * Tất cả assets seed được lưu tại `storage/media/` và serve qua Express static
 * tại `/api/v1/media/*`. Frontend truy cập qua URL tương đối hoặc đầy đủ.
 *
 * ## Asset types
 * - **Avatars**: counselor, client, testimonial (portrait)
 * - **Images**: article banners, course covers, partner logos, video posters
 * - **Documents**: handout attachments (.docx, .xlsx, .pptx, .pdf)
 * - **Media**: home video .mp4, audio clips .mp3
 *
 * ## Sources
 * - Portraits: randomuser.me API (deterministic by seed)
 * - Scenic: Picsum Photos (deterministic by dimension)
 * - Logos: Google favicons (via domain)
 * - Documents: generated via docx/exceljs/pptxgenjs/pdfkit
 * - Video/Audio: MDN CC0 samples or placeholder files
 *
 * ## Fallback strategy
 * Nếu network timeout/fail → sinh SVG placeholder (màu theo hash của seed).
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  WidthType,
  AlignmentType,
} from 'docx';
import ExcelJS from 'exceljs';
import PptxGenJS from 'pptxgenjs';
import PDFDocument from 'pdfkit';
import { logger } from '../../core/logger/logger.js';

type SlideTextOptions = Record<string, string | number | boolean>;
type PptxSlide = { addText(text: string, options: SlideTextOptions): void };
type PptxPresentation = {
  layout: string;
  author: string;
  title: string;
  addSlide(): PptxSlide;
  writeFile(options: { fileName: string }): Promise<void>;
};

const HERE = dirname(fileURLToPath(import.meta.url));
const MEDIA_ROOT = resolve(HERE, '../../../storage/media');

// Timeout cho mỗi HTTP fetch (ms)
const FETCH_TIMEOUT = 10000;

function toAscii(value: string): string {
  return Array.from(value, (char) => ((char.codePointAt(0) ?? 0) <= 0x7f ? char : '?')).join('');
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Helpers                                                                   */
/* ────────────────────────────────────────────────────────────────────────── */

/** Tạo thư mục nếu chưa tồn tại. */
function ensureDir(path: string): void {
  if (!existsSync(path)) mkdirSync(path, { recursive: true });
}

/** Hash seed → màu HSL deterministic. */
function seedColor(seed: string): string {
  const hash = createHash('sha256').update(seed).digest();
  const hue = ((hash[0] ?? 0) * 360) / 255;
  return `hsl(${Math.round(hue)}, 65%, 55%)`;
}

/** SVG placeholder với chữ cái đầu và màu theo seed. */
function svgPlaceholder(seed: string, width: number, height: number, initial: string): string {
  const bg = seedColor(seed);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="${bg}"/>
  <text x="50%" y="50%" font-family="Arial,sans-serif" font-size="${Math.min(width, height) / 3}" fill="#fff" text-anchor="middle" dominant-baseline="middle">${initial}</text>
</svg>`;
}

/** Fetch với timeout. */
async function fetchWithTimeout(url: string, timeoutMs = FETCH_TIMEOUT): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(id);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } catch (err) {
    clearTimeout(id);
    throw err;
  }
}

/** Tải ảnh về file, fallback sang SVG nếu fail. */
async function downloadImage(
  url: string,
  dest: string,
  fallback: { seed: string; width: number; height: number; initial: string },
): Promise<void> {
  ensureDir(dirname(dest));
  if (existsSync(dest)) return;

  try {
    const res = await fetchWithTimeout(url);
    const buffer = Buffer.from(await res.arrayBuffer());
    writeFileSync(dest, buffer);
    logger.debug({ url, dest }, 'Downloaded image');
  } catch (err) {
    logger.warn({ url, err: (err as Error).message }, 'Image download failed, using SVG fallback');
    const svg = svgPlaceholder(fallback.seed, fallback.width, fallback.height, fallback.initial);
    writeFileSync(dest, svg, 'utf8');
  }
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Portraits (counselor/client/testimonial avatars)                          */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Tải avatar từ randomuser.me (deterministic by seed).
 * URL: https://randomuser.me/api/?seed=<seed>&noinfo
 */
export async function generatePortrait(seed: string): Promise<string> {
  const filename = `portrait-${seed}.jpg`;
  const dest = join(MEDIA_ROOT, 'portraits', filename);
  const url = `https://randomuser.me/api/?seed=${encodeURIComponent(seed)}&noinfo`;

  if (existsSync(dest)) return `/api/v1/media/portraits/${filename}`;

  try {
    const res = await fetchWithTimeout(url);
    const json: unknown = await res.json();
    const pictureUrl =
      typeof json === 'object' && json !== null && 'results' in json && Array.isArray(json.results)
        ? (json.results[0] as { picture?: { large?: unknown } } | undefined)?.picture?.large
        : null;
    if (typeof pictureUrl !== 'string' || !pictureUrl) throw new Error('No picture in response');
    await downloadImage(pictureUrl, dest, {
      seed,
      width: 256,
      height: 256,
      initial: (seed[0] ?? 'A').toUpperCase(),
    });
  } catch (err) {
    logger.warn({ seed, err: (err as Error).message }, 'Portrait fetch failed, using SVG');
    ensureDir(dirname(dest));
    const svg = svgPlaceholder(seed, 256, 256, (seed[0] ?? 'A').toUpperCase());
    writeFileSync(dest, svg, 'utf8');
  }

  return `/api/v1/media/portraits/${filename}`;
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Scenic images (article banners, course covers, video posters)             */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Tải ảnh scenic từ Picsum (deterministic by seed).
 * URL: https://picsum.photos/seed/<seed>/<width>/<height>
 */
export async function generateScenic(seed: string, width: number, height: number): Promise<string> {
  const filename = `scenic-${seed}-${width}x${height}.jpg`;
  const dest = join(MEDIA_ROOT, 'scenic', filename);
  const url = `https://picsum.photos/seed/${encodeURIComponent(seed)}/${width}/${height}`;

  if (existsSync(dest)) return `/api/v1/media/scenic/${filename}`;

  await downloadImage(url, dest, { seed, width, height, initial: 'P' });
  return `/api/v1/media/scenic/${filename}`;
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Partner logos (favicon via Google)                                        */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Tải favicon từ Google S2 service.
 * URL: https://www.google.com/s2/favicons?domain=<domain>&sz=128
 */
export async function generateLogo(domain: string): Promise<string> {
  const slug = domain.replace(/[^a-z0-9]/gi, '-');
  const filename = `logo-${slug}.png`;
  const dest = join(MEDIA_ROOT, 'logos', filename);
  const url = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;

  if (existsSync(dest)) return `/api/v1/media/logos/${filename}`;

  await downloadImage(url, dest, {
    seed: domain,
    width: 128,
    height: 128,
    initial: (domain[0] ?? 'L').toUpperCase(),
  });
  return `/api/v1/media/logos/${filename}`;
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Documents (handout attachments)                                           */
/* ────────────────────────────────────────────────────────────────────────── */

/** Tạo file .docx mẫu (bài tập CBT với bảng). */
export async function generateDocx(
  id: string,
  title: string,
  content: string[],
): Promise<{ path: string; size: number }> {
  const filename = `handout-${id}.docx`;
  const dest = join(MEDIA_ROOT, 'documents', filename);
  ensureDir(dirname(dest));

  if (existsSync(dest)) {
    const size = readFileSync(dest).length;
    return { path: `/api/v1/media/documents/${filename}`, size };
  }

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: title, heading: 'Heading1', alignment: AlignmentType.CENTER }),
          new Paragraph({ text: '' }),
          ...content.map((text) => new Paragraph({ text })),
          new Paragraph({ text: '' }),
          new Table({
            rows: [
              new TableRow({
                children: [
                  new TableCell({
                    children: [new Paragraph('Tình huống')],
                    width: { size: 30, type: WidthType.PERCENTAGE },
                  }),
                  new TableCell({
                    children: [new Paragraph('Suy nghĩ tự động')],
                    width: { size: 40, type: WidthType.PERCENTAGE },
                  }),
                  new TableCell({
                    children: [new Paragraph('Cảm xúc')],
                    width: { size: 30, type: WidthType.PERCENTAGE },
                  }),
                ],
              }),
              ...Array.from(
                { length: 3 },
                () =>
                  new TableRow({
                    children: [
                      new TableCell({ children: [new Paragraph('')] }),
                      new TableCell({ children: [new Paragraph('')] }),
                      new TableCell({ children: [new Paragraph('')] }),
                    ],
                  }),
              ),
            ],
          }),
        ],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  writeFileSync(dest, buffer);
  logger.debug({ dest }, 'Generated DOCX');
  return { path: `/api/v1/media/documents/${filename}`, size: buffer.length };
}

/** Tạo file .xlsx mẫu (mood tracker). */
export async function generateXlsx(
  id: string,
  title: string,
): Promise<{ path: string; size: number }> {
  const filename = `tracker-${id}.xlsx`;
  const dest = join(MEDIA_ROOT, 'documents', filename);
  ensureDir(dirname(dest));

  if (existsSync(dest)) {
    const size = readFileSync(dest).length;
    return { path: `/api/v1/media/documents/${filename}`, size };
  }

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(title.slice(0, 31) || 'Mood Log');
  sheet.columns = [
    { header: 'Ngày', key: 'date', width: 12 },
    { header: 'Tâm trạng (0-10)', key: 'mood', width: 18 },
    { header: 'Năng lượng (0-10)', key: 'energy', width: 18 },
    { header: 'Lo âu (0-10)', key: 'anxiety', width: 18 },
    { header: 'Ghi chú', key: 'note', width: 40 },
  ];
  sheet.addRows(
    Array.from({ length: 14 }, (_, i) => ({
      date: `Ngày ${i + 1}`,
      mood: '',
      energy: '',
      anxiety: '',
      note: '',
    })),
  );
  sheet.getRow(1).font = { bold: true };

  const buffer = await workbook.xlsx.writeBuffer();
  const bytes = Buffer.from(buffer);
  writeFileSync(dest, bytes);
  logger.debug({ dest }, 'Generated XLSX');
  return { path: `/api/v1/media/documents/${filename}`, size: bytes.byteLength };
}

/** Tạo file .pptx mẫu (slide giáo án). */
export async function generatePptx(
  id: string,
  title: string,
  slides: string[],
): Promise<{ path: string; size: number }> {
  const filename = `lesson-${id}.pptx`;
  const dest = join(MEDIA_ROOT, 'documents', filename);
  ensureDir(dirname(dest));

  if (existsSync(dest)) {
    const size = readFileSync(dest).length;
    return { path: `/api/v1/media/documents/${filename}`, size };
  }

  const PptxConstructor = PptxGenJS as unknown as new () => PptxPresentation;
  const pptx = new PptxConstructor();
  pptx.layout = 'LAYOUT_16x9';
  pptx.author = 'CBT Portal';
  pptx.title = title;

  const titleSlide = pptx.addSlide();
  titleSlide.addText(title, {
    x: 0.5,
    y: 2.5,
    w: 9,
    h: 1.5,
    fontSize: 36,
    bold: true,
    align: 'center',
    color: '363636',
  });

  slides.forEach((text, i) => {
    const slide = pptx.addSlide();
    slide.addText(`Phần ${i + 1}`, {
      x: 0.5,
      y: 0.5,
      w: 9,
      h: 0.6,
      fontSize: 24,
      bold: true,
      color: '0066cc',
    });
    slide.addText(text, {
      x: 0.5,
      y: 1.5,
      w: 9,
      h: 4,
      fontSize: 16,
      color: '363636',
      valign: 'top',
    });
  });

  await pptx.writeFile({ fileName: dest });
  logger.debug({ dest }, 'Generated PPTX');
  const size = readFileSync(dest).length;
  return { path: `/api/v1/media/documents/${filename}`, size };
}

/** Tạo file .pdf mẫu (worksheet CBT).
 * Lưu ý: PDFKit không hỗ trợ Unicode font mặc định, tiếng Việt sẽ hiện ô vuông.
 * Production nên nhúng font .ttf (Arial Unicode MS hoặc Roboto) qua `.font(fontPath)`.
 * Ở đây dùng ASCII fallback để seed chạy nhanh, nội dung ghi bằng tiếng Anh.
 */
export async function generatePdf(
  id: string,
  title: string,
  content: string[],
): Promise<{ path: string; size: number }> {
  const filename = `worksheet-${id}.pdf`;
  const dest = join(MEDIA_ROOT, 'documents', filename);
  ensureDir(dirname(dest));

  if (existsSync(dest)) {
    const size = readFileSync(dest).length;
    return { path: `/api/v1/media/documents/${filename}`, size };
  }

  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  const stream = createWriteStream(dest);
  doc.pipe(stream);

  // PDFKit mặc định chỉ hỗ trợ Latin-1, tiếng Việt cần embed font
  // Fallback: ghi tiêu đề ASCII, nội dung ASCII
  doc.fontSize(18).font('Helvetica-Bold').text(toAscii(title), { align: 'center' });
  doc.moveDown();
  content.forEach((line) => {
    doc.fontSize(12).font('Helvetica').text(toAscii(line), { align: 'left' });
    doc.moveDown(0.5);
  });

  doc.end();
  await new Promise((resolve) => stream.on('finish', resolve));
  logger.debug({ dest }, 'Generated PDF');
  const size = readFileSync(dest).length;
  return { path: `/api/v1/media/documents/${filename}`, size };
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Video & Audio (home video samples)                                        */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Tạo video MP4 mẫu (placeholder 10s black screen).
 * Production nên dùng video thật từ Cloudinary hoặc YouTube.
 */
export async function generateVideoMp4(
  id: string,
): Promise<{ videoPath: string; posterPath: string }> {
  const videoFilename = `video-${id}.mp4`;
  const posterFilename = `poster-${id}.jpg`;
  const videoDest = join(MEDIA_ROOT, 'videos', videoFilename);
  const posterDest = join(MEDIA_ROOT, 'videos', posterFilename);
  ensureDir(dirname(videoDest));

  if (!existsSync(videoDest)) {
    try {
      const response = await fetchWithTimeout(
        'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
      );
      writeFileSync(videoDest, Buffer.from(await response.arrayBuffer()));
      logger.debug({ dest: videoDest }, 'Downloaded CC0 MP4 sample');
    } catch (err) {
      logger.warn({ dest: videoDest, err: (err as Error).message }, 'MP4 download failed');
      throw new Error(`Unable to create local MP4 asset ${videoFilename}`, { cause: err });
    }
  }

  // Poster: scenic image
  if (!existsSync(posterDest)) {
    await downloadImage(
      `https://picsum.photos/seed/video-${encodeURIComponent(id)}/1280/720`,
      posterDest,
      { seed: `video-${id}`, width: 1280, height: 720, initial: 'V' },
    );
  }

  return {
    videoPath: `/api/v1/media/videos/${videoFilename}`,
    posterPath: `/api/v1/media/videos/${posterFilename}`,
  };
}

/** Tạo audio MP3 mẫu (placeholder). */
export async function generateAudioMp3(id: string): Promise<string> {
  const filename = `audio-${id}.mp3`;
  const dest = join(MEDIA_ROOT, 'audio', filename);
  ensureDir(dirname(dest));

  if (existsSync(dest)) return `/api/v1/media/audio/${filename}`;

  try {
    const response = await fetchWithTimeout('https://download.samplelib.com/mp3/sample-3s.mp3');
    writeFileSync(dest, Buffer.from(await response.arrayBuffer()));
    logger.debug({ dest }, 'Downloaded MP3 sample');
  } catch (err) {
    logger.warn({ dest, err: (err as Error).message }, 'MP3 download failed');
    throw new Error(`Unable to create local MP3 asset ${filename}`, { cause: err });
  }
  return `/api/v1/media/audio/${filename}`;
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Main: generate all media assets                                           */
/* ────────────────────────────────────────────────────────────────────────── */

export async function generateAllMedia(): Promise<void> {
  logger.info('Generating all media assets...');
  ensureDir(MEDIA_ROOT);

  // Portraits (counselors + clients + testimonials)
  for (let i = 1; i <= 10; i++) {
    await generatePortrait(`counselor-${i}`);
  }
  for (let i = 1; i <= 20; i++) {
    await generatePortrait(`client-${i}`);
  }
  for (let i = 1; i <= 8; i++) {
    await generatePortrait(`testimonial-${i}`);
  }

  // Scenic images (articles + courses)
  for (let i = 1; i <= 15; i++) {
    await generateScenic(`article-${i}`, 1200, 630);
  }
  for (let i = 1; i <= 10; i++) {
    await generateScenic(`course-${i}`, 800, 600);
  }

  // Logos (partners)
  for (const domain of [
    'who.int',
    'moh.gov.vn',
    'hmu.edu.vn',
    'stanford.edu',
    'apa.org',
    'nimh.nih.gov',
  ]) {
    await generateLogo(domain);
  }

  // Documents (handouts)
  for (let i = 1; i <= 20; i++) {
    await generateDocx(`doc-${i}`, `Bài tập CBT ${i}`, [
      `Mô tả bài tập số ${i}.`,
      'Hoàn thành bảng dưới đây:',
    ]);
  }
  for (let i = 1; i <= 5; i++) {
    await generateXlsx(`tracker-${i}`, `Mood Tracker ${i}`);
  }
  for (let i = 1; i <= 5; i++) {
    await generatePptx(`lesson-${i}`, `Giáo án buổi ${i}`, [
      `Nội dung buổi ${i}`,
      'Mục tiêu học tập',
      'Bài tập về nhà',
    ]);
  }
  for (let i = 1; i <= 5; i++) {
    await generatePdf(`worksheet-${i}`, `Phiếu bài tập ${i}`, [
      `Câu hỏi ${i}:`,
      'Trả lời:',
      '_'.repeat(50),
    ]);
  }

  // Video & Audio (home videos)
  for (let i = 1; i <= 3; i++) {
    await generateVideoMp4(`intro-${i}`);
  }
  for (let i = 1; i <= 2; i++) {
    await generateAudioMp3(`relax-${i}`);
  }

  logger.info('All media assets generated successfully');
}
