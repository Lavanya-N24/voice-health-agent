import { QdrantClient } from "@qdrant/js-client-rest";

// Local in-memory fallback if Qdrant is not configured
const inMemoryStore = {
  medical_kb: [
      { vector: Array(1536).fill(0.01), payload: { title: "Fever + headache", text: "Common causes include viral infections, dehydration, or flu. Seek care if high fever persists > 2 days, severe headache, neck stiffness, or confusion." } },
      { vector: Array(1536).fill(0.02), payload: { title: "Cough + sore throat", text: "Often viral. Hydration and rest may help. Seek clinic if breathing trouble, chest pain, or symptoms > 1 week." } },
      { vector: Array(1536).fill(0.03), payload: { title: "Diarrhea", text: "Oral rehydration is important. Seek care for blood in stool, severe dehydration, or persistent symptoms." } }
  ], // Simple mocked knowledge base
  user_memory: []
};

// Cosine similarity for local mock
function cosineSim(A, B) {
  let dotProduct = 0, mA = 0, mB = 0;
  for(let i = 0; i < A.length; i++){
    dotProduct += (A[i] * B[i]);
    mA += (A[i]*A[i]);
    mB += (B[i]*B[i]);
  }
  return dotProduct / (Math.sqrt(mA) * Math.sqrt(mB) || 1);
}

class MockQdrantClient {
  async search(collectionName, { vector, limit }) {
    const points = inMemoryStore[collectionName] || [];
    const scored = points.map(p => ({ ...p, score: cosineSim(p.vector, vector) }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }
  
  async scroll(collectionName, { filter, limit }) {
    const points = inMemoryStore[collectionName] || [];
    let matched = points;
    if (filter?.must) {
      for (const cond of filter.must) {
        if (cond.match?.value) {
           matched = matched.filter(p => p.payload[cond.key] === cond.match.value);
        }
      }
    }
    return { points: matched.slice(0, limit) };
  }
  
  async upsert(collectionName, { points }) {
    if (!inMemoryStore[collectionName]) inMemoryStore[collectionName] = [];
    inMemoryStore[collectionName].push(...points);
  }
  
  async getCollection(name) {
    if (!inMemoryStore[name]) throw new Error("Not found");
  }
  
  async createCollection(name) {
    inMemoryStore[name] = [];
  }
}

export function getQdrantClient() {
  const url = process.env.QDRANT_URL;
  if (!url) {
    console.log("⚠️ Using local in-memory mock for Qdrant (No QDRANT_URL provided)");
    return new MockQdrantClient();
  }
  const apiKey = process.env.QDRANT_API_KEY;
  return new QdrantClient({ url, apiKey });
}

export function collections() {
  return {
    kb: process.env.QDRANT_COLLECTION_KB || "medical_kb",
    memory: process.env.QDRANT_COLLECTION_MEMORY || "user_memory",
  };
}

