import type { ApartmentUnit, PlanViewerType } from '@/types/project';

export interface ParsedFolderAssets {
  suggestedType: PlanViewerType | null;
  suggestedName: string;
  objFile?: File;
  mtlFile?: File;
  htmlFile?: File;
  thumbnailFile?: File;
  textureFiles: File[];
  detectedGroups: string[];
  expectedTextures: string[];
}

const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.svg'];
const TEXTURE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.tga', '.bmp'];

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

export function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(0, idx) : filename;
}

export function extractFilename(rawPath: string): string {
  return rawPath.trim().replace(/^["']|["']$/g, '').split('/').pop()?.split('\\').pop() ?? '';
}

/**
 * Extracts texture filenames referenced in an MTL file (map_Kd, map_Bump, etc.).
 */
export async function extractMtlTextures(file: File): Promise<string[]> {
  try {
    const text = await file.text();
    const found = new Set<string>();
    const lines = text.split(/\r?\n/);
    for (const raw of lines) {
      const m = raw
        .trim()
        .match(/^(?:map_kd|map_ka|map_ks|map_ke|map_d|map_bump|bump|disp|decal)\s+(.+)$/i);
      if (!m) continue;
      // Ignore MTL options like -bm 1.0 or -s 1 1 1 and grab the trailing path tokens
      const tokens = m[1].trim().split(/\s+/);
      let candidate = tokens[tokens.length - 1] ?? '';
      // Preserve filenames with spaces if no CLI options start with '-'
      if (!m[1].trim().startsWith('-')) {
        candidate = m[1].trim();
      }
      const name = extractFilename(candidate);
      if (name) found.add(name);
    }
    return Array.from(found);
  } catch {
    return [];
  }
}

/**
 * Extracts clean apartment/unit identifiers from `g` and `o` declarations inside an OBJ file.
 */
export async function extractObjGroups(file: File): Promise<string[]> {
  try {
    const slice = file.size > 25 * 1024 * 1024 ? file.slice(0, 25 * 1024 * 1024) : file;
    const text = await slice.text();
    const structuredUnits = new Set<string>();
    const rawGroups = new Set<string>();
    let hasCore = false;

    const lines = text.split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('g ') && !line.startsWith('o ')) continue;
      const tokens = line.slice(2).trim().split(/\s+/).filter(Boolean);
      for (const tok of tokens) {
        const lower = tok.toLowerCase();
        if (
          lower === 'default' ||
          lower.startsWith('mesh') ||
          lower.startsWith('shared_') ||
          /_s_roof\b|\broof\b|\bceiling\b/.test(lower)
        ) {
          continue;
        }
        if (lower.includes('core') || /^(stair_body|flight|landing)/.test(lower)) {
          hasCore = true;
          continue;
        }
        if (lower === 'apt_bathroom' || lower === 'apt_kitchen') {
          structuredUnits.add('apt1');
          continue;
        }
        const aptExact = lower.match(/^(apt\d+d?)$/);
        if (aptExact) {
          structuredUnits.add(aptExact[1]);
          continue;
        }
        const aptPref = lower.match(/^(apt\d+d?)_/);
        if (aptPref) {
          structuredUnits.add(aptPref[1]);
          continue;
        }
        rawGroups.add(tok);
      }
    }

    if (structuredUnits.size > 0) {
      const sorted = Array.from(structuredUnits).sort((a, b) =>
        a.localeCompare(b, 'en', { numeric: true })
      );
      if (hasCore) sorted.push('core');
      return sorted;
    }

    const fallback = Array.from(rawGroups);
    if (hasCore) fallback.push('core');
    return fallback;
  } catch {
    return [];
  }
}

/**
 * Parses a folder or multi-file selection and maps files into OBJ/MTL, HTML, cover image, and textures.
 */
