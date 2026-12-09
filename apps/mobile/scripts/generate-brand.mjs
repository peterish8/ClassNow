import { readFile, mkdir } from 'node:fs/promises';
import sharp from 'sharp';

const svg = await readFile('assets/brand-mark.svg');
await mkdir('assets', { recursive: true });
await sharp(svg).resize(1024, 1024).png().toFile('assets/icon.png');
// Android applies its own adaptive-icon mask, so keep the foreground mark inset.
const foreground = Buffer.from(svg.toString().replace('<rect x="110" y="110" width="804" height="804" rx="250" fill="#101318"/>', ''));
await sharp(foreground).resize(1024, 1024).png().toFile('assets/adaptive.png');
const mark = Buffer.from(svg.toString().replace('<rect x="110" y="110" width="804" height="804" rx="250" fill="#101318"/>', ''));
await sharp(mark).resize(128, 128).png().toFile('assets/mark.png');
console.log('Generated ClassNow launcher and in-app marks.');
