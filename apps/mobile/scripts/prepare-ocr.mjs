import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Bundles the PP-OCRv6 ONNX models used by the on-device timetable scanner.
// Development-time download only: the released APK never fetches a model.
// Pinned to an immutable Hugging Face revision and verified by SHA-256.
const VARIANTS = {
  tiny: {
    det: {
      repo: 'PaddlePaddle/PP-OCRv6_tiny_det_onnx',
      revision: '2ba1506c0380b8f0b03dd142459aac66d4421f6c',
      sha256: '193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8',
    },
    rec: {
      repo: 'PaddlePaddle/PP-OCRv6_tiny_rec_onnx',
      revision: '2612ab37152ae0a677521bae4e1e3d4fb4cf7c30',
      sha256: '9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6',
    },
    dict: {
      repo: 'PaddlePaddle/PP-OCRv6_tiny_rec_onnx',
      revision: '2612ab37152ae0a677521bae4e1e3d4fb4cf7c30',
      sha256: '66170210bad538e83fff3c4a3867e547d6bf20b50d64b20347c4b913f3034ea1',
    },
  },
  small: {
    det: {
      repo: 'PaddlePaddle/PP-OCRv6_small_det_onnx',
      revision: '28fe5895c24fd108c19eb3e8479f4ab385fbfc62',
      sha256: 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e',
    },
    rec: {
      repo: 'PaddlePaddle/PP-OCRv6_small_rec_onnx',
      revision: 'b8f84f0b80c529de40b4fbb3544b84fa7233a513',
      sha256: '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634',
    },
    dict: {
      repo: 'PaddlePaddle/PP-OCRv6_small_rec_onnx',
      revision: 'b8f84f0b80c529de40b4fbb3544b84fa7233a513',
      sha256: 'ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1',
    },
  },
};

const variant = (process.env.CLASSNOW_OCR_VARIANT || 'small').toLowerCase();
const spec = VARIANTS[variant];
if (!spec) throw new Error(`Unknown CLASSNOW_OCR_VARIANT "${variant}". Use tiny or small.`);

const root = process.env.CLASSNOW_OCR_ASSET_ROOT || 'modules/classnow-native/android/src/main/assets/models';
const targets = [
  { file: join(root, 'det', 'inference.onnx'), source: spec.det, name: 'PP-OCRv6 detection' },
  { file: join(root, 'rec', 'inference.onnx'), source: spec.rec, name: 'PP-OCRv6 recognition' },
  { file: join(root, 'rec', 'inference.yml'), source: spec.dict, name: 'PP-OCRv6 character dictionary' },
];

const sha = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const size = async path => {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
};

for (const target of targets) {
  const actual = await sha(target.file).catch(() => null);
  if (actual === target.source.sha256) {
    console.log(`${target.name} ready (${(await size(target.file) / 1e6).toFixed(1)} MB, checksum verified).`);
    continue;
  }
  if (actual) throw new Error(`${target.file} exists but its SHA-256 does not match the pinned model. Delete it and rerun.`);
  const url = `https://huggingface.co/${target.source.repo}/resolve/${target.source.revision}/${target.file.endsWith('.yml') ? 'inference.yml' : 'inference.onnx'}`;
  console.log(`Fetching ${target.name} (build-time only, bundled offline afterwards)...`);
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`Model download failed: ${response.status} from ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== target.source.sha256) throw new Error(`Checksum mismatch for ${target.file}: got ${digest}, expected ${target.source.sha256}`);
  await mkdir(join(target.file, '..'), { recursive: true });
  await writeFile(`${target.file}.tmp`, bytes);
  await rm(target.file, { force: true });
  await rename(`${target.file}.tmp`, target.file);
  console.log(`${target.name} ready (${(bytes.length / 1e6).toFixed(1)} MB, checksum verified).`);
}

await writeFile(
  join(root, 'manifest.json'),
  JSON.stringify(
    {
      engine: `ppocr-v6-${variant}`,
      variant,
      license: 'Apache-2.0',
      source: 'https://huggingface.co/collections/PaddlePaddle/pp-ocrv6',
      files: {
        'det/inference.onnx': { repository: spec.det.repo, revision: spec.det.revision, sha256: spec.det.sha256 },
        'rec/inference.onnx': { repository: spec.rec.repo, revision: spec.rec.revision, sha256: spec.rec.sha256 },
        'rec/inference.yml': { repository: spec.dict.repo, revision: spec.dict.revision, sha256: spec.dict.sha256 },
      },
      note: "Models are downloaded at development time only. On-device recognition never sends anything off the device. Images leave the device only if the user opts in to cloud reading (off by default, Settings), which uploads a resized copy to the user's own worker.",
    },
    null,
    2,
  ) + '\n',
);
console.log(`OCR models ready: ppocr-v6-${variant}.`);
