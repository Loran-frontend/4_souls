import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = path.resolve(process.env.CARD_ROOT || 'Four_Souls_RU');
const output = path.resolve(process.env.OUTPUT || '/tmp/foursouls-data/card-ocr.json');
const tessdata = process.env.TESSDATA_DIR || '/tmp/foursouls-data/tessdata';

async function filesIn(dir) {
  const result = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...await filesIn(full));
    else if (/\.jpe?g$/i.test(entry.name)) result.push(full);
  }
  return result;
}

const files = await filesIn(root);
const results = {};
let cursor = 0;
async function worker() {
  while (true) {
    const index = cursor++;
    if (index >= files.length) return;
    const file = files[index];
    try {
      const { stdout } = await execFileAsync('tesseract', [file, 'stdout', '-l', 'rus+eng', '--psm', '6', '--tessdata-dir', tessdata], { maxBuffer: 1024 * 1024 });
      const relative = path.relative(root, file).split(path.sep);
      results[relative.join('/')] = stdout.replace(/\s+/g, ' ').trim();
    } catch (error) {
      results[path.relative(root, file).split(path.sep).join('/')] = '';
    }
    if ((index + 1) % 50 === 0) console.error(`${index + 1}/${files.length}`);
  }
}
await Promise.all(Array.from({ length: Number(process.env.CONCURRENCY || 4) }, worker));
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, JSON.stringify({ generatedAt: new Date().toISOString(), cards: results }, null, 2));
console.log(`OCR complete: ${Object.keys(results).length} cards -> ${output}`);
