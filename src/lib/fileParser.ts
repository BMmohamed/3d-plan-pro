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

/**
 * Extracts unique `g <name>` and `o <name>` group identifiers from an OBJ text payload.
 */
export async function extractObjGroups(file: File): Promise<string[]> {
  try {
    // Read up to 25 MB safely for group discovery
    const slice = file.size > 25 * 1024 * 1024 ? file.slice(0, 25 * 1024 * 1024) : file;
    const text = await slice.text();
    const groups = new Set<string>();
    const lines = text.split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (line.startsWith('g ') || line.startsWith('o ')) {
        const name = line.slice(2).trim().split(/\s+/)[0];
        if (
          name &&
          name.toLowerCase() !== 'default' &&
          name.toLowerCase() !== 'common_core' &&
          !name.startsWith('mesh_')
        ) {
          groups.add(name);
        }
      }
    }
    return Array.from(groups);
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

  // Pick the best thumbnail candidate (prefer explicit cover/thumb names)
  if (imageCandidates.length > 0) {
    const preferred = imageCandidates.find((f) =>
      /thumb|cover|preview|render|plan|صورة|غلاف/i.test(f.name)
    );
    thumbnailFile = preferred ?? imageCandidates[0];
  }

  const textureFiles = files.filter((f) => {
    const ext = getExtension(f.name);
    return TEXTURE_EXTS.includes(ext) && f !== thumbnailFile;
  });

  // Also include thumbnail in textures if MTL might reference all images
  if (thumbnailFile && mtlFile) {
    // Keep separate unless referenced, ThreeViewer URL modifier handles both
  }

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
  const match = id.match(/^apt(\d+)(d)?$/i);
  if (match) {
    const num = match[1];
    const isDuplex = Boolean(match[2]);
    return isDuplex ? `شقة ${num} - دوبلكس` : `شقة ${num}`;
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
