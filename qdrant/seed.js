import dotenv from "dotenv";
import { randomUUID } from "node:crypto";
import { getQdrantClient, collections } from "../backend/services/qdrant.js";
import { embedText, EMBEDDING_SIZE } from "../backend/utils/embedding.js";

dotenv.config();

const KB_ENTRIES = [
  {
    title: "Fever + headache",
    text: "Common causes include viral infections, dehydration, or flu. Seek care if high fever persists > 2 days, severe headache, neck stiffness, or confusion.",
    tags: ["fever", "headache"],
  },
  {
    title: "Cough + sore throat",
    text: "Often viral. Hydration and rest may help. Seek clinic if breathing trouble, chest pain, or symptoms > 1 week.",
    tags: ["cough", "throat"],
  },
  {
    title: "Diarrhea",
    text: "Oral rehydration is important. Seek care for blood in stool, severe dehydration, or persistent symptoms.",
    tags: ["diarrhea"],
  },
];

async function main() {
  const client = getQdrantClient();
  const { kb } = collections();

  const points = KB_ENTRIES.map((e) => ({
    id: randomUUID(),
    vector: embedText(`${e.title}\n${e.text}`, EMBEDDING_SIZE),
    payload: e,
  }));

  await client.upsert(kb, { points });
  console.log(`✅ Seeded ${points.length} KB entries into ${kb}`);
}

main().catch((err) => {
  console.error("❌ Qdrant seed failed:", err?.message || err);
  process.exitCode = 1;
});

