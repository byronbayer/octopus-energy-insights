import React from 'react';
import { Icons } from '../ui/icons';

interface NoticeProps {
  tone: 'error' | 'warning' | 'info';
  title: string;
  children: React.ReactNode;
}

const TONES = {
  error: { box: 'bg-red-50 border-red-200', icon: 'bg-red-200 text-red-600', title: 'text-red-900', body: 'text-red-700' },
  warning: { box: 'bg-amber-50 border-amber-200', icon: 'bg-amber-200 text-amber-700', title: 'text-amber-900', body: 'text-amber-800' },
  info: { box: 'bg-sky-50 border-sky-200', icon: 'bg-sky-200 text-sky-700', title: 'text-sky-900', body: 'text-sky-800' },
};

const Notice: React.FC<NoticeProps> = ({ tone, title, children }) => {
  const t = TONES[tone];
  return (
    <div className={`${t.box} border p-6 rounded-3xl flex items-start mb-8 shadow-sm`}>
      <div className={`${t.icon} p-2 rounded-xl mr-4 flex-shrink-0`}>
        <Icons.Zap className="w-6 h-6" />
      </div>
      <div className="flex-1">
        <h3 className={`font-bold text-lg ${t.title}`}>{title}</h3>
        <div className={`${t.body} font-medium space-y-1`}>{children}</div>
      </div>
    </div>
  );
};

export default Notice;
