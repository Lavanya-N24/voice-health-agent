import { z } from "zod";

export const TriageLevel = z.enum(["home_care", "visit_clinic", "emergency"]);

export function basicTriage({ redFlags = [], symptomsText = "" }) {
  const text = String(symptomsText || "").toLowerCase();

  const emergencySignals = [
    "chest pain",
    "severe bleeding",
    "unconscious",
    "difficulty breathing",
    "shortness of breath",
    "stroke",
    "seizure",
    "saans",
    "saans lene mein takleef",
    "seene mein dard",
    "edeyalli novu",
    "ushiru",
    "nenchil vali",
    "moochu",
    "swaasa",
    "usiru",
  ];

  const isEmergency =
    redFlags.length > 0 || emergencySignals.some((s) => text.includes(s));

  if (isEmergency) {
    return {
      level: "emergency",
      rationale:
        "Potential red-flag symptoms detected. Seek emergency care immediately.",
    };
  }

  const clinicSignals = [
    "fever",
    "high fever",
    "vomiting",
    "dehydration",
    "rash",
    "bukhar",
    "jvara",
    "kaichal",
    "sar dard",
    "tale novu",
    "thalai vali",
    "vanti",
    "vaanti",
    "ulti",
    "vomit",
    "hoti novu",
    "vayiru vali",
  ];
  const shouldVisitClinic = clinicSignals.some((s) => text.includes(s));

  return shouldVisitClinic
    ? {
        level: "visit_clinic",
        rationale: "Symptoms suggest an in-person evaluation is appropriate.",
      }
    : {
        level: "home_care",
        rationale: "Symptoms appear mild; home care and monitoring may be enough.",
      };
}

