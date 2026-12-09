import React, { useState } from 'react';
import { movedOutAt, splitProperties, tariffHistory, type TariffEntry } from '../../domain/portfolio';
import type { OctopusAccount, Property, SupplyPoint } from '../../domain/types';
import { Icons } from '../../ui/icons';

const STYLES = {
  electricity: {
    ring: 'border-pink-300 dark:border-pink-500/60 ring-2 ring-pink-500/10',
    badge: 'bg-pink-600',
    icon: 'bg-pink-50 dark:bg-pink-500/15 text-pink-600 dark:text-pink-400',
    current: 'bg-pink-50/60 dark:bg-pink-500/10 border-pink-100 dark:border-pink-500/30',
    dot: 'bg-pink-500',
    label: 'Electricity',
    idLabel: 'MPAN',
  },
  gas: {
    ring: 'border-orange-300 dark:border-orange-500/60 ring-2 ring-orange-500/10',
    badge: 'bg-orange-600',
    icon: 'bg-orange-50 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400',
    current: 'bg-orange-50/60 dark:bg-orange-500/10 border-orange-100 dark:border-orange-500/30',
    dot: 'bg-orange-500',
    label: 'Gas',
    idLabel: 'MPRN',
  },
};

/** Past tariffs shown before "Show all". */
const PAST_PREVIEW = 3;

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' });

const dateSpan = ({ agreement: a }: TariffEntry) =>
  `${formatDate(a.validFrom)} – ${a.validTo ? formatDate(a.validTo) : 'present'}`;

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-[10px] font-bold text-shade-400 uppercase tracking-wider">{children}</p>
);

/** The tariff in force, or the next one, given prominence at the top of a card. */
const HighlightedTariff: React.FC<{ entry: TariffEntry; point: SupplyPoint }> = ({ entry, point }) => {
  const { agreement: a, status } = entry;
  const when =
    status === 'upcoming'
      ? `Starts ${formatDate(a.validFrom)}`
      : `Since ${formatDate(a.validFrom)} · ${a.validTo ? `ends ${formatDate(a.validTo)}` : 'no end date'}`;
  return (
    <div className={`p-4 rounded-2xl border ${STYLES[point.type].current}`}>
      <SectionLabel>{status === 'upcoming' ? 'Next tariff' : 'Current tariff'}</SectionLabel>
      <p className="mt-1 font-bold text-shade-900">{a.productCode}</p>
      <p className="text-xs text-shade-500 font-mono truncate" title={a.tariffCode}>
        {a.tariffCode}
      </p>
      <p className="mt-2 text-xs font-semibold text-shade-700">{when}</p>
    </div>
  );
};

/** Past tariffs as a short timeline, newest first. */
const PastTariffs: React.FC<{ entries: TariffEntry[]; dot: string; collapsible: boolean }> = ({
  entries,
  dot,
  collapsible,
}) => {
  const [expanded, setExpanded] = useState(false);
  const shown = collapsible && !expanded ? entries.slice(0, PAST_PREVIEW) : entries;
  const hidden = entries.length - shown.length;

  return (
    <div>
      <ol className="relative border-l border-shade-200 ml-1 space-y-3">
        {shown.map(entry => (
          <li key={`${entry.agreement.tariffCode}-${entry.agreement.validFrom}`} className="pl-4 relative">
            <span className={`absolute -left-[4.5px] top-1.5 w-2 h-2 rounded-full ${dot} opacity-40`} />
            <div className="flex justify-between gap-3 text-xs">
              <span className="font-semibold text-shade-700 truncate" title={entry.agreement.tariffCode}>
                {entry.agreement.productCode}
              </span>
              <span className="text-shade-500 shrink-0 tabular-nums">{dateSpan(entry)}</span>
            </div>
          </li>
        ))}
      </ol>
      {collapsible && entries.length > PAST_PREVIEW && (
        <button
          type="button"
          onClick={() => setExpanded(e => !e)}
          className="mt-3 text-xs font-semibold text-shade-500 hover:text-shade-800"
        >
          {expanded ? 'Show fewer' : `Show ${hidden} more`}
        </button>
      )}
    </div>
  );
};

