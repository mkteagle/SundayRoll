import { CodeBlock, Pre } from 'fumadocs-ui/components/codeblock';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import type { MDXComponents } from 'mdx/types';

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    table: (props) => (
      <div className="relative overflow-auto prose-no-margin my-6" tabIndex={0}>
        <table {...props} />
      </div>
    ),
    pre: ({ children, ...props }) => (
      <CodeBlock {...props} viewportProps={{ 'aria-label': props.title || 'Code example' }}>
        <Pre>{children}</Pre>
      </CodeBlock>
    ),
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
