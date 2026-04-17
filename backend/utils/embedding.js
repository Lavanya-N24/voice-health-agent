import { createHash } from "node:crypto";

export const EMBEDDING_SIZE = 1536;

function toUnitFloat(byte) {
  return (byte - 127.5) / 127.5;
}

/**
 * Deterministic, local embedding for scaffolding/demo.
 * Replace with real embeddings (e.g. OpenAI / Cohere / BGE) later.
 */
export function embedText(text, size = EMBEDDING_SIZE) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return Array.from({ length: size }, () => 0);

  const vec = new Array(size).fill(0);

  // Mix multiple hashes to spread signal across dimensions
  for (let i = 0; i < 12; i++) {
    const h = createHash("sha256").update(`${i}:${t}`).digest();
    for (let j = 0; j < h.length; j++) {
      const idx = (i * 131 + j * 17 + h[j]) % size;
      vec[idx] += toUnitFloat(h[j]);
    }
  }

  // L2 normalize
  let norm = 0;
  for (const x of vec) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return vec.map((x) => x / norm);
}