export async function parseFolderOrFiles(fileList: FileList | File[]): Promise<ParsedFolderAssets> {
  const files = Array.from(fileList);
  let objFile: File | undefined;
  let mtlFile: File | undefined;
  let htmlFile: File | undefined;
  let thumbnailFile: File | undefined;
  const imageCandidates: File[] = [];

  for (const f of files) {
    const ext = getExtension(f.name);
    if (ext === '.obj' && !objFile) {
      objFile = f;
    } else if (ext === '.mtl' && !mtlFile) {
      mtlFile = f;
    } else if ((ext === '.html' || ext === '.htm') && !htmlFile) {
      if (f.name.toLowerCase() === 'index.html' || !htmlFile) {
        htmlFile = f;
      }
    } else if (IMAGE_EXTS.includes(ext)) {
      imageCandidates.push(f);
    }
  }

  const expectedTextures = mtlFile ? await extractMtlTextures(mtlFile) : [];
  const expectedLower = new Set(expectedTextures.map((n) => n.toLowerCase()));

  // Pick a cover thumbnail only from non-MTL images first so material textures are never hijacked
  if (imageCandidates.length > 0) {
    const nonTextureImages = imageCandidates.filter(
      (f) => !expectedLower.has(f.name.toLowerCase())
    );
    const pool = nonTextureImages.length > 0 ? nonTextureImages : imageCandidates;
    const explicitCover = pool.find((f) =>
      /thumb|cover|preview|render|plan|صورة|غلاف/i.test(f.name)
    );
    if (explicitCover) {
      thumbnailFile = explicitCover;
    } else if (nonTextureImages.length > 0) {
      thumbnailFile = nonTextureImages[0];
    }
  }

  // Always preserve every texture image in textureFiles (and anything referenced in MTL)
  const textureFiles = files.filter((f) => {
    const ext = getExtension(f.name);
    if (!TEXTURE_EXTS.includes(ext)) return false;
    if (expectedLower.has(f.name.toLowerCase())) return true;
    return f !== thumbnailFile;
  });

  const detectedGroups = objFile ? await extractObjGroups(objFile) : [];

  let suggestedType: PlanViewerType | null = null;
  if (objFile) suggestedType = 'obj';
  else if (htmlFile) suggestedType = 'html';

  let suggestedName = '';
  const firstRel = (files[0] as File & { webkitRelativePath?: string })?.webkitRelativePath;
  if (firstRel && firstRel.includes('/')) {
    suggestedName = firstRel.split('/')[0];
  } else if (objFile) {
    suggestedName = stripExtension(objFile.name);
  } else if (htmlFile) {
    suggestedName = stripExtension(htmlFile.name);
  }

  return {
    suggestedType,
    suggestedName,
    objFile,
    mtlFile,
    htmlFile,
    thumbnailFile,
    textureFiles,
    detectedGroups,
    expectedTextures,
  };
}

/**
 * Parses comma/newline separated apartment IDs like "apt1, apt1d, apt2, apt2d, apt3, apt4"
 * into structured ApartmentUnit items while preserving existing labels/details if present.
 */
export function parseApartmentsInput(
  input: string,
  existing: ApartmentUnit[] = []
): ApartmentUnit[] {
  const map = new Map(existing.map((u) => [u.id.toLowerCase(), u]));
  const tokens = input
    .split(/[\n,،;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const result: ApartmentUnit[] = [];

  for (const id of tokens) {
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const prev = map.get(key);
    if (prev) {
      result.push({ ...prev, id });
    } else {
      result.push({
        id,
        label: formatApartmentArabicLabel(id),
        status: 'available',
      });
    }
  }
  return result;
}

export function formatApartmentArabicLabel(id: string): string {
  const lower = id.toLowerCase();
  if (lower === 'core' || lower === 'common_core') {
    return 'النواة والدرج';
  }
  const match = id.match(/^apt(\d+)(d)?$/i);
  if (match) {
    const num = match[1];
    const isDuplex = Boolean(match[2]);
    return isDuplex ? `شقة ${num}D` : `شقة ${num}`;
  }
  return id;
}

async function readEntryFiles(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    return new Promise((resolve) => {
      (entry as FileSystemFileEntry).file(
        (file) => resolve([file]),
        () => resolve([])
      );
    });
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const entries = await new Promise<FileSystemEntry[]>((resolve) => {
      const all: FileSystemEntry[] = [];
      const readNext = () => {
        reader.readEntries(
          (batch) => {
            if (!batch || batch.length === 0) {
              resolve(all);
            } else {
              all.push(...batch);
              readNext();
            }
          },
          () => resolve(all)
        );
      };
      readNext();
    });
    const nested = await Promise.all(entries.map(readEntryFiles));
    return nested.flat();
  }
  return [];
}

/**
 * Extracts all files from a drop DataTransfer, including recursively traversing dropped folders.
 */
export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer
): Promise<File[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));

  if (entries.length > 0) {
    const collected = await Promise.all(entries.map(readEntryFiles));
    const flat = collected.flat();
    if (flat.length > 0) return flat;
  }

  return Array.from(dataTransfer.files ?? []);
}
