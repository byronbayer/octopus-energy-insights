import React, { useEffect, useRef, useState } from 'react';
import { Icons } from '../ui/icons';
import { useTheme, type ThemeChoice } from '../ui/theme';

const CHOICES: { value: ThemeChoice; label: string; Icon: (props: React.SVGProps<SVGSVGElement>) => React.ReactElement }[] = [
  { value: 'light', label: 'Light', Icon: Icons.Sun },
  { value: 'dark', label: 'Dark', Icon: Icons.Moon },
  { value: 'system', label: 'Match device', Icon: Icons.Monitor },
];

interface ThemeMenuProps {
  choice: ThemeChoice;
  onChoose: (choice: ThemeChoice) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
}

/** The three choices, with the current one ticked. Kept apart from the button so it can be tested on its own. */
export const ThemeMenu = React.forwardRef<HTMLDivElement, ThemeMenuProps>(({ choice, onChoose, onKeyDown }, ref) => (
  <div
    ref={ref}
    role="menu"
    aria-label="Theme"
    onKeyDown={onKeyDown}
    className="absolute right-0 top-full mt-2 w-44 bg-shade-0 border border-shade-100 rounded-xl shadow-lg p-1 z-50"
  >
    {CHOICES.map(({ value, label, Icon }) => (
      <button
        key={value}
        type="button"
        role="menuitemradio"
        aria-checked={choice === value}
        onClick={() => onChoose(value)}
        className="flex w-full items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-shade-700 hover:bg-shade-50 focus:bg-shade-50 focus:outline-none"
      >
        <Icon aria-hidden="true" className="w-4 h-4" />
        <span className="flex-1 text-left">{label}</span>
        {choice === value && <Icons.Check aria-hidden="true" className="w-4 h-4 text-pink-600 dark:text-pink-400" />}
      </button>
    ))}
  </div>
));
ThemeMenu.displayName = 'ThemeMenu';

/**
 * Chooses the light or dark theme, or going back to the device's setting, which is what the app follows
 * until a choice is made. The icon swaps with CSS (the `dark` class), so it is right from the first draw.
 */
const ThemeToggle: React.FC = () => {
  const { choice, setChoice } = useTheme();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const items = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  };

  // On opening, put focus on the current choice, as a menu of radio items should.
  useEffect(() => {
    if (!open) return;
    (items().find(item => item.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus();

    // A click anywhere else closes the menu without choosing.
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const moveTo = (index: number) => all[(index + all.length) % all.length]?.focus();
    switch (event.key) {
      case 'ArrowDown':
        moveTo(at + 1);
        break;
      case 'ArrowUp':
        moveTo(at - 1);
        break;
      case 'Home':
        moveTo(0);
        break;
      case 'End':
        moveTo(all.length - 1);
        break;
      case 'Escape':
        close(true);
        break;
      case 'Tab':
        close(false);
        return;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <div ref={wrapper} className="relative flex items-center">
      <button
        ref={button}
        type="button"
        aria-label="Theme"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(was => !was)}
        className="p-1.5 -m-1.5 rounded-lg hover:text-pink-600 dark:hover:text-pink-400 transition-colors"
      >
        <Icons.Sun aria-hidden="true" className="w-5 h-5 dark:hidden" />
        <Icons.Moon aria-hidden="true" className="w-5 h-5 hidden dark:block" />
      </button>
      {open && (
        <ThemeMenu
          ref={menu}
          choice={choice}
          onKeyDown={onMenuKeyDown}
          onChoose={value => {
            setChoice(value);
            close(true);
          }}
        />
      )}
    </div>
  );
};

export default ThemeToggle;
