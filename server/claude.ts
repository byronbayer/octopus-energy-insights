import { createHash } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { summarise, totalSpend } from '../src/domain/slots';
import type { EnergyInsight, EnergyType, PricedSlot } from '../src/domain/types';

const CLAUDE_MODEL = 'claude-opus-5-5';

/** The shape Claude must answer in. Structured outputs guarantee the reply matches it. */
const INSIGHT_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    recommendations: { type: 'array', items: { type: 'string' } },
    trend: { type: 'string', enum: ['up', 'down', 'stable'] },
    estimatedSavings: { type: 'string' },
  },
  required: ['summary', 'recommendations', 'trend', 'estimatedSavings'],
  additionalProperties: false,
};

const clients = new Map<string, Anthropic>();

const getClient = (apiKey: string): Anthropic => {
  if (!apiKey) throw new Error('No Anthropic API key is set. Add one in Settings.');
  let client = clients.get(apiKey);
  if (!client) {
    client = new Anthropic({ apiKey });
    clients.set(apiKey, client);
  }
  return client;
};

export interface InsightRequest {
  slots: PricedSlot[];
  energyType: EnergyType;
  /** Human-readable period, e.g. "latest 7 days (24 Nov to 30 Nov)". */
  periodLabel: string;
  /** Some usage was shared evenly between meter readings weeks apart (see EnergyData.fromMeterReads). */
  fromMeterReads?: boolean;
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
    totals.cost += s.cost + (s.standingCharge ?? 0);
    daily.set(day, totals);
  }
  return [...daily]
    .map(([day, t]) => `${day}: ${t.kwh.toFixed(2)}kWh, Spend: £${(t.cost / 100).toFixed(2)}`)
    .join('\n');
};

const SYSTEM_PROMPT = 'You are an expert energy efficiency analyst advising a UK household.';

/**
 * Identifies an answer: the model and everything sent to it. The same key means Claude would be asked
 * exactly the same question, so a stored answer can be reused.
 */
export const insightCacheKey = (prompt: string): string =>
  createHash('sha256').update(`${CLAUDE_MODEL}\n${SYSTEM_PROMPT}\n${prompt}`).digest('hex');

/** The question sent to Claude for these readings. */
export const buildInsightPrompt = ({ slots, energyType, periodLabel, fromMeterReads }: InsightRequest): string => {
  const summary = summarise(slots);

  // Spread usage has no real peak, and its daily figures are flat between readings. Other prompts
  // are left exactly as they were, so their stored answers still match.
  const shapeLine = fromMeterReads
    ? `- The meter doesn't send half-hourly readings. Usage comes from meter readings taken a few weeks apart, shared evenly over the days between them, so the totals are accurate but day-to-day changes within each gap are not known. Don't draw conclusions from the daily pattern or from time of day.`
    : `- Highest 30-min usage: ${summary.peakKwh.toFixed(2)} kWh`;

  let evLine = '';
  if (summary.evKwh) {
    evLine = `\n    - Of the total, ${summary.evKwh.toFixed(2)} kWh was electric car charging (measured by the charger)`;
    if (summary.includedKwh) {
      evLine += `, and ${summary.includedKwh.toFixed(2)} kWh of that is paid for by a fixed monthly EV subscription, so it is not in the spend above`;
    }
  }

  return `
    Analyze the ${energyType} consumption and cost patterns for a UK household over the ${periodLabel}.

    Overall Stats:
    - Total Consumption: ${summary.totalKwh.toFixed(2)} kWh
    ${
      summary.standingCharge
        ? `- Total Spend: £${(totalSpend(summary) / 100).toFixed(2)}, of which £${(summary.standingCharge / 100).toFixed(2)} is standing charges (a fixed daily charge that using less doesn't reduce)`
        : `- Total Spend (unit rates only, no standing charge): £${(summary.totalCost / 100).toFixed(2)}`
    }
    - Average Unit Rate: ${summary.averageRate.toFixed(2)} p/kWh
    ${shapeLine}${evLine}

    Data Points:
    ${describeSlots(slots)}

    Task:
    1. Provide a concise summary of their spending habits during this period.
    2. Give 3 specific, actionable recommendations to reduce their bill.
    3. Identify if their trend is 'up', 'down', or 'stable' compared to typical household patterns for this length of time.
    4. Estimate potential monthly savings in GBP if they implement your top recommendation.
  `;
};

/** Asks Claude to analyse `prompt` (from buildInsightPrompt). */
export const analyzeConsumption = async (apiKey: string, prompt: string): Promise<EnergyInsight> => {
  const response = await getClient(apiKey).beta.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    // If Claude declines, the API retries once on a fallback model it picks, in the same call.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: prompt }],
    output_config: { format: { type: 'json_schema', schema: INSIGHT_SCHEMA } },
  });

  if (response.stop_reason === 'refusal') throw new Error('Claude declined to analyse this data.');
  if (response.stop_reason === 'max_tokens') throw new Error("Claude's answer was cut off. Try a shorter period.");

  const text = response.content.find(block => block.type === 'text')?.text;
  if (!text) throw new Error('Claude returned no answer.');
  return JSON.parse(text) as EnergyInsight;
};
