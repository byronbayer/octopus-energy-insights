
import { OctopusAccount, ConsumptionPoint } from '../types';

const OCTOPUS_API_URL = 'https://api.octopus.energy/v1/graphql/';
const OCTOPUS_REST_URL = 'https://api.octopus.energy/v1';

let cachedToken: string | null = null;
let tokenExpiry: number = 0;

const fetchJWT = async (apiKey: string): Promise<string> => {
  if (cachedToken && Date.now() < tokenExpiry) {
    return cachedToken;
  }

  const cleanKey = apiKey.trim().replace(/[\x00-\x1F\x7F-\x9F\u200B-\u200D\uFEFF]/g, '');
  
  const query = `
    mutation ObtainKrakenToken($input: ObtainJSONWebTokenInput!) {
      obtainKrakenToken(input: $input) {
        token
      }
    }
  `;

  try {
    const response = await fetch(OCTOPUS_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({
        query,
        variables: {
          input: {
            APIKey: cleanKey
          }
        }
      }),
      mode: 'cors'
    });

    const result = await response.json();

    if (result.errors) {
      const messages = result.errors.map((e: any) => e.message).join(', ');
      cachedToken = null;
      throw new Error(`Authentication Failed: ${messages}`);
    }

    const token = result.data?.obtainKrakenToken?.token;
    if (!token) {
      throw new Error('The Octopus API did not return a valid token.');
    }

    cachedToken = token;
    tokenExpiry = Date.now() + 55 * 60 * 1000;

    return token;
  } catch (error: any) {
    cachedToken = null;
    throw error;
  }
};

const getAuthHeaders = (token: string) => ({
  'Authorization': token,
  'Content-Type': 'application/json',
  'Accept': 'application/json',
});

const handleResponse = async (response: Response) => {
  const text = await response.text();
  let result;
  
  try {
    result = JSON.parse(text);
  } catch (e) {
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    throw new Error('Invalid JSON response from Octopus API');
  }

  if (result.errors && result.errors.length > 0) {
    const messages = result.errors.map((e: any) => e.message).join(', ');
    throw new Error(messages);
  }

  return result.data;
};

const fetchViewerAccountNumbers = async (token: string): Promise<string[]> => {
  const query = `query { viewer { accounts { number } } }`;
  const response = await fetch(OCTOPUS_API_URL, {
    method: 'POST',
    headers: getAuthHeaders(token),
    body: JSON.stringify({ query }),
    mode: 'cors'
  });
  const data = await handleResponse(response);
  return (data?.viewer?.accounts || []).map((a: any) => a.number);
};

export const fetchOctopusAccount = async (apiKey: string, accountNumber?: string): Promise<OctopusAccount | null> => {
  try {
    let targetAccountNumber = accountNumber?.trim().toUpperCase();
    
    if (!targetAccountNumber) {
       // Only if we need to discover via GraphQL
       const token = await fetchJWT(apiKey);
       const discoveredNumbers = await fetchViewerAccountNumbers(token);
       if (discoveredNumbers.length === 0) throw new Error('No accounts found.');
       targetAccountNumber = discoveredNumbers[0];
    }

    const auth = btoa(`${apiKey.trim()}:`);
    const endpoint = `${OCTOPUS_REST_URL}/accounts/${targetAccountNumber}/`;
    
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/json'
      }
    });

    if (!response.ok) {
       throw new Error(`HTTP ${response.status}: Failed to fetch account from REST API.`);
    }

    const restData = await response.json();

    // Map REST data to our OctopusAccount type
    const account: OctopusAccount = {
      number: restData.number,
      properties: (restData.properties || []).map((prop: any) => ({
        id: prop.id?.toString(),
        address: [prop.address_line_1, prop.address_line_2, prop.address_line_3, prop.town, prop.postcode].filter(Boolean).join(', '),
        electricityMeterPoints: (prop.electricity_meter_points || []).map((emp: any) => ({
          mpan: emp.mpan,
          agreements: (emp.agreements || []).map((a: any) => ({
            validFrom: a.valid_from,
            validTo: a.valid_to,
            tariff: {
              productCode: a.tariff_code.split('-').slice(2, -1).join('-'), // Extract product code? Actually, tariff code has it. We will just set productCode to null or derive it
              tariffCode: a.tariff_code
            }
          })).sort((a: any, b: any) => new Date(b.validFrom).getTime() - new Date(a.validFrom).getTime()),
          meters: (emp.meters || []).map((m: any) => ({
            serialNumber: m.serial_number
          }))
        })),
        gasMeterPoints: (prop.gas_meter_points || []).map((gmp: any) => ({
          mprn: gmp.mprn,
          agreements: (gmp.agreements || []).map((a: any) => ({
            validFrom: a.valid_from,
            validTo: a.valid_to,
            tariff: {
              productCode: a.tariff_code.split('-').slice(2, -1).join('-'),
              tariffCode: a.tariff_code
            }
          })).sort((a: any, b: any) => new Date(b.validFrom).getTime() - new Date(a.validFrom).getTime()),
          meters: (gmp.meters || []).map((m: any) => ({
            serialNumber: m.serial_number
          }))
        }))
      }))
    };

    return account;
  } catch (error: any) {
    throw error;
  }
};

