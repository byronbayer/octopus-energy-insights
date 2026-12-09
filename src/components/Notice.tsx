import React from 'react';
import { Icons } from '../ui/icons';

interface NoticeProps {
  tone: 'error' | 'warning' | 'info';
  title: string;
  children: React.ReactNode;
}

const TONES = {
  error: { box: 'bg-red-50 dark:bg-red-500/15 border-red-200 dark:border-red-500/30', icon: 'bg-red-200 dark:bg-red-500/25 text-red-600 dark:text-red-400', title: 'text-red-900 dark:text-red-100', body: 'text-red-700 dark:text-red-300' },
  warning: { box: 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/30', icon: 'bg-amber-200 dark:bg-amber-500/25 text-amber-700 dark:text-amber-300', title: 'text-amber-900 dark:text-amber-100', body: 'text-amber-800 dark:text-amber-200' },
  info: { box: 'bg-sky-50 dark:bg-sky-500/15 border-sky-200 dark:border-sky-500/30', icon: 'bg-sky-200 dark:bg-sky-500/25 text-sky-700 dark:text-sky-300', title: 'text-sky-900 dark:text-sky-100', body: 'text-sky-800 dark:text-sky-200' },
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
