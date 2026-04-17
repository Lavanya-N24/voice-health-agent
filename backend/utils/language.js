const SUPPORTED = ["kn", "hi", "ta", "en"];

export function normalizeLanguageCode(input) {
  const raw = String(input || "").trim().toLowerCase();
  if (!raw) return "en";
  if (SUPPORTED.includes(raw)) return raw;
  if (raw.startsWith("kn")) return "kn";
  if (raw.startsWith("hi")) return "hi";
  if (raw.startsWith("ta")) return "ta";
  if (raw.startsWith("en")) return "en";
  return "en";
}

