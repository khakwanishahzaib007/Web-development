// Turns the pictures inside a room into GPU textures, which take a quarter of the memory or less.
//
//   node art/compress.mjs room.glb OUT.glb SMALLEST LARGEST CACHE_FOLDER
//
// Every finished texture is kept in the cache folder, so only changed pictures are worked on again.
//
// Needs: npm i ktx2-encoder @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { listTextureSlots } from '@gltf-transform/functions';
import { encodeToKTX2 } from 'ktx2-encoder';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const imageDecoder = async (buffer) => {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};

async function encode({ image, size, normal, colour, file }) {
  const png = await sharp(image).resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer();
  const data = await encodeToKTX2(new Uint8Array(png), {
    isUASTC: normal, isPerceptual: colour, isSetKTX2SRGBTransferFunc: colour, isNormalMap: normal, uastcLDRQualityLevel: 1,
    qualityLevel: 200, compressionLevel: 1, needSupercompression: true, generateMipmap: true, enableDebug: false, imageDecoder,
  });
  writeFileSync(`${file}.part`, data);
  renameSync(`${file}.part`, file);
}

if (!isMainThread) {
  console.log = () => {};
  parentPort.on('message', async (job) => { await encode(job); parentPort.postMessage('done'); });
} else await main();

async function main() {
  const [,, from, to, smallest, largest, cache] = process.argv;
  mkdirSync(cache, { recursive: true });
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const room = await io.read(from);

  // How large each texture may be: the shell and big furniture fill the screen, small things never do.
  const BIG = /^(damask|panel|floor|herringbone|floral|rug|spines|curtain|velvet|marble|note|letter|packet|ledger|bark|vintage_grandfather)/;
  const TINY = /(pocket_watch|flashlight|postcard|magnifying|tea_set|candleholder|oil_lamp|standing_picture|ceramic_vase|marble_bust|suitcase|cardboard|mantel_clock)/;

  let before = 0;
  let after = 0;
  const jobs = [];
  const finished = [];
  for (const texture of room.getRoot().listTextures()) {
    const name = texture.getName() || texture.getURI();
    const slots = listTextureSlots(texture);
    const normal = slots.includes('normalTexture');
    const colour = slots.some((s) => /baseColor|emissive/.test(s));
    const [w] = texture.getSize();
    let size = Math.min(w, BIG.test(name) ? Number(largest) : TINY.test(name) ? Number(smallest) : Number(largest) / 2);
    if (normal && !BIG.test(name)) size = Math.min(size, 512);
    size = 2 ** Math.round(Math.log2(size));
    before += (w * w * 4 * 4) / 3;
    after += (size * size * 4) / 3;
    const image = texture.getImage();
    const key = createHash('sha256').update(image).update(`${size} ${normal} ${colour} v1`).digest('hex').slice(0, 24);
    const file = `${cache}/${key}.ktx2`;
    finished.push([texture, file]);
    if (!existsSync(file) && !jobs.some((j) => j.file === file)) jobs.push({ image, size, normal, colour, file });
  }

  console.log(`${finished.length} textures, ${jobs.length} to compress`);
  const queue = jobs.sort((a, b) => b.size - a.size);
  const workers = Math.min(Number(process.env.WORKERS) || availableParallelism(), queue.length);
  await Promise.all(Array.from({ length: workers }, () => new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url));
    const next = () => { const job = queue.shift(); if (job) w.postMessage(job); else w.terminate().then(resolve); };
    w.on('message', next);
    w.on('error', reject);
    next();
  })));
  for (const [texture, file] of finished) texture.setImage(new Uint8Array(readFileSync(file))).setMimeType('image/ktx2');
  for (const e of room.getRoot().listExtensionsUsed()) if (e.extensionName === 'EXT_texture_webp') e.dispose();
  room.createExtension(KHRTextureBasisu).setRequired(true);
  await io.write(to, room);
  console.log(to, `graphics memory ${(before / 1e6).toFixed(0)} MB -> ${(after / 1e6).toFixed(0)} MB`);
}
