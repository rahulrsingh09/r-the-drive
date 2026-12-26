import React from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * One row that opens in place: a title, the answer under it, and the detail one tap in.
 * It is a native `details` element, so it works with the keyboard and with find-in-page.
 */
export function RFold({ title, sub, icon, defaultOpen = false, className, children, ...rest }: {
  title: string;
  sub?: React.ReactNode;
  icon?: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
  children: React.ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  const [open, setOpen] = React.useState(defaultOpen);
  React.useEffect(() => { if (defaultOpen) setOpen(true); }, [defaultOpen]);
  return (
    <div className={`r-fold${className ? ` ${className}` : ''}`} {...rest}>
      <details open={open} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
        <summary>
          {icon}
          <span className="r-fold-text"><strong>{title}</strong>{sub ? <small>{sub}</small> : null}</span>
          <ChevronDown className="r-fold-arrow" aria-hidden="true" />
        </summary>
        <div className="r-fold-body">{children}</div>
      </details>
    </div>
  );
}
