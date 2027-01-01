import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { routeToToolId } from './catalog';
import { useExtNav } from './ExtNavContext';

export function useNavigate() {
  const { openTool, closeTool } = useExtNav();
  return (to: string | number) => {
    if (typeof to === 'number') {
      if (to < 0) closeTool();
      return;
    }
    const toolId = routeToToolId(to);
    if (toolId) {
      openTool(toolId);
    } else if (to === '/tools' || to === '/tools/pdf' || to === '/tools/image') {
      closeTool();
    }
  };
}

export interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  to: string;
}

export function Link({ to, onClick, children, ...rest }: LinkProps) {
  const navigate = useNavigate();
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented) return;
    if (to.startsWith('/tools')) {
      e.preventDefault();
      navigate(to);
    }
  };
  const href = to.startsWith('http') ? to : `https://b.indiacybercafe.com${to}`;
  return (
    <a href={href} target="_blank" rel="noreferrer" onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
