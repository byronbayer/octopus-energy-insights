
export type TimeFrame = '24h' | '7d' | '30d' | 'custom';

export interface ConsumptionPoint {
  startAt: string;
  endAt: string;
  value: number; // in kWh
  cost?: number; // in pence
  unitRate?: number; // in p/kWh
}

export interface EnergyInsight {
  summary: string;
  recommendations: string[];
  trend: 'up' | 'down' | 'stable';
  estimatedSavings: string;
}

export interface OctopusCredentials {
  apiKey: string;
  accountNumber?: string;
}

export interface SupplyPoint {
  id: string; // mpan or mprn
  type: 'electricity' | 'gas';
  address: string;
  propertyId: string;
  agreements: Array<{
    validFrom: string;
    validTo?: string | null;
    tariff: {
      productCode: string;
      tariffCode: string;
    }
  }>;
  meters: Array<{
    serialNumber: string;
  }>;
}

export interface OctopusAccount {
  number: string;
  properties: Array<{
    id: string;
    address: string;
    electricityMeterPoints: Array<{
      mpan: string;
      agreements: Array<{
        validFrom: string;
        validTo?: string | null;
        tariff: {
          productCode: string;
          tariffCode: string;
        }
      }>;
      meters: Array<{
        serialNumber: string;
      }>;
    }>;
    gasMeterPoints: Array<{
      mprn: string;
      agreements: Array<{
        validFrom: string;
        validTo?: string | null;
        tariff: {
          productCode: string;
          tariffCode: string;
        }
      }>;
      meters: Array<{
        serialNumber: string;
      }>;
    }>;
  }>;
}

export interface ChartData {
  time: string;
  fullDate: string;
  consumption: number;
  cost: number;
  unitRate: number;
}
