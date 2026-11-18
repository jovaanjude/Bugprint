/** Capsule storage format: JSON, gzip, base64, split into chunks under Firestore's 1 MiB document limit. */
import type { Capsule } from './capsule';

export const CHUNK_CHARS = 900_000;

async function gzipBase64(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function gunzipBase64(b64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export async function capsuleToChunks(capsule: Capsule): Promise<string[]> {
  const data = await gzipBase64(JSON.stringify(capsule));
  const chunks: string[] = [];
  for (let i = 0; i < data.length; i += CHUNK_CHARS) chunks.push(data.slice(i, i + CHUNK_CHARS));
  return chunks.length ? chunks : [''];
}

export async function chunksToJson(chunks: string[]): Promise<unknown> {
  return JSON.parse(await gunzipBase64(chunks.join('')));
}
