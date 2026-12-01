
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import DatePicker from 'react-datepicker';
import { fetchOctopusAccount, fetchConsumption, fetchUnitRates } from './api/octopus';
import { analyzeConsumption, isGeminiConfigured } from './api/gemini';
import { OctopusAccount, ConsumptionPoint, EnergyInsight, ChartData, OctopusCredentials, TimeFrame, SupplyPoint } from './types';
import Dashboard from './components/dashboard/Dashboard';
import SetupView from './components/SetupView';
import { Icons } from './ui/icons';

const CREDENTIALS_KEY = 'octopus_insights_creds';

const App: React.FC = () => {
  const [credentials, setCredentials] = useState<OctopusCredentials | null>(null);
  const [timeframe, setTimeframe] = useState<TimeFrame>('24h');
  const [activeEnergyType, setActiveEnergyType] = useState<'electricity' | 'gas'>('electricity');
  const [queriedPoints, setQueriedPoints] = useState<SupplyPoint[]>([]);
  
  // Custom Date States
  const [customMode, setCustomMode] = useState<'month' | 'range'>('month');
  const [selectedMonth, setSelectedMonth] = useState<Date | null>(() => new Date());
  
  const [startDate, setStartDate] = useState<Date | null>(() => {
    const d = new Date();
    d.setDate(1);
    return d;
  });
  const [endDate, setEndDate] = useState<Date | null>(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth() + 1, 0);
  });

  const [account, setAccount] = useState<OctopusAccount | null>(null);
  const [consumption, setConsumption] = useState<ConsumptionPoint[]>([]);
  const [chartData, setChartData] = useState<ChartData[]>([]);
  const [insights, setInsights] = useState<EnergyInsight | null>(null);
  const [loading, setLoading] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem(CREDENTIALS_KEY);
    if (saved) {
      try {
        setCredentials(JSON.parse(saved));
      } catch (e) {
        localStorage.removeItem(CREDENTIALS_KEY);
      }
    }
    setIsInitializing(false);
  }, []);

  // Discover ALL available supply points from the account
  const availablePoints = useMemo(() => {
    if (!account) return [];
    const points: SupplyPoint[] = [];
    account.properties.forEach(prop => {
      // Check Electricity
      prop.electricityMeterPoints.forEach(emp => {
        points.push({
          id: emp.mpan,
          type: 'electricity',
          address: prop.address,
          propertyId: prop.id,
          agreements: emp.agreements || [],
          meters: emp.meters || []
        });
      });
      // Check Gas
      prop.gasMeterPoints.forEach(gmp => {
        points.push({
          id: gmp.mprn,
          type: 'gas',
          address: prop.address,
          propertyId: prop.id,
          agreements: gmp.agreements || [],
          meters: gmp.meters || []
        });
      });
    });
    return points;
  }, [account]);

  const initData = useCallback(async (
    creds: OctopusCredentials, 
    selectedPeriod: TimeFrame,
    typeToUse: 'electricity' | 'gas',
    customStart?: Date | null,
    customEnd?: Date | null
  ) => {
    try {
      setLoading(true);
      setError(null);
      setValidationError(null);
      
      const acc = await fetchOctopusAccount(creds.apiKey, creds.accountNumber);
      if (!acc) throw new Error('Account discovery failed.');
      setAccount(acc);

      const discoveredPoints: SupplyPoint[] = [];
      acc.properties.forEach(prop => {
        prop.electricityMeterPoints.forEach(emp => {
          discoveredPoints.push({
            id: emp.mpan,
            type: 'electricity',
            address: prop.address,
            propertyId: prop.id,
            agreements: emp.agreements || [],
            meters: emp.meters || []
          });
        });
        prop.gasMeterPoints.forEach(gmp => {
          discoveredPoints.push({
            id: gmp.mprn,
            type: 'gas',
            address: prop.address,
            propertyId: prop.id,
            agreements: gmp.agreements || [],
            meters: gmp.meters || []
          });
        });
      });

      let periodFrom: string | undefined;
      let periodTo: string | undefined;
      let pageSize = 48;

      if (selectedPeriod === 'custom' && customStart && customEnd) {
        if (customStart > customEnd) {
          setValidationError("The start date cannot be after the end date.");
          setLoading(false);
          return;
        }

        const start = new Date(customStart);
        start.setHours(0, 0, 0, 0);

        const end = new Date(customEnd);
        end.setHours(23, 59, 59, 999);

        periodFrom = start.toISOString();
        periodTo = end.toISOString();
        pageSize = 25000;
      } else {
        pageSize = selectedPeriod === '24h' ? 48 : selectedPeriod === '7d' ? 336 : 1440;
      }

      let pStart = periodFrom ? new Date(periodFrom).getTime() : 0;
      let pEnd = periodTo ? new Date(periodTo).getTime() : Infinity;

      if (!periodFrom) {
         const now = new Date();
         if (selectedPeriod === '24h') pStart = now.getTime() - 24 * 60 * 60 * 1000;
         else if (selectedPeriod === '7d') pStart = now.getTime() - 7 * 24 * 60 * 60 * 1000;
         else if (selectedPeriod === '30d') pStart = now.getTime() - 30 * 24 * 60 * 60 * 1000;
      }
      
      const allTypePoints = discoveredPoints.filter(p => p.type === typeToUse);
      
      let pointsToUse = allTypePoints.filter(p => {
         return p.agreements.some(a => {
            const vFrom = new Date(a.validFrom).getTime();
            const vTo = a.validTo ? new Date(a.validTo).getTime() : Infinity;
            return vFrom <= pEnd && vTo >= pStart;
         });
      });

      if (pointsToUse.length === 0) {
         pointsToUse = allTypePoints; // fallback
      }

      if (pointsToUse.length === 0) {
        // Fallback or throw
        if (typeToUse === 'gas' && discoveredPoints.some(p => p.type === 'electricity')) {
           setError("No gas data found. Viewing electricity instead.");
           // Re-trigger after setting state if it was a direct call, or just dynamically update
        }
        throw new Error(`No ${typeToUse} meter points found on this account.`);
      }

      setActiveEnergyType(typeToUse);
      setQueriedPoints(pointsToUse);

      // 1. Fetch consumption for ALL meters across applicable points
      const consPromises = pointsToUse.flatMap(point => 
        point.meters.map(meter => 
          fetchConsumption(creds.apiKey, point.id, meter.serialNumber, point.type, pageSize, periodFrom, periodTo)
            .catch(e => {
              console.warn(`Failed to fetch consumption for meter ${meter.serialNumber}`, e);
              return [] as ConsumptionPoint[];
            })
        )
      );
      
      const consResults = await Promise.all(consPromises);
      let combinedConsData = consResults.flat();
      
      // Deduplicate and sort
      combinedConsData = combinedConsData.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
      const uniqueConsMap = new Map<string, ConsumptionPoint>();
      for (const c of combinedConsData) {
        uniqueConsMap.set(c.startAt, c);
      }
      combinedConsData = Array.from(uniqueConsMap.values());

      if (combinedConsData.length === 0) {
        setConsumption([]);
        setChartData([]);
        setInsights(null);
        setError(`No usage data found for ${typeToUse}. Smart meter data typically lags by 24 hours.`);
        setLoading(false);
        return;
      }

      // 2. We need rates to calculate cost. Find the relevant agreements overlapping the fetched consumption timeline.
      const earliestCons = new Date(combinedConsData[0].startAt).getTime();
      const latestCons = new Date(combinedConsData[combinedConsData.length - 1].endAt).getTime();

      const overlappingAgreements = pointsToUse.flatMap(p => p.agreements).filter(a => {
        const vFrom = new Date(a.validFrom).getTime();
        const vTo = a.validTo ? new Date(a.validTo).getTime() : Infinity;
        return vFrom <= latestCons && vTo >= earliestCons;
      });

      // Fetch rates for each overlapping agreement
      const rawRatesArrays = await Promise.all(overlappingAgreements.map(async a => {
        return await fetchUnitRates(creds.apiKey, a.tariff.productCode, a.tariff.tariffCode, typeToUse, pageSize, periodFrom, periodTo)
          .catch(() => [] as Array<{ startAt: string, value: number }>);
      }));
      
      const allRatesData = rawRatesArrays.flat().sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
      
      // If we couldn't fetch rates for some reason, use 0
      const combinedData: ConsumptionPoint[] = combinedConsData.map(c => {
        const cTime = new Date(c.startAt).getTime();
        // match exact rate time
        let matchedRate = allRatesData.find(r => new Date(r.startAt).getTime() === cTime);
        // fallback to nearest rate before consumption interval if exact 30m match fails
        if (!matchedRate) {
           matchedRate = [...allRatesData].reverse().find(r => new Date(r.startAt).getTime() <= cTime);
        }
        
        const unitRate = matchedRate ? matchedRate.value : 0;
        return {
          ...c,
          unitRate,
          cost: c.value * unitRate
        };
      });

      setConsumption(combinedData);

      const transformed: ChartData[] = combinedData.map(d => {
        const date = new Date(d.startAt);
        return {
          time: date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
          fullDate: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
          consumption: Number(d.value),
          cost: Number(d.cost || 0) / 100,
          unitRate: Number(d.unitRate || 0)
        };
      });
      
      setChartData(transformed);
      setLoading(false);

      if (combinedData.length > 0 && isGeminiConfigured()) {
        setLoadingInsights(true);
        try {
          setInsights(await analyzeConsumption(combinedData, selectedPeriod));
        } catch (e) {
          console.error('Gemini analysis error:', e);
          setInsights(null);
        } finally {
          setLoadingInsights(false);
        }
      }
    } catch (err: any) {
      console.error('App Initialization Error:', err);
      setError(err.message || 'Failed to sync with Octopus Energy.');
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (credentials && timeframe !== 'custom') {
      initData(credentials, timeframe, activeEnergyType);
    }
  }, [credentials, timeframe, initData, activeEnergyType]);

  const handleApplyCustomRange = () => {
    if (credentials && startDate && endDate) {
      if (startDate > endDate) {
        setValidationError("Start date must be before end date.");
        return;
      }
      initData(credentials, 'custom', activeEnergyType, startDate, endDate);
    }
  };

  const handlePrevPeriod = () => {
    if (customMode === 'month' && selectedMonth) {
      const newMonth = new Date(selectedMonth.getFullYear(), selectedMonth.getMonth() - 1, 1);
      setSelectedMonth(newMonth);
      const start = new Date(newMonth.getFullYear(), newMonth.getMonth(), 1);
      const end = new Date(newMonth.getFullYear(), newMonth.getMonth() + 1, 0, 23, 59, 59, 999);
      setStartDate(start);
      setEndDate(end);
      if (credentials) initData(credentials, 'custom', activeEnergyType, start, end);
    } else if (customMode === 'range' && startDate && endDate) {
      // Normalize to midnight to avoid time-of-day affecting day difference
      const dStart = new Date(startDate);
      dStart.setHours(0, 0, 0, 0);
      const dEnd = new Date(endDate);
      dEnd.setHours(0, 0, 0, 0);

      const days = Math.round((dEnd.getTime() - dStart.getTime()) / (1000 * 60 * 60 * 24));
      const shiftDays = Math.max(1, days + 1);
      
      const newStart = new Date(startDate);
      newStart.setDate(newStart.getDate() - shiftDays);
      const newEnd = new Date(endDate);
      newEnd.setDate(newEnd.getDate() - shiftDays);

      setStartDate(newStart);
      setEndDate(newEnd);
      if (credentials) initData(credentials, 'custom', activeEnergyType, newStart, newEnd);
    }
  };

  const handleNextPeriod = () => {
    if (customMode === 'month' && selectedMonth) {
      const newMonth = new Date(selectedMonth.getFullYear(), selectedMonth.getMonth() + 1, 1);
      if (newMonth > new Date()) return;
      setSelectedMonth(newMonth);
      const start = new Date(newMonth.getFullYear(), newMonth.getMonth(), 1);
      const end = new Date(newMonth.getFullYear(), newMonth.getMonth() + 1, 0, 23, 59, 59, 999);
      setStartDate(start);
      setEndDate(end);
      if (credentials) initData(credentials, 'custom', activeEnergyType, start, end);
    } else if (customMode === 'range' && startDate && endDate) {
      const dStart = new Date(startDate);
      dStart.setHours(0, 0, 0, 0);
      const dEnd = new Date(endDate);
      dEnd.setHours(0, 0, 0, 0);

      const days = Math.round((dEnd.getTime() - dStart.getTime()) / (1000 * 60 * 60 * 24));
      const shiftDays = Math.max(1, days + 1);

      const newStart = new Date(startDate);
      newStart.setDate(newStart.getDate() + shiftDays);
      const newEnd = new Date(endDate);
      newEnd.setDate(newEnd.getDate() + shiftDays);
      
      if (newStart > new Date()) return;
      
      // Cap end date to today if next period overlaps with future
      if (newEnd > new Date()) {
        newEnd.setTime(new Date().getTime());
      }

      setStartDate(newStart);
      setEndDate(newEnd);
      if (credentials) initData(credentials, 'custom', activeEnergyType, newStart, newEnd);
    }
  };

  const handleTypeChange = (type: 'electricity' | 'gas') => {
    setActiveEnergyType(type);
    if (credentials) {
      initData(credentials, timeframe, type, timeframe === 'custom' ? startDate : undefined, timeframe === 'custom' ? endDate : undefined);
    }
  };

  const handleSetupComplete = (creds: OctopusCredentials) => {
    localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(creds));
    setCredentials(creds);
  };

  const handleLogout = () => {
    localStorage.removeItem(CREDENTIALS_KEY);
    setCredentials(null);
    setAccount(null);
    setConsumption([]);
    setChartData([]);
    setInsights(null);
    setError(null);
    setQueriedPoints([]);
  };

  const isInvalidRange = !!startDate && !!endDate && startDate > endDate;

  if (isInitializing) return null;

  if (!credentials) {
    return <SetupView onComplete={handleSetupComplete} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-12">
      <nav className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-slate-100 px-6 py-4 mb-8">
        <div className="max-w-7xl mx-auto flex justify-between items-center">
          <div className="flex items-center space-x-2">
            <div className="bg-pink-600 p-2 rounded-lg">
              <Icons.Zap className="text-white w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold text-slate-900">Octopus Insights</h1>
          </div>
          
          <div className="hidden md:flex items-center space-x-6 text-sm font-medium text-slate-500">
            <button onClick={() => timeframe === 'custom' ? handleApplyCustomRange() : initData(credentials, timeframe, activeEnergyType)} className="hover:text-pink-600 cursor-pointer transition-colors">Refresh</button>
            <button onClick={handleLogout} className="hover:text-red-600 cursor-pointer transition-colors">Sign Out</button>
            <div className="h-4 w-px bg-slate-200"></div>
            <div className="flex items-center text-slate-900 bg-slate-100 px-3 py-1.5 rounded-full">
              <div className="w-2 h-2 bg-green-500 rounded-full mr-2 animate-pulse"></div>
              <span>Account: {account?.number || 'Syncing...'}</span>
            </div>
          </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto px-6">
        {error && (
          <div className="bg-white border border-slate-200 p-8 rounded-3xl mb-8 shadow-sm flex flex-col md:flex-row items-start gap-6 animate-in fade-in slide-in-from-top-4">
            <div className="bg-pink-100 p-4 rounded-2xl text-pink-600 shrink-0">
              <Icons.Zap className="w-8 h-8" />
            </div>
            <div className="flex-1">
              <h3 className="font-bold text-xl text-slate-900 mb-2">Meter Notice</h3>
              <p className="text-slate-500 leading-relaxed mb-6">{error}</p>
              
              <div className="flex items-center space-x-4">
                <button
                   onClick={() => handleTypeChange('electricity')}
                   className={`px-6 py-2.5 rounded-xl font-bold transition-all ${activeEnergyType === 'electricity' ? 'bg-pink-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >Electricity</button>
                <button
                   onClick={() => handleTypeChange('gas')}
                   className={`px-6 py-2.5 rounded-xl font-bold transition-all ${activeEnergyType === 'gas' ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >Gas</button>
              </div>
            </div>
          </div>
        )}

        {validationError && (
          <div className="bg-red-50 border border-red-200 text-red-800 p-6 rounded-3xl flex items-start mb-8 shadow-sm">
            <div className="bg-red-200 p-2 rounded-xl mr-4 flex-shrink-0">
               <Icons.Zap className="text-red-600 w-6 h-6" />
            </div>
            <div className="flex-1">
              <h3 className="font-bold text-lg">Invalid Range</h3>
              <p className="text-red-700 font-medium">{validationError}</p>
            </div>
          </div>
        )}

        {account && (
          <>
            <div className="flex flex-col gap-6 mb-8">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div>
                  <h2 className="text-3xl font-bold text-slate-900">Live Insights</h2>
                  <p className="text-slate-500 mt-1">
                    Supply Address: <span className="text-slate-900 font-semibold">{queriedPoints.length > 0 ? Array.from(new Set(queriedPoints.map(p => p.address))).join(" | ") : account.properties[0]?.address}</span>
                  </p>
                </div>
                
                <div className="flex flex-wrap items-center gap-3">
                  <div className="bg-slate-200/50 p-1.5 rounded-2xl flex items-center space-x-1 border border-slate-200">
                    {(['24h', '7d', '30d', 'custom'] as TimeFrame[]).map((tf) => (
                      <button
                        key={tf}
                        onClick={() => setTimeframe(tf)}
                        className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                          timeframe === tf 
                            ? 'bg-white text-slate-900 shadow-sm' 
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {tf === 'custom' ? 'Custom' : tf.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {timeframe === 'custom' && (
                <div className="bg-white p-6 rounded-3xl shadow-sm border border-slate-100 animate-in fade-in slide-in-from-top-4">
                  <div className="flex space-x-2 mb-4">
                    <button 
                      onClick={() => setCustomMode('month')}
                      className={`text-xs px-4 py-2 rounded-full font-bold transition-colors ${customMode === 'month' ? 'bg-pink-100 text-pink-600' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
                    >
                      By Month
                    </button>
                    <button 
                      onClick={() => setCustomMode('range')}
                      className={`text-xs px-4 py-2 rounded-full font-bold transition-colors ${customMode === 'range' ? 'bg-pink-100 text-pink-600' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}
                    >
                      Exact Range
                    </button>
                  </div>

                  {customMode === 'month' ? (
                    <div className="flex flex-wrap items-end gap-6">
                      <div className="space-y-2 group flex-1 max-w-[320px]">
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">Select Month</label>
                        <div className="relative">
                          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10">
                            <Icons.Calendar className="w-4 h-4 text-slate-400 group-focus-within:text-pink-500 transition-colors" />
                          </div>
                          <DatePicker
                            selected={selectedMonth}
                            onChange={(date: Date | null) => {
                              setSelectedMonth(date);
                              if (date) {
                                const start = new Date(date.getFullYear(), date.getMonth(), 1);
                                const end = new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
                                setStartDate(start);
                                setEndDate(end);
                                setValidationError(null);
                              }
                            }}
                            dateFormat="MM/yyyy"
                            showMonthYearPicker
                            maxDate={new Date()}
                            className="block w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-slate-700 focus:ring-2 focus:ring-pink-500 focus:outline-none font-medium transition-all cursor-pointer"
                            placeholderText="Pick a month"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <button 
                          onClick={handlePrevPeriod}
                          disabled={loading}
                          className="bg-slate-100 text-slate-600 hover:bg-slate-200 disabled:opacity-50 flex items-center justify-center rounded-xl transition-all h-[46px] w-[46px]"
                          title="Previous Month"
                        >
                          <Icons.ChevronLeft className="w-5 h-5" />
                        </button>
                        <button 
                          onClick={handleApplyCustomRange}
                          disabled={loading || !selectedMonth}
                          className="bg-slate-900 text-white font-bold px-8 py-3 rounded-xl hover:bg-slate-800 transition-all active:scale-[0.98] disabled:opacity-50 flex items-center space-x-2 h-[46px]"
                        >
                          {loading && <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></div>}
                          <span>View Month</span>
                        </button>
                        <button 
                          onClick={handleNextPeriod}
                          disabled={loading}
                          className="bg-slate-100 text-slate-600 hover:bg-slate-200 disabled:opacity-50 flex items-center justify-center rounded-xl transition-all h-[46px] w-[46px]"
                          title="Next Month"
                        >
                          <Icons.ChevronRight className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-end gap-6">
                      <div className="space-y-2 group flex-1 min-w-[240px]">
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">Start Date</label>
                        <div className="relative">
                          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10">
                            <Icons.Calendar className="w-4 h-4 text-slate-400 group-focus-within:text-pink-500 transition-colors" />
                          </div>
                          <DatePicker
                            selected={startDate}
                            onChange={(date: Date | null) => {
                              setStartDate(date);
                              setValidationError(null);
                            }}
                            selectsStart
                            startDate={startDate}
                            endDate={endDate}
                            maxDate={new Date()}
                            showMonthDropdown
                            showYearDropdown
                            dropdownMode="select"
                            className={`block w-full bg-slate-50 border ${isInvalidRange ? 'border-red-300 ring-1 ring-red-100' : 'border-slate-200'} rounded-xl pl-10 pr-4 py-2.5 text-slate-700 focus:ring-2 focus:ring-pink-500 focus:outline-none font-medium transition-all cursor-pointer`}
                            placeholderText="Pick start date"
                            dateFormat="dd/MM/yyyy"
                          />
                        </div>
                      </div>
                      <div className="space-y-2 group flex-1 min-w-[240px]">
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">End Date</label>
                        <div className="relative">
                          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10">
                            <Icons.Calendar className="w-4 h-4 text-slate-400 group-focus-within:text-pink-500 transition-colors" />
                          </div>
                          <DatePicker
                            selected={endDate}
                            onChange={(date: Date | null) => {
                              setEndDate(date);
                              setValidationError(null);
                            }}
                            selectsEnd
                            startDate={startDate}
                            endDate={endDate}
                            minDate={startDate || undefined}
                            maxDate={new Date()}
                            showMonthDropdown
                            showYearDropdown
                            dropdownMode="select"
                            className={`block w-full bg-slate-50 border ${isInvalidRange ? 'border-red-300 ring-1 ring-red-100' : 'border-slate-200'} rounded-xl pl-10 pr-4 py-2.5 text-slate-700 focus:ring-2 focus:ring-pink-500 focus:outline-none font-medium transition-all cursor-pointer`}
                            placeholderText="Pick end date"
                            dateFormat="dd/MM/yyyy"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <button 
                          onClick={handlePrevPeriod}
                          disabled={loading || isInvalidRange || !startDate || !endDate}
                          className="bg-slate-100 text-slate-600 hover:bg-slate-200 disabled:opacity-50 flex items-center justify-center rounded-xl transition-all h-[46px] w-[46px]"
                          title="Previous Period"
                        >
                          <Icons.ChevronLeft className="w-5 h-5" />
                        </button>
                        <button 
                          onClick={handleApplyCustomRange}
                          disabled={loading || isInvalidRange || !startDate || !endDate}
                          className="bg-slate-900 text-white font-bold px-8 py-3 rounded-xl hover:bg-slate-800 transition-all active:scale-[0.98] disabled:opacity-50 flex items-center space-x-2 h-[46px]"
                        >
                          {loading && <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></div>}
                          <span>Apply Range</span>
                        </button>
                        <button 
                          onClick={handleNextPeriod}
                          disabled={loading || isInvalidRange || !startDate || !endDate}
                          className="bg-slate-100 text-slate-600 hover:bg-slate-200 disabled:opacity-50 flex items-center justify-center rounded-xl transition-all h-[46px] w-[46px]"
                          title="Next Period"
                        >
                          <Icons.ChevronRight className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            
            <Dashboard 
              consumption={consumption} 
              chartData={chartData} 
              insights={insights}
              loadingInsights={loadingInsights}
              timeframe={timeframe}
              account={account}
              activeEnergyType={activeEnergyType}
              queriedPoints={queriedPoints}
              onTypeChange={handleTypeChange}
            />
          </>
        )}
      </main>

      <div className="fixed bottom-6 right-6 z-50">
        <button 
          onClick={() => timeframe === 'custom' ? handleApplyCustomRange() : initData(credentials, timeframe, activeEnergyType)}
          disabled={loading}
          className="bg-slate-900 text-white p-4 rounded-2xl shadow-2xl hover:bg-slate-800 transition-all flex items-center space-x-2 group active:scale-95 disabled:opacity-50"
        >
          <Icons.Zap className={`w-5 h-5 ${loading ? 'animate-pulse' : ''} text-pink-50`} />
          <span className="font-bold">{loading ? 'Updating...' : 'Refresh Data'}</span>
        </button>
      </div>
    </div>
  );
};

export default App;
