import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const iconsDir = path.join(root, 'web', 'icons');
const buildDir = path.join(root, 'build');
fs.mkdirSync(iconsDir, { recursive: true });
fs.mkdirSync(buildDir, { recursive: true });

const iconSvg = fs.readFileSync(path.join(iconsDir, 'icon.svg'));
const maskableSvg = fs.readFileSync(path.join(iconsDir, 'icon-maskable.svg'));

async function png(svg, size, outFile) {
  await sharp(svg, { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toFile(outFile);
  console.log('icon ->', path.relative(root, outFile), `${size}x${size}`);
}

await png(iconSvg, 192, path.join(iconsDir, 'icon-192.png'));
await png(iconSvg, 512, path.join(iconsDir, 'icon-512.png'));
await png(iconSvg, 256, path.join(iconsDir, 'icon-256.png'));
await png(iconSvg, 180, path.join(iconsDir, 'apple-touch-icon.png'));
await png(maskableSvg, 192, path.join(iconsDir, 'maskable-192.png'));
await png(maskableSvg, 512, path.join(iconsDir, 'maskable-512.png'));
await png(iconSvg, 256, path.join(buildDir, 'icon-256.png'));
await png(maskableSvg, 512, path.join(buildDir, 'icon-maskable-512.png'));

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoBuffers = [];
for (const size of icoSizes) {
  icoBuffers.push(await sharp(iconSvg, { density: 384 }).resize(size, size).png().toBuffer());
}
const ico = await pngToIco(icoBuffers);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), ico);
fs.writeFileSync(path.join(iconsDir, 'favicon.ico'), ico);
console.log('icon -> build/icon.ico');