const consumptionCache = new Map<string, ConsumptionPoint[]>();

export const fetchConsumption = async (
  apiKey: string, 
  pointId: string, 
  serialNumber: string,
  type: 'electricity' | 'gas',
  pageSize: number = 25000,
  periodFrom?: string,
  periodTo?: string
): Promise<ConsumptionPoint[]> => {
  try {
    const cacheKey = `${pointId}-${serialNumber}-${type}-${periodFrom || 'all'}-${periodTo || 'all'}`;
    if (consumptionCache.has(cacheKey)) {
      return consumptionCache.get(cacheKey)!;
    }

    const fuelPath = type === 'electricity' ? 'electricity-meter-points' : 'gas-meter-points';
    let url = `${OCTOPUS_REST_URL}/${fuelPath}/${pointId}/meters/${serialNumber}/consumption/`;

    const auth = btoa(`${apiKey.trim()}:`);
    
    const params = new URLSearchParams();
    if (periodFrom) params.append('period_from', periodFrom);
    if (periodTo) params.append('period_to', periodTo);
    params.append('page_size', pageSize.toString());

    url = `${url}?${params.toString()}`;

    let allResults: any[] = [];
    let hasNext = true;

    while (hasNext && url) {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Authorization': `Basic ${auth}`,
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || `HTTP ${response.status}: Failed to fetch consumption.`);
      }

      const data = await response.json();
      allResults = allResults.concat(data.results || []);

      if (data.next) {
        url = data.next;
      } else {
        hasNext = false;
      }
    }

    const finalResults = allResults.map((reading: any) => ({
      startAt: reading.interval_start,
      endAt: reading.interval_end,
      value: parseFloat(reading.consumption || '0')
    })).sort((a: any, b: any) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
    
    consumptionCache.set(cacheKey, finalResults);
    return finalResults;
    
  } catch (error: any) {
    console.error(`Octopus Consumption Fetch Error (${type}):`, error);
    throw error;
  }
};

const unitRatesCache = new Map<string, Array<{ startAt: string; value: number }>>();

export const fetchUnitRates = async (
  apiKey: string,
  productCode: string,
  tariffCode: string,
  type: 'electricity' | 'gas',
  pageSize: number = 25000,
  periodFrom?: string,
  periodTo?: string
): Promise<Array<{ startAt: string; value: number }>> => {
  try {
    const cacheKey = `${productCode}-${tariffCode}-${type}-${periodFrom || 'all'}-${periodTo || 'all'}`;
    if (unitRatesCache.has(cacheKey)) {
      return unitRatesCache.get(cacheKey)!;
    }

    const rateType = 'standard-unit-rates';
    const fuel = type === 'electricity' ? 'electricity-tariffs' : 'gas-tariffs';
    let url = `${OCTOPUS_REST_URL}/products/${productCode}/${fuel}/${tariffCode}/${rateType}/`;

    // Cap page size to 1500 for unit rates (Octopus API limit per request)
    const effectivePageSize = Math.min(pageSize, 1500);

    const params = new URLSearchParams();
    if (periodFrom) params.append('period_from', periodFrom);
    if (periodTo) params.append('period_to', periodTo);
    params.append('page_size', effectivePageSize.toString());

    url = `${url}?${params.toString()}`;

    let allResults: any[] = [];
    let hasNext = true;

    while (hasNext && url) {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) throw new Error(`HTTP ${response.status}: Failed to fetch unit rates.`);

      const data = await response.json();
      allResults = allResults.concat(data.results || []);

      if (data.next) {
        url = data.next;
      } else {
        hasNext = false;
      }
    }

    const finalRates = allResults.map((r: any) => ({
      startAt: r.valid_from,
      value: r.value_inc_vat
    }));
    
    unitRatesCache.set(cacheKey, finalRates);
    return finalRates;
  } catch (error: any) {
    console.error(`Octopus Unit Rates Fetch Error:`, error);
    return [];
  }
};
