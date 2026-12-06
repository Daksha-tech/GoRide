/* Booking assistant: turn one sentence into a booking draft.
 * Deterministic parsing first (fast, offline, testable); the optional local
 * small model only rewrites the reply text, never the extracted fields. */

const VEHICLE_WORDS = [
  { vehicle: "Bike", words: ["bike", "motorbike", "motorcycle", "two wheeler", "scooter"] },
  { vehicle: "Auto / E-rickshaw", words: ["auto", "rickshaw", "e rickshaw", "tuk tuk", "three wheeler"] },
  { vehicle: "Car", words: ["car", "taxi", "cab", "four wheeler"] }
];
const PAYMENT_WORDS = [
  { payment: "Cash", words: ["cash", "in hand"] },
  { payment: "Digital", words: ["digital", "online", "wallet", "esewa", "khalti", "qr"] }
];
const INTENTS = [
  { intent: "cancel", words: ["cancel", "cancellation", "abort"] },
  { intent: "status", words: ["status", "where is", "track", "arriving", "eta"] },
  { intent: "fare", words: ["fare", "price", "cost", "how much", "rate"] },
  { intent: "help", words: ["help", "support", "problem", "issue", "refund", "complaint"] },
  { intent: "book", words: ["book", "ride", "pickup", "drop", "going to", "take me", "need a"] }
];

function pick(list, text) {
  for (const entry of list) {
    if (entry.words.some(word => text.includes(word))) return entry;
  }
  return null;
}

/**
 * @param question free text from the rider
 * @param index    place index from lib/places
 * @param now      injected clock (tests)
 */
function parseBooking(question, index, { now = new Date() } = {}) {
  const text = String(question || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9+\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return { intent: "unknown", draft: null, missing: ["question"], reply: "Tell me where you want to go." };

  const intent = pick(INTENTS, text)?.intent || "unknown";
  const vehicle = pick(VEHICLE_WORDS, text)?.vehicle || null;
  const payment = pick(PAYMENT_WORDS, text)?.payment || null;

  // "from X to Y", "pickup at X drop at Y", or "X to Y"
  let pickupText = null;
  let destinationText = null;
  const explicit = /(?:from|pickup at|pick me up at)\s+(.+?)\s+(?:to|and drop(?: at)?|drop at|drop me at)\s+(.+)$/.exec(text);
  const simple = /^(.+?)\s+to\s+(.+)$/.exec(text);
  if (explicit) [, pickupText, destinationText] = explicit;
  else if (simple) [, pickupText, destinationText] = simple;
  else if (intent === "book") {
    const at = /(?:to|reaching|going)\s+(.+)$/.exec(text);
    if (at) destinationText = at[1];
  }

  const pickup = pickupText ? resolve(pickupText) : null;
  const destination = destinationText ? resolve(destinationText) : null;
  const missing = [];
  if (!pickup) missing.push("pickup");
  if (!destination) missing.push("destination");

  const draft = {
    intent,
    pickup: pickup ? { name: pickup.place.name, lat: pickup.place.lat, lng: pickup.place.lng, confidence: pickup.confidence } : null,
    destination: destination ? { name: destination.place.name, lat: destination.place.lat, lng: destination.place.lng, confidence: destination.confidence } : null,
    vehicle: vehicle || "Bike",
    payment: payment || "Cash",
    requestedAt: now.toISOString()
  };

  const reply = missing.length
    ? `I can start that booking once you tell me the ${missing.join(" and ")}.`
    : `Booking a ${draft.vehicle} from ${draft.pickup.name} to ${draft.destination.name}, paying by ${draft.payment}.`;

  return { intent, draft, missing, reply };

  function resolve(fragment) {
    const trimmed = String(fragment || "").trim();
    if (!trimmed) return null;
    const direct = require("./places").resolve(trimmed, index);
    if (direct) return direct;
    // Try the tail of the phrase ("tomorrow morning from the airport")
    const words = trimmed.split(" ");
    for (let start = 0; start < words.length; start += 1) {
      const candidate = require("./places").resolve(words.slice(start).join(" "), index);
      if (candidate) return candidate;
    }
    return null;
  }
}

/** Optional rewrite of the reply by the local model; fields stay deterministic. */
async function replyWithModel(parsed, ask) {
  if (!parsed?.reply) return parsed;
  const text = await ask({
    system: "You are GoRide's booking assistant. Rewrite the given answer in one short friendly sentence. Never invent places, prices or promises.",
    prompt: `Rider said: ${parsed.question || ""}\nDeterministic answer: ${parsed.reply}`
  });
  return text ? { ...parsed, reply: text, replySource: "local_model" } : { ...parsed, replySource: "rules" };
}

module.exports = { VEHICLE_WORDS, PAYMENT_WORDS, INTENTS, parseBooking, replyWithModel };
