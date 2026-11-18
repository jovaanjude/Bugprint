import type { BugprintEvent } from '@bugprint/core';

type P = { className?: string; title?: string };
const S = ({ children, className, title }: P & { children: React.ReactNode }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={className ?? 'size-3.5'} aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
    {title && <title>{title}</title>}
    {children}
  </svg>
);

export const IconClick = (p: P) => (
  <S {...p}>
    <path d="M5 2.5v8l2.2-2 1.6 3.6 1.6-.7-1.6-3.5H12z" />
  </S>
);
export const IconRequest = (p: P) => (
  <S {...p}>
    <path d="M2 5.5h10M9.5 3l2.5 2.5L9.5 8M14 10.5H4M6.5 8 4 10.5 6.5 13" />
  </S>
);
export const IconError = (p: P) => (
  <S {...p}>
    <path d="M8 2 1.5 13.5h13zM8 6.5v3.2M8 11.6v.1" />
  </S>
);
export const IconState = (p: P) => (
  <S {...p}>
    <ellipse cx="8" cy="4" rx="5" ry="2" />
    <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
  </S>
);
export const IconMark = (p: P) => (
  <S {...p}>
    <path d="M3.5 14V2.5M3.5 3h8l-2 3 2 3h-8" />
  </S>
);
export const IconNav = (p: P) => (
  <S {...p}>
    <circle cx="8" cy="8" r="6" />
    <path d="m10.5 5.5-1.6 3.4-3.4 1.6 1.6-3.4z" />
  </S>
);
export const IconStuck = (p: P) => (
  <S {...p}>
    <circle cx="8" cy="8" r="6" />
    <path d="M6.5 5.5v5M9.5 5.5v5" />
  </S>
);
export const IconFlow = (p: P) => (
  <S {...p}>
    <path d="M4.5 3v10l8-5z" />
  </S>
);
export const IconCheck = (p: P) => (
  <S {...p}>
    <path d="m3 8.5 3 3 7-7" />
  </S>
);
export const IconCross = (p: P) => (
  <S {...p}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </S>
);
export const IconInput = (p: P) => (
  <S {...p}>
    <rect x="1.5" y="4" width="13" height="8" rx="1.5" />
    <path d="M5 6.5v3" />
  </S>
);
export const IconUpload = (p: P) => (
  <S {...p}>
    <path d="M8 10.5V2.5M5 5.5l3-3 3 3M2.5 10v3.5h11V10" />
  </S>
);
export const IconDiff = (p: P) => (
  <S {...p}>
    <path d="M3 6h10M3 10h10M10 3 6 13" />
  </S>
);

export function EventIcon({ ev, className }: { ev: BugprintEvent; className?: string }) {
  switch (ev.type) {
    case 'click':
    case 'submit':
    case 'key':
      return <IconClick className={className} />;
    case 'request':
      return <IconRequest className={className} />;
    case 'error':
      return <IconError className={className} />;
    case 'state':
      return <IconState className={className} />;
    case 'mark':
      return <IconMark className={className} />;
    case 'nav':
      return <IconNav className={className} />;
    case 'stuck':
      return <IconStuck className={className} />;
    case 'flow':
      return <IconFlow className={className} />;
    case 'outcome':
      return ev.outcome === 'success' ? <IconCheck className={className} /> : <IconCross className={className} />;
    case 'input':
      return <IconInput className={className} />;
    default:
      return <IconMark className={className} />;
  }
}
