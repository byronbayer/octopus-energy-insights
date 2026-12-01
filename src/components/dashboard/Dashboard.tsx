
import React, { useState } from 'react';
import { ChartData, EnergyInsight, ConsumptionPoint, TimeFrame, OctopusAccount, SupplyPoint } from '../../types';
import { Icons, COLORS } from '../../ui/icons';
import EnergyChart from '../charts/EnergyChart';
import PriceChart from '../charts/PriceChart';

interface DashboardProps {
  consumption: ConsumptionPoint[];
  chartData: ChartData[];
  insights: EnergyInsight | null;
  loadingInsights: boolean;
  timeframe: TimeFrame;
  account: OctopusAccount;
  activeEnergyType: 'electricity' | 'gas';
  queriedPoints: SupplyPoint[];
  onTypeChange: (type: 'electricity' | 'gas') => void;
}

const Dashboard: React.FC<DashboardProps> = ({ 
  consumption, 
  chartData, 
  insights, 
  loadingInsights, 
  timeframe, 
  account, 
  activeEnergyType, 
  queriedPoints, 
  onTypeChange 
}) => {
  const [activePointIndex, setActivePointIndex] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const rowsPerPage = 48;
  const paginatedData = chartData.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage);
  const totalPages = Math.ceil(chartData.length / rowsPerPage);

  React.useEffect(() => {
    setCurrentPage(1);
  }, [chartData]);

  const totalKwh = consumption.reduce((acc, curr) => acc + curr.value, 0).toFixed(2);
  const totalCostPence = consumption.reduce((acc, curr) => acc + (curr.cost || 0), 0);
  const totalCostGbp = (totalCostPence / 100).toFixed(2);
  
  const avgRate = (totalCostPence / (parseFloat(totalKwh) || 1)).toFixed(2);
  const peakKwh = Math.max(...consumption.map(c => c.value)).toFixed(2);

  const getTimeFrameLabel = () => {
    switch (timeframe) {
      case '24h': return 'Last 24 Hours';
      case '7d': return 'Last 7 Days';
      case '30d': return 'Last 30 Days';
      default: return 'Custom Period';
    }
  };

  const selectedChartPoint = activePointIndex !== null ? chartData[activePointIndex] : null;

  return (
    <div className="space-y-6">
      {/* Header Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-100 flex items-center space-x-4 transition-transform hover:scale-[1.02]">
          <div className="bg-pink-100 p-3 rounded-xl text-pink-600">
            <Icons.Zap className="w-6 h-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Usage ({timeframe})</p>
            <h3 className="text-2xl font-bold text-slate-800">{totalKwh} kWh</h3>
          </div>
        </div>

        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-100 flex items-center space-x-4 transition-transform hover:scale-[1.02]">
          <div className="bg-green-100 p-3 rounded-xl text-green-600 font-bold text-xl flex items-center justify-center">
            £
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Period Spend</p>
            <h3 className="text-2xl font-bold text-slate-800">£{totalCostGbp}</h3>
          </div>
        </div>

        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-100 flex items-center space-x-4 transition-transform hover:scale-[1.02]">
          <div className="bg-blue-100 p-3 rounded-xl text-blue-600">
            <Icons.TrendingUp className="w-6 h-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Peak demand</p>
            <h3 className="text-2xl font-bold text-slate-800">{peakKwh} kWh</h3>
          </div>
        </div>

        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-100 flex items-center space-x-4 transition-transform hover:scale-[1.02]">
          <div className="bg-slate-100 p-3 rounded-xl text-slate-600 font-bold text-xs uppercase text-center leading-none">
            p / kWh
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Avg. Unit Rate</p>
            <h3 className="text-2xl font-bold text-slate-800">{avgRate}p</h3>
          </div>
        </div>
      </div>

      {/* Main Charts Area */}
      {consumption.length > 0 ? (
        <div className="grid grid-cols-1 gap-6">
          <div className="bg-white p-8 rounded-3xl shadow-sm border border-slate-100">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="text-xl font-bold text-slate-800">Consumption Profile</h2>
              </div>
              <div className="flex items-center bg-slate-50 px-3 py-1.5 rounded-full border border-slate-200">
                <Icons.Calendar className="w-4 h-4 text-slate-400 mr-2" />
                <span className="text-sm font-medium text-slate-600">{getTimeFrameLabel()}</span>
              </div>
            </div>
            <EnergyChart 
              data={chartData} 
              timeframe={timeframe} 
              activeIndex={activePointIndex}
              onPointSelect={setActivePointIndex}
            />
          </div>

          <div className="bg-white p-8 rounded-3xl shadow-sm border border-slate-100">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h2 className="text-xl font-bold text-slate-800">Price Fluctuations</h2>
                <p className="text-slate-500 text-sm">Unit rates based on your {activeEnergyType} tariff.</p>
              </div>
              <div className="hidden md:flex items-center text-slate-400 text-xs font-mono">
                <Icons.Zap className="w-3 h-3 mr-1" />
                Current Rate: {queriedPoints[0]?.agreements?.[0]?.tariff.tariffCode || 'N/A'}
              </div>
            </div>
            <PriceChart 
              data={chartData} 
              timeframe={timeframe} 
              activeIndex={activePointIndex}
              onPointSelect={setActivePointIndex}
            />
          </div>
        </div>
      ) : (
        <div className="bg-white p-20 rounded-3xl border border-slate-100 flex flex-col items-center text-center">
           <div className="bg-slate-50 p-6 rounded-full mb-6">
              <Icons.Zap className="w-12 h-12 text-slate-300" />
           </div>
           <h3 className="text-xl font-bold text-slate-900 mb-2">No Data Available</h3>
           <p className="text-slate-500 max-w-sm mb-4">We couldn't find any readings for point(s) <span className="font-mono text-slate-700">{queriedPoints.map(p => p.id).join(', ')}</span> in this period.</p>
           <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-left max-w-sm">
             <p className="text-xs font-bold text-slate-800 mb-1">Common reasons:</p>
             <ul className="text-xs text-slate-600 space-y-1 ml-4 list-disc mb-3">
                <li>Smart meter data can lag by up to 24-48 hours.</li>
                <li>The selected period falls outside of your active Octopus Energy agreements.</li>
                <li>Your smart meter may not have been installed or communicating during this specific period.</li>
             </ul>
             <p className="text-xs text-slate-500 font-medium pt-3 border-t border-slate-200">
               💡 <span className="font-bold text-slate-700">Tip:</span> Scroll down to your <strong>Portfolio Tariffs</strong> to verify your exact contract dates with Octopus.
             </p>
           </div>
        </div>
      )}

      {/* Selected Point Deep Dive */}
      {selectedChartPoint && (
        <div className="bg-pink-600 text-white p-8 rounded-3xl shadow-2xl shadow-pink-500/20 animate-in fade-in slide-in-from-bottom-4">
          <div className="flex justify-between items-start mb-6">
            <div>
              <h2 className="text-2xl font-bold">Deep Dive: {selectedChartPoint.fullDate} @ {selectedChartPoint.time}</h2>
              <p className="text-pink-100">Detailed breakdown for this specific 30-minute window.</p>
            </div>
            <button 
              onClick={() => setActivePointIndex(null)}
              className="bg-white/10 hover:bg-white/20 p-2 rounded-xl transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="bg-white/10 p-6 rounded-2xl border border-white/10">
              <p className="text-pink-200 text-xs font-bold uppercase tracking-wider mb-2">Energy Used</p>
              <p className="text-4xl font-bold">{selectedChartPoint.consumption.toFixed(3)} <span className="text-xl font-medium">kWh</span></p>
            </div>
            <div className="bg-white/10 p-6 rounded-2xl border border-white/10">
              <p className="text-pink-200 text-xs font-bold uppercase tracking-wider mb-2">Window Cost</p>
              <p className="text-4xl font-bold">£{(selectedChartPoint.cost).toFixed(2)}</p>
            </div>
            <div className="bg-white/10 p-6 rounded-2xl border border-white/10">
              <p className="text-pink-200 text-xs font-bold uppercase tracking-wider mb-2">Unit Rate Paid</p>
              <p className="text-4xl font-bold">{selectedChartPoint.unitRate.toFixed(2)} <span className="text-xl font-medium">p/kWh</span></p>
            </div>
          </div>
        </div>
      )}

      {/* AI Insights Section */}
      {consumption.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-slate-900 text-white p-8 rounded-3xl shadow-xl overflow-hidden relative">
            <div className="absolute top-0 right-0 -mt-4 -mr-4 w-32 h-32 bg-pink-500 opacity-20 blur-3xl rounded-full"></div>
            <div className="relative z-10">
              <div className="flex items-center space-x-2 mb-4">
                <span className="bg-gradient-to-r from-pink-500 to-violet-500 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-widest">
                  Gemini AI Analyst
                </span>
                <h2 className="text-xl font-bold">{timeframe.toUpperCase()} Performance</h2>
              </div>
              
              {loadingInsights ? (
                <div className="space-y-4 animate-pulse">
                  <div className="h-4 bg-slate-700 rounded w-3/4"></div>
                  <div className="h-4 bg-slate-700 rounded w-full"></div>
                  <div className="h-4 bg-slate-700 rounded w-1/2"></div>
                </div>
              ) : insights ? (
                <div className="space-y-4">
                  <p className="text-slate-300 leading-relaxed">
                    {insights.summary}
                  </p>
                  <div className="flex items-center space-x-4 bg-slate-800 p-4 rounded-2xl border border-slate-700">
                    <div className={`p-2 rounded-lg ${insights.trend === 'down' ? 'bg-green-500/20 text-green-400' : insights.trend === 'up' ? 'bg-red-500/20 text-red-400' : 'bg-blue-500/20 text-blue-400'}`}>
                      <Icons.TrendingUp className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs text-slate-400 uppercase tracking-tighter font-semibold">Trend Analysis</p>
                      <p className="font-bold capitalize">{insights.trend}</p>
                    </div>
                    <div className="ml-auto text-right">
                      <p className="text-xs text-slate-400 uppercase tracking-tighter font-semibold">Potential Savings</p>
                      <p className="font-bold text-green-400">{insights.estimatedSavings}/mo</p>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-slate-400">Analysis pending updated data points.</p>
              )}
            </div>
          </div>

          <div className="bg-white p-8 rounded-3xl shadow-sm border border-slate-100">
            <h2 className="text-xl font-bold text-slate-800 mb-6">Optimization Checklist</h2>
            {loadingInsights ? (
              <div className="space-y-4 animate-pulse">
                {[1, 2, 3].map(i => (
                  <div key={i} className="flex space-x-4">
                    <div className="w-10 h-10 bg-slate-100 rounded-full"></div>
                    <div className="flex-1 space-y-2 py-1">
                      <div className="h-4 bg-slate-100 rounded w-3/4"></div>
                      <div className="h-3 bg-slate-50 rounded w-1/2"></div>
                    </div>
                  </div>
                ))}
              </div>
            ) : insights?.recommendations.map((tip, idx) => (
              <div key={idx} className="flex items-start space-x-4 mb-6 last:mb-0 group">
                <div className="flex-shrink-0 w-10 h-10 bg-pink-50 rounded-full flex items-center justify-center text-pink-600 font-bold text-sm transition-colors group-hover:bg-pink-600 group-hover:text-white">
                  {idx + 1}
                </div>
                <div>
                  <p className="text-slate-700 font-medium group-hover:text-pink-600 transition-colors">{tip}</p>
                  <p className="text-slate-500 text-sm">Personalized for your {timeframe} patterns.</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Raw Data Table Section */}
      {chartData.length > 0 && (
        <div className="pt-6">
          <div className="flex justify-between items-end mb-6">
            <div className="flex items-center space-x-2">
              <div className="w-1.5 h-6 bg-pink-600 rounded-full"></div>
              <h2 className="text-2xl font-bold text-slate-900">Raw Readings</h2>
            </div>
            {totalPages > 1 && (
              <div className="flex items-center space-x-4 bg-white px-4 py-2 rounded-xl shadow-sm border border-slate-100">
                <button 
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="text-slate-500 hover:text-pink-600 disabled:opacity-30 disabled:hover:text-slate-500 font-bold px-2"
                >
                  &larr; Prev
                </button>
                <div className="text-sm font-semibold text-slate-700">Page {currentPage} of {totalPages}</div>
                <button 
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="text-slate-500 hover:text-pink-600 disabled:opacity-30 disabled:hover:text-slate-500 font-bold px-2"
                >
                  Next &rarr;
                </button>
              </div>
            )}
          </div>
          
          <div className="bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-500 text-xs uppercase font-bold tracking-wider">
                  <tr>
                    <th className="px-6 py-4">Date</th>
                    <th className="px-6 py-4">Time</th>
                    <th className="px-6 py-4 text-right">Consumption (kWh)</th>
                    <th className="px-6 py-4 text-right">Unit Rate (p/kWh)</th>
                    <th className="px-6 py-4 text-right">Cost (£)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedData.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-4 whitespace-nowrap font-medium text-slate-900">{row.fullDate}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-slate-600">{row.time}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-right font-mono text-slate-700">{row.consumption.toFixed(3)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-right font-mono text-slate-700">{row.unitRate.toFixed(2)}</td>
                      <td className="px-6 py-4 whitespace-nowrap text-right font-mono font-semibold text-slate-900">£{row.cost.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tariff Details Section - Grouped by Property */}
      <div className="pt-6">
        <div className="flex items-center space-x-2 mb-6">
          <div className="w-1.5 h-6 bg-pink-600 rounded-full"></div>
          <h2 className="text-2xl font-bold text-slate-900">Portfolio Tariffs</h2>
        </div>
        
        <div className="space-y-12">
          {account.properties.map((prop) => (
            <div key={prop.id} className="space-y-6">
              <div className="flex items-center space-x-3">
                 <div className="bg-slate-200 w-8 h-8 rounded-lg flex items-center justify-center text-slate-500">
                    <Icons.Calendar className="w-4 h-4" />
                 </div>
                 <h3 className="font-bold text-slate-700">{prop.address}</h3>
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Electricity Tariff Cards */}
                {prop.electricityMeterPoints?.map((emp, idx) => {
                  const isViewing = queriedPoints.some(qp => qp.id === emp.mpan);
                  return (
                    <div key={`elec-${idx}`} className={`bg-white p-8 rounded-3xl shadow-sm border transition-all relative overflow-hidden group ${isViewing ? 'border-pink-500 ring-2 ring-pink-500/10' : 'border-slate-100'}`}>
                      <div className="absolute top-0 right-0 p-4 flex space-x-2">
                         {isViewing && <span className="bg-pink-600 text-white text-[8px] font-bold px-2 py-0.5 rounded-full uppercase tracking-widest">Queried Point</span>}
                         <span className="bg-pink-50 text-pink-600 text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider">Electricity</span>
                      </div>
                      <div className="flex items-center space-x-4 mb-6">
                        <div className="bg-slate-50 p-3 rounded-2xl text-slate-400 group-hover:text-pink-600 transition-colors">
                          <Icons.Zap className="w-6 h-6" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-slate-400 uppercase tracking-tighter">Supply Point</h3>
                          <p className="text-lg font-mono font-bold text-slate-800">{emp.mpan}</p>
                        </div>
                      </div>
                      
                      <div className="space-y-4">
                        <div className="space-y-1 pb-4 border-b border-slate-100">
                          <p className="text-[10px] font-bold text-slate-400 uppercase">Physical Meters ({emp.meters?.length || 0})</p>
                          <p className="font-mono text-xs font-semibold text-slate-600">{emp.meters?.map(m => m.serialNumber).join(', ') || 'None'}</p>
                        </div>
                        
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Tariff History</p>
                        <div className="space-y-3 max-h-64 overflow-y-auto pr-2 custom-scrollbar">
                        {emp.agreements ? emp.agreements.map((a, aidx) => (
                           <div key={aidx} className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                             <div className="flex justify-between items-start mb-2">
                               <div>
                                 <p className="font-bold text-slate-800 text-sm">{a.tariff.productCode}</p>
                                 <p className="text-xs text-slate-500 font-mono truncate max-w-[200px]" title={a.tariff.tariffCode}>{a.tariff.tariffCode}</p>
                               </div>
                               <div className="text-right">
                                 <p className="text-[10px] font-bold text-slate-400 uppercase">From</p>
                                 <p className="text-xs font-semibold text-slate-700">{new Date(a.validFrom).toLocaleDateString('en-GB')}</p>
                               </div>
                             </div>
                             <div className="flex justify-between items-end">
                               <div></div>
                               <div className="text-right">
                                 <p className="text-[10px] font-bold text-slate-400 uppercase">To</p>
                                 <p className="text-xs font-semibold text-slate-700">{a.validTo ? new Date(a.validTo).toLocaleDateString('en-GB') : 'Present'}</p>
                               </div>
                             </div>
                           </div>
                        )) : (
                           <p className="text-xs text-slate-500">No tariff agreements found.</p>
                        )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Gas Tariff Cards */}
                {prop.gasMeterPoints?.map((gmp, idx) => {
                  const isViewing = queriedPoints.some(qp => qp.id === gmp.mprn);
                  return (
                    <div key={`gas-${idx}`} className={`bg-white p-8 rounded-3xl shadow-sm border transition-all relative overflow-hidden group ${isViewing ? 'border-orange-500 ring-2 ring-orange-500/10' : 'border-slate-100'}`}>
                      <div className="absolute top-0 right-0 p-4 flex space-x-2">
                         {isViewing && <span className="bg-orange-600 text-white text-[8px] font-bold px-2 py-0.5 rounded-full uppercase tracking-widest">Queried Point</span>}
                         <span className="bg-orange-50 text-orange-600 text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider">Gas</span>
                      </div>
                      <div className="flex items-center space-x-4 mb-6">
                        <div className="bg-slate-50 p-3 rounded-2xl text-slate-400 group-hover:text-orange-600 transition-colors">
                          <Icons.Leaf className="w-6 h-6" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-slate-400 uppercase tracking-tighter">Supply Point</h3>
                          <p className="text-lg font-mono font-bold text-slate-800">{gmp.mprn}</p>
                        </div>
                      </div>

                      <div className="space-y-4">
                        <div className="space-y-1 pb-4 border-b border-slate-100">
                          <p className="text-[10px] font-bold text-slate-400 uppercase">Physical Meters ({gmp.meters?.length || 0})</p>
                          <p className="font-mono text-xs font-semibold text-slate-600">{gmp.meters?.map(m => m.serialNumber).join(', ') || 'None'}</p>
                        </div>
                        
                        <p className="text-[10px] font-bold text-slate-400 uppercase">Tariff History</p>
                        <div className="space-y-3 max-h-64 overflow-y-auto pr-2 custom-scrollbar">
                        {gmp.agreements ? gmp.agreements.map((a, aidx) => (
                           <div key={aidx} className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                             <div className="flex justify-between items-start mb-2">
                               <div>
                                 <p className="font-bold text-slate-800 text-sm">{a.tariff.productCode}</p>
                                 <p className="text-xs text-slate-500 font-mono truncate max-w-[200px]" title={a.tariff.tariffCode}>{a.tariff.tariffCode}</p>
                               </div>
                               <div className="text-right">
                                 <p className="text-[10px] font-bold text-slate-400 uppercase">From</p>
                                 <p className="text-xs font-semibold text-slate-700">{new Date(a.validFrom).toLocaleDateString('en-GB')}</p>
                               </div>
                             </div>
                             <div className="flex justify-between items-end">
                               <div></div>
                               <div className="text-right">
                                 <p className="text-[10px] font-bold text-slate-400 uppercase">To</p>
                                 <p className="text-xs font-semibold text-slate-700">{a.validTo ? new Date(a.validTo).toLocaleDateString('en-GB') : 'Present'}</p>
                               </div>
                             </div>
                           </div>
                        )) : (
                           <p className="text-xs text-slate-500">No tariff agreements found.</p>
                        )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