const SupplyPointCard: React.FC<{ point: SupplyPoint; viewing: boolean; now: number }> = ({ point, viewing, now }) => {
  const s = STYLES[point.type];
  const Icon = point.type === 'electricity' ? Icons.Zap : Icons.Leaf;
  const history = tariffHistory(point, now);
  // Show the tariff in force; failing that, the next one to start.
  const highlighted = history.find(e => e.status === 'current') ?? history.filter(e => e.status === 'upcoming').at(-1);
  const others = history.filter(e => e !== highlighted && e.status === 'upcoming');
  const past = history.filter(e => e.status === 'past');
  const meters = point.meters.map(m => m.serialNumber);

  return (
    <div className={`bg-shade-0 p-6 rounded-3xl shadow-sm border space-y-5 ${viewing ? s.ring : 'border-shade-100'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`p-2.5 rounded-xl ${s.icon}`}>
            <Icon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="font-bold text-shade-900">
              {s.label}
              {point.isExport && <span className="ml-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400">Export</span>}
            </p>
            <p className="text-xs text-shade-500">
              {s.idLabel} <span className="font-mono">{point.id}</span>
            </p>
          </div>
        </div>
        {viewing && (
          <span className={`${s.badge} text-white text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider shrink-0`}>
            Viewing
          </span>
        )}
      </div>

      {highlighted ? (
        <HighlightedTariff entry={highlighted} point={point} />
      ) : (
        <p className="text-xs text-shade-500">No current tariff.</p>
      )}

      {others.length > 0 && (
        <div className="space-y-2">
          <SectionLabel>Also scheduled</SectionLabel>
          {others.map(entry => (
            <div key={`${entry.agreement.tariffCode}-${entry.agreement.validFrom}`} className="flex justify-between gap-3 text-xs">
              <span className="font-semibold text-shade-700">{entry.agreement.productCode}</span>
              <span className="text-shade-500 tabular-nums">{dateSpan(entry)}</span>
            </div>
          ))}
        </div>
      )}

      {past.length > 0 && (
        <div className="space-y-3">
          <SectionLabel>Previous tariffs ({past.length})</SectionLabel>
          <PastTariffs entries={past} dot={s.dot} collapsible />
        </div>
      )}

      <p className="text-[11px] text-shade-400 pt-4 border-t border-shade-100">
        {meters.length === 1 ? 'Meter' : `Meters (${meters.length})`}:{' '}
        <span className="font-mono">{meters.join(', ') || 'none'}</span>
      </p>
    </div>
  );
};

const CurrentProperty: React.FC<{ property: Property; viewingIds: Set<string>; now: number }> = ({
  property,
  viewingIds,
  now,
}) => (
  <div className="space-y-4">
    <div className="flex items-center gap-3">
      <div className="bg-shade-200 w-8 h-8 rounded-lg flex items-center justify-center text-shade-600 shrink-0">
        <Icons.Home className="w-4 h-4" />
      </div>
      <div>
        <h3 className="font-bold text-shade-800">{property.address}</h3>
        {property.movedInAt && <p className="text-xs text-shade-500">Moved in {formatDate(property.movedInAt)}</p>}
      </div>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
      {property.supplyPoints.map(point => (
        <SupplyPointCard key={`${point.type}-${point.id}`} point={point} viewing={viewingIds.has(point.id)} now={now} />
      ))}
    </div>
  </div>
);

/** A home the account holder has left: one compact block listing every tariff they had there. */
const PreviousProperty: React.FC<{ property: Property; now: number }> = ({ property, now }) => {
  const left = movedOutAt(property, now);
  const period = [property.movedInAt && formatDate(property.movedInAt), left && formatDate(left)];
  return (
    <div className="bg-shade-0 p-5 rounded-2xl border border-shade-100 space-y-4">
      <div>
        <p className="font-semibold text-shade-700">{property.address}</p>
        {left && (
          <p className="text-xs text-shade-500">
            {period[0] ? `Lived here ${period[0]} – ${period[1]}` : `Moved out ${period[1]}`}
          </p>
        )}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
        {property.supplyPoints.map(point => (
          <div key={`${point.type}-${point.id}`} className="space-y-2">
            <p className="text-xs text-shade-500">
              <span className="font-semibold text-shade-700">{STYLES[point.type].label}</span> ·{' '}
              {STYLES[point.type].idLabel} <span className="font-mono">{point.id}</span>
            </p>
            <PastTariffs entries={tariffHistory(point, now)} dot={STYLES[point.type].dot} collapsible={false} />
          </div>
        ))}
      </div>
    </div>
  );
};

interface TariffPortfolioProps {
  account: OctopusAccount;
  viewingIds: Set<string>;
}

const TariffPortfolio: React.FC<TariffPortfolioProps> = ({ account, viewingIds }) => {
  const now = Date.now();
  const { current, previous } = splitProperties(account, now);

  return (
    <div className="pt-6 space-y-8">
      <div className="flex items-center space-x-2">
        <div className="w-1.5 h-6 bg-pink-600 rounded-full"></div>
        <h2 className="text-2xl font-bold text-shade-900">Tariffs</h2>
      </div>

      {current.length === 0 && <p className="text-sm text-shade-500">No current supply at any address on this account.</p>}

      <div className="space-y-10">
        {current.map(prop => (
          <CurrentProperty key={prop.id} property={prop} viewingIds={viewingIds} now={now} />
        ))}
      </div>

      {previous.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer list-none flex items-center gap-2 text-sm font-semibold text-shade-500 hover:text-shade-800">
            <Icons.ChevronRight className="w-4 h-4 transition-transform group-open:rotate-90" />
            Previous {previous.length === 1 ? 'address' : `addresses (${previous.length})`}
          </summary>
          <div className="mt-4 space-y-4">
            {previous.map(prop => (
              <PreviousProperty key={prop.id} property={prop} now={now} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
};

export default TariffPortfolio;
