import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="text-base font-bold tracking-tight">
          Sunday Roll
          <span className="ml-1.5 text-xs font-normal text-fd-muted-foreground">Docs</span>
        </span>
      ),
    },
    links: [
      {
        text: 'GitHub',
        url: 'https://github.com/mkteagle/SundayRoll',
        external: true,
      },
    ],
    githubUrl: 'https://github.com/mkteagle/SundayRoll',
  };
}
