import dotenv from "dotenv";
import { getQdrantClient, collections } from "../backend/services/qdrant.js";
import { EMBEDDING_SIZE } from "../backend/utils/embedding.js";

dotenv.config();

async function main() {
  const client = getQdrantClient();
  const { kb, memory } = collections();

  const vectorSize = EMBEDDING_SIZE; // placeholder; align with your embedding model later

  const createIfMissing = async (name) => {
    try {
      await client.getCollection(name);
      console.log(`✅ Collection exists: ${name}`);
    } catch (_e) {
      await client.createCollection(name, {
        vectors: { size: vectorSize, distance: "Cosine" },
      });
      console.log(`✅ Collection created: ${name}`);
    }
  };

  await createIfMissing(kb);
  await createIfMissing(memory);
}

main().catch((err) => {
  console.error("❌ Qdrant setup failed:", err?.message || err);
  process.exitCode = 1;
});

