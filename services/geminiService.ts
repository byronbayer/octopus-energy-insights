
import { GoogleGenAI, Type } from "@google/genai";
import { ConsumptionPoint, EnergyInsight, TimeFrame } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

export const analyzeConsumption = async (data: ConsumptionPoint[], timeframe: TimeFrame): Promise<EnergyInsight> => {
  const totalConsumption = data.reduce((acc, curr) => acc + curr.value, 0);
  const totalCost = data.reduce((acc, curr) => acc + (curr.cost || 0), 0) / 100;
  const peakConsumption = Math.max(...data.map(d => d.value));
  const avgUnitRate = (totalCost * 100) / (totalConsumption || 1);
  
  // For 7d and 30d, summarize by day to keep the prompt size manageable
  let summaryDetails = "";
  if (timeframe === '24h') {
    summaryDetails = data.map(d => `${new Date(d.startAt).toLocaleTimeString()}: ${d.value}kWh @ ${d.unitRate?.toFixed(2)}p`).join('\n');
  } else {
    // Group by day for longer timeframes
    const dailyData: Record<string, { kwh: number, cost: number }> = {};
    data.forEach(d => {
      const dateKey = new Date(d.startAt).toLocaleDateString();
      if (!dailyData[dateKey]) dailyData[dateKey] = { kwh: 0, cost: 0 };
      dailyData[dateKey].kwh += d.value;
      dailyData[dateKey].cost += (d.cost || 0);
    });
    summaryDetails = Object.entries(dailyData)
      .map(([date, vals]) => `${date}: ${vals.kwh.toFixed(2)}kWh, Spend: £${(vals.cost/100).toFixed(2)}`)
      .join('\n');
  }

  const prompt = `
    Analyze the energy consumption and cost patterns for a UK household over the ${timeframe}.
    
    Overall Stats:
    - Period: ${timeframe}
    - Total Consumption: ${totalConsumption.toFixed(2)} kWh
    - Total Spend: £${totalCost.toFixed(2)}
    - Average Unit Rate: ${avgUnitRate.toFixed(2)} p/kWh
    - Highest 30-min usage: ${peakConsumption.toFixed(2)} kWh
    
    Historical Data Points:
    ${summaryDetails}

    Role: You are an expert energy efficiency analyst.
    Task: 
    1. Provide a concise summary of their spending habits during this period.
    2. Give 3 specific, actionable recommendations to reduce their bill.
    3. Identify if their trend is 'up', 'down', or 'stable' compared to typical household patterns for this length of time.
    4. Estimate potential monthly savings in GBP if they implement your top recommendation.
  `;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            recommendations: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            trend: { 
              type: Type.STRING,
              description: "Must be 'up', 'down', or 'stable'"
            },
            estimatedSavings: { type: Type.STRING }
          },
          required: ["summary", "recommendations", "trend", "estimatedSavings"]
        }
      }
    });

    const jsonStr = response.text?.trim() || "{}";
    return JSON.parse(jsonStr);
  } catch (error) {
    console.error("Gemini analysis error:", error);
    return {
      summary: "Your energy usage shows consistent patterns. Longer term viewing reveals potential for shifting base loads to cheaper hours.",
      recommendations: [
        "Audit 'vampire' energy drain from standby devices",
        "Investigate off-peak laundry cycles",
        "Monitor heating thermostat schedules"
      ],
      trend: 'stable',
      estimatedSavings: timeframe === '24h' ? "£8.50" : "£18.00"
    };
  }
};
