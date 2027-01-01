import type { ReactNode } from 'react';
import Linkify from 'linkify-react';

interface LinkifyTextProps {
  text: string;
  className?: string;
}

const MARKS = { '*': 'strong', _: 'em', '~': 's' } as const;
// The mark stands at the start of a word and ends one, so that a_b_c and
// links with an underscore stay as they are.
const MARKED = /(^|[\s(*_~"'])([*_~])(?=\S)([^\n]*?\S)\2(?![\p{L}\p{N}])/u;

/** *bold*, _italic_ and ~strike~, as people write them on the phone. */
export function withMarks(text: string): ReactNode {
  const found = MARKED.exec(text);
  if (!found) return text;
  const [all, before, mark, inner] = found;
  const Tag = MARKS[mark as keyof typeof MARKS];
  return (
    <>
      {text.slice(0, found.index) + before}
      <Tag>{withMarks(inner)}</Tag>
      {withMarks(text.slice(found.index + all.length))}
    </>
  );
}

/** Render message text with safe, clickable HTTP(S) and www links. */
export function LinkifyText({ text, className }: LinkifyTextProps) {
  return (
    <Linkify
      as="span"
      className={className}
      options={{
        defaultProtocol: 'https',
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
        className:
          'text-blue-700 underline underline-offset-2 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-200',
        validate: {
          url: (url) => /^https?:\/\//i.test(url) || /^www\./i.test(url),
        },
      }}
    >
      {withMarks(text)}
    </Linkify>
  );
}
