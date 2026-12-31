/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Client-safe copy of the gate labels. The authoritative list lives in
 * src/lib/integrity.ts (server only, because it touches the database); this map
 * exists so the client component can render a friendly label without importing
 * server code into the browser bundle.
 */
export const KNOWN_GATE_LABELS: Record<string, string> = {
  neural_super_resolution: "Neural super-resolution (Real-ESRGAN)",
  deepfilternet_audio: "DeepFilterNet / RNNoise audio isolation",
  birdnet_species: "BirdNET species identification",
  whisper_transcription: "Whisper live transcription",
  speciesnet_taxa: "SpeciesNet 2000+ taxa classifier",
  marine_ai: "Deep-ocean / marine AI",
  face_attributes: "Face attribute model (age, gender, eye colour)",
  biometric_identity: "Biometric identity matching (ArcFace embeddings)",
  forensic_pose: "Forensic pose/action model (MediaPipe)",
  multilingual_translation: "MarianMT / NLLB live translation",
  vector_rule_engine: "pgvector rule index (>1M rules)",
};
