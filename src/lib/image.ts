import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { storage } from './firebase';

const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function validateImageFile(file: File): string | null {
  if (!ALLOWED_TYPES.includes(file.type)) {
    return 'Choose a PNG, JPEG, or WebP image.';
  }
  if (file.size > 6 * 1024 * 1024) {
    return 'Please choose an image under 6 MB.';
  }
  return null;
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Downscales and compresses an image so it is fast for Gemini analysis and safe
 * as a fallback payload when Firebase Cloud Storage bucket is not yet provisioned.
 */
export async function compressImageDataUrl(
  dataUrl: string,
  maxDimension = 960,
  quality = 0.78
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const out = canvas.toDataURL('image/jpeg', quality);
      resolve(out.length < dataUrl.length ? out : dataUrl);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);/);
  const mime = mimeMatch?.[1] || 'image/jpeg';
  const bytes = atob(base64);
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    arr[i] = bytes.charCodeAt(i);
  }
  return new Blob([arr], { type: mime });
}

/**
 * Uploads the image to Firebase Storage when available, falling back to a compressed
 * inline data URL if Storage billing/bucket is not yet provisioned on the project.
 */
export async function persistImage(
  dataUrl: string,
  userId: string,
  folder: 'posts' | 'cases' | 'adoptions'
): Promise<{ url: string; storedInCloud: boolean }> {
  const compressed = await compressImageDataUrl(dataUrl);
  if (!storage) {
    return { url: compressed, storedInCloud: false };
  }

  try {
    const blob = dataUrlToBlob(compressed);
    const path = `uploads/${userId}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const storageRef = ref(storage, path);
    await Promise.race([
      uploadBytes(storageRef, blob, { contentType: blob.type }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Storage upload timeout')), 6000)
      ),
    ]);
    const url = await getDownloadURL(storageRef);
    return { url, storedInCloud: true };
  } catch {
    // Cloud Storage bucket requires Blaze billing; fallback keeps Firestore document under 1 MiB.
    const compact = await compressImageDataUrl(compressed, 720, 0.68);
    return { url: compact, storedInCloud: false };
  }
}
