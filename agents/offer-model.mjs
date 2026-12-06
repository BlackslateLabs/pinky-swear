import { eligibleOffers, select } from "./index.ts";
import { formatUnits } from "viem";

const geminiModel = "gemini-3.1-flash-lite";
const groqModel = "openai/gpt-oss-20b";

function gemini(prompt, schema, key) {
  return {
    provider: "gemini",
    model: geminiModel,
    url: `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
    headers: { "x-goog-api-key": key },
    body: {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseJsonSchema: schema,
        maxOutputTokens: 512,
        thinkingConfig: { thinkingLevel: "MINIMAL" },
      },
    },
    answer: (data) => {
      const candidate = data.candidates?.[0];
      if (candidate?.finishReason !== "STOP") return undefined;
      return candidate.content?.parts?.filter((part) => !part.thought)
        .map((part) => part.text ?? "").join("");
    },
  };
}

function groq(prompt, schema, key) {
  return {
    provider: "groq",
    model: groqModel,
    url: "https://api.groq.com/openai/v1/chat/completions",
    headers: { Authorization: `Bearer ${key}` },
    body: {
      model: groqModel,
      messages: [{ role: "user", content: prompt }],
      reasoning_effort: "low",
      max_completion_tokens: 1024,
      response_format: {
        type: "json_schema",
        json_schema: { name: "offer_choice", strict: true, schema },
      },
    },
    answer: (data) => {
      const choice = data.choices?.[0];
      if (choice?.finish_reason !== "stop" || choice.message?.refusal) return undefined;
      return choice.message?.content;
    },
  };
}

async function ask(provider, request, ids) {
  let response;
  try {
    response = await request(provider.url, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", ...provider.headers },
      body: JSON.stringify(provider.body),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { failure: "unreachable", unavailable: true };
  }
  if (!response.ok) {
    const status = response.status;
    return {
      failure: `HTTP ${status}`,
      unavailable: [401, 403, 404, 408, 429].includes(status) || status >= 500,
    };
  }
  try {
    const answer = JSON.parse(provider.answer(await response.json()));
    const rationale = typeof answer?.rationale === "string" && answer.rationale.trim();
    if (
      !ids.includes(answer?.offerId) ||
      !rationale || rationale.length > 400 ||
      Object.keys(answer).length !== 2
    ) return { failure: "invalid decision" };
    return { offerId: answer.offerId, rationale };
  } catch {
    return { failure: "invalid or refused response" };
  }
}

export async function chooseOffer(order, offers, now, heldCost, {
  env = process.env,
  request = fetch,
} = {}) {
  const eligible = eligibleOffers(order, offers, now, heldCost);
  const fallback = select(order, offers, now, heldCost);
  if (eligible.length <= 1) return fallback;

  const ids = eligible.map((offer) => offer.offerId);
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["offerId", "rationale"],
    properties: {
      offerId: { type: "string", enum: ids },
      rationale: { type: "string" },
    },
  };
  const total = BigInt(order.cost) + BigInt(heldCost);
  const pUSD = (amount) => formatUnits(BigInt(amount), 6);
  const options = eligible.map((offer) => ({
    offerId: offer.offerId,
    fee: pUSD(BigInt(offer.totalDue) - BigInt(offer.principal)),
    totalDue: pUSD(offer.totalDue),
    reserve: pUSD(offer.reserve),
    cashAboveReserveAfterBothPayments: pUSD(
      BigInt(order.balance) + BigInt(offer.principal) - BigInt(offer.reserve) - total,
    ),
  }));
  const prompt = [
    "Choose financing for a fixed demo order. All amounts are in whole pUSD, a demo token.",
    "Both inputs are required. The held input still requires lender approval.",
    "Revenue is a fixture received after the purchases. No additional costs are committed.",
    "Weigh the financing fee against the liquidity buffer before revenue arrives.",
    "Use only the offered terms. Give one sentence with the fee/headroom trade-off.",
    JSON.stringify({
      routineCost: pUSD(order.cost),
      heldCost: pUSD(heldCost),
      expectedRevenue: pUSD(order.revenue),
      options,
    }),
  ].join("\n");
  const attempts = [];
  for (const [name, key, provider] of [
    ["gemini", env.GEMINI_API_KEY?.trim(), gemini],
    ["groq", env.GROQ_API_KEY?.trim(), groq],
  ]) {
    if (!key) {
      attempts.push(`${name}: no key`);
      continue;
    }
    const source = provider(prompt, schema, key);
    const result = await ask(source, request, ids);
    if (!result.failure) {
      return { ...result, modelDriven: true, provider: name, model: source.model, attempts };
    }
    attempts.push(`${name}: ${result.failure}`);
    if (!result.unavailable) break;
  }
  return { ...fallback, fallback: attempts.join("; ") };
}
