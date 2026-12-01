import { GoogleGenAI, Type } from '@google/genai';
import { summarise } from '../domain/slots';
import type { EnergyInsight, EnergyType, PricedSlot } from '../domain/types';

const GEMINI_MODEL = 'gemini-3-flash-preview';

const apiKey: string | undefined = import.meta.env.GEMINI_API_KEY || undefined;
let client: GoogleGenAI | null = null;

export const isGeminiConfigured = (): boolean => Boolean(apiKey);

const getClient = (): GoogleGenAI => {
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not set. Add it to .env.local and restart the dev server.');
  }
  client ??= new GoogleGenAI({ apiKey });
  return client;
};

export interface InsightRequest {
  slots: PricedSlot[];
  energyType: EnergyType;
  /** Human-readable period, e.g. "latest 7 days (24 Nov to 30 Nov)". */
  periodLabel: string;
}

/** Half-hourly detail for up to a day of data, daily totals for anything longer, to keep the prompt small. */
export const describeSlots = (slots: PricedSlot[]): string => {
  if (slots.length <= 48) {
    return slots
      .map(s => {
        const time = new Date(s.startAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        const rate = s.unitRate === null ? 'unknown rate' : `${s.unitRate.toFixed(2)}p`;
        return `${time}: ${s.kwh.toFixed(3)}kWh @ ${rate}`;
      })
      .join('\n');
  }

  const daily = new Map<string, { kwh: number; cost: number }>();
  for (const s of slots) {
    const day = new Date(s.startAt).toLocaleDateString('en-GB');
    const totals = daily.get(day) ?? { kwh: 0, cost: 0 };
    totals.kwh += s.kwh;
    totals.cost += s.cost;
    daily.set(day, totals);
  }
  return [...daily]
    .map(([day, t]) => `${day}: ${t.kwh.toFixed(2)}kWh, Spend: £${(t.cost / 100).toFixed(2)}`)
    .join('\n');
};

export const analyzeConsumption = async ({ slots, energyType, periodLabel }: InsightRequest): Promise<EnergyInsight> => {
  const summary = summarise(slots);

  const prompt = `
    Analyze the ${energyType} consumption and cost patterns for a UK household over the ${periodLabel}.

    Overall Stats:
    - Total Consumption: ${summary.totalKwh.toFixed(2)} kWh
    - Total Spend (unit rates only, no standing charge): £${(summary.totalCost / 100).toFixed(2)}
    - Average Unit Rate: ${summary.averageRate.toFixed(2)} p/kWh
    - Highest 30-min usage: ${summary.peakKwh.toFixed(2)} kWh

    Data Points:
    ${describeSlots(slots)}

    Role: You are an expert energy efficiency analyst.
    Task:
    1. Provide a concise summary of their spending habits during this period.
    2. Give 3 specific, actionable recommendations to reduce their bill.
    3. Identify if their trend is 'up', 'down', or 'stable' compared to typical household patterns for this length of time.
    4. Estimate potential monthly savings in GBP if they implement your top recommendation.
  `;

  const response = await getClient().models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
          trend: { type: Type.STRING, enum: ['up', 'down', 'stable'] },
          estimatedSavings: { type: Type.STRING },
        },
        required: ['summary', 'recommendations', 'trend', 'estimatedSavings'],
      },
    },
  });

  return JSON.parse(response.text?.trim() || '{}') as EnergyInsight;
};
