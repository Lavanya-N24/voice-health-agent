import { QdrantClient } from "@qdrant/js-client-rest";
import { embedText, EMBEDDING_SIZE } from "../utils/embedding.js";

// Comprehensive in-memory medical knowledge base
const RAW_KB = [
  { title: "Fever + headache", text: "Common causes: viral infections, dehydration, flu, dengue. Seek care if high fever persists >2 days, severe headache, neck stiffness, rash, or confusion. Avoid aspirin for children." },
  { title: "Dengue fever", text: "Symptoms: high fever, severe headache, eye pain, joint/muscle pain, rash. Do NOT take aspirin or ibuprofen. Drink plenty of fluids. Seek hospital immediately if bleeding or platelet count drops." },
  { title: "Malaria", text: "Symptoms: recurring fever with chills, sweating, headache, vomiting. Common in monsoon season. Seek clinic immediately for blood test. Do not delay treatment." },
  { title: "Cough + sore throat", text: "Often viral (cold, flu). Rest and hydration help. Seek clinic if breathing trouble, chest pain, high fever, or symptoms persist >1 week. Honey and warm water may soothe throat." },
  { title: "Chest pain + breathing difficulty", text: "EMERGENCY: Chest pain with left arm pain, sweating, or breathlessness may be a heart attack. Call 108 immediately. Do not eat or drink. Sit or lie still. This is life-threatening." },
  { title: "Stomach pain + vomiting", text: "Common causes: food poisoning, gastritis, appendicitis. Drink ORS (1L water + 6 tsp sugar + 0.5 tsp salt). Eat bland food. Seek emergency if severe pain, blood in vomit, or pain in lower right abdomen." },
  { title: "Diarrhea + dehydration", text: "Oral rehydration is critical: ORS solution or homemade (1L water, 6 tsp sugar, 0.5 tsp salt). Avoid dairy and fried foods. Seek care for blood in stool, severe weakness, or symptoms >3 days." },
  { title: "Diabetes symptoms", text: "Signs: excessive thirst, frequent urination, blurred vision, fatigue, slow healing wounds. Monitor blood sugar. Take prescribed medication. Seek clinic if sugar >250 mg/dL or feeling faint." },
  { title: "High blood pressure (hypertension)", text: "Symptoms: headache, dizziness, blurred vision, nosebleed. Take prescribed medication daily. Reduce salt intake. Seek emergency if BP >180/120 or severe headache with vision changes." },
  { title: "Skin rash + allergy", text: "Common causes: heat rash, contact allergy, insect bite, viral infection. Apply calamine lotion for itch. Seek clinic if rash spreads, blisters form, or accompanied by fever or breathing trouble." },
  { title: "Eye pain + redness", text: "Common causes: conjunctivitis (pink eye), dust, allergy. Do not rub eyes. Use clean water to rinse. Seek clinic if vision blurry, severe pain, or discharge with fever. Avoid sharing towels." },
  { title: "Pregnancy related symptoms", text: "Common discomforts: nausea, backache, swelling. Seek emergency for heavy bleeding, severe abdominal pain, no fetal movement, or fits. Attend all antenatal check-ups. Take folic acid and iron as prescribed." },
  { title: "Child fever + cold", text: "For children: give paracetamol (not aspirin), keep hydrated, sponge with lukewarm water for high fever. Seek emergency if fever >104F, fits/seizures, difficulty breathing, or child won't wake up." },
  { title: "Back pain + joint pain", text: "Common in adults. Rest, gentle stretching, and warm compress help. Avoid heavy lifting. Seek clinic if pain persists >2 weeks, radiates to legs, or is accompanied by numbness or weakness." },
  { title: "Snake bite + poisoning", text: "EMERGENCY: Keep patient still and calm. Immobilize the bitten limb. Do NOT cut, suck, or apply tourniquet. Go to nearest hospital with anti-venom IMMEDIATELY. Call 108 now." },
];

// Pre-build embedded vectors for the KB at module load time
const inMemoryStore = {
  medical_kb: RAW_KB.map((e) => ({
    vector: embedText(`${e.title}\n${e.text}`, EMBEDDING_SIZE),
    payload: e,
  })),
  user_memory: [],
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

// Singleton: once a client is chosen, reuse it for the process lifetime.
let _client = null;

export function getQdrantClient() {
  if (_client) return _client;

  // If explicitly forced to local mock (e.g. cloud is down), skip cloud entirely.
  if (process.env.QDRANT_USE_LOCAL === "true") {
    console.log("ℹ️  QDRANT_USE_LOCAL=true — using rich in-memory medical KB");
    _client = new MockQdrantClient();
    return _client;
  }

  const url = process.env.QDRANT_URL;
  if (!url) {
    console.log("⚠️ No QDRANT_URL — using local in-memory mock");
    _client = new MockQdrantClient();
    return _client;
  }

  const apiKey = process.env.QDRANT_API_KEY;
  _client = new QdrantClient({ url, apiKey, checkCompatibility: false });
  console.log("✅ Qdrant client pointed at cloud:", url);
  return _client;
}

// Call this to force fallback to the in-memory mock (e.g. after detecting cloud is unavailable).
export function useLocalMock() {
  _client = new MockQdrantClient();
  console.warn("⚠️ Switched to local in-memory Qdrant mock");
}

export function collections() {
  return {
    kb: process.env.QDRANT_COLLECTION_KB || "medical_kb",
    memory: process.env.QDRANT_COLLECTION_MEMORY || "user_memory",
  };
}

