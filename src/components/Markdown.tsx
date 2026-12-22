import { memo, Fragment, useState, useEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Copy, WrapText } from 'lucide-react';

const CodeBlock = memo(function CodeBlock({
  language,
  code,
  copy,
}: {
  language: string;
  code: string;
  copy: (text: string) => void;
}) {
  const box = useRef<HTMLPreElement>(null);
  const [wrap, setWrap] = useState(false);
  const [direction, setDirection] = useState<'left' | 'right' | 'both' | 'none'>('none');
  useEffect(() => {
    const el = box.current;
    if (!el || wrap) return;
    function measure() {
      if (!el) return;
      const width = el.scrollWidth - el.clientWidth;
      setDirection(
        width <= 1
          ? 'none'
          : el.scrollLeft <= 1
            ? 'right'
            : el.scrollLeft >= width - 1
              ? 'left'
              : 'both',
      );
    }
    // The code can grow while Orbit is streaming, without a change to the panel width.
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    if (el.firstElementChild) resize.observe(el.firstElementChild);
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      resize.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, [wrap]);
  const canScroll = !wrap && direction !== 'none';
  return (
    <div className="codebox">
      <div className="codehead">
        <span title={language}>{language}</span>
        <button
          type="button"
          aria-label="Quebrar linhas"
          aria-pressed={wrap}
          onClick={() => setWrap(!wrap)}
          title="Quebrar linhas"
        >
          <WrapText /> <span>Quebrar linhas</span>
        </button>
        <button
          type="button"
          onClick={() => copy(code)}
          title="Copiar código"
          aria-label="Copiar código"
        >
          <Copy /> <span>Copiar código</span>
        </button>
      </div>
      <pre
        ref={box}
        className={wrap ? 'wrapped' : ''}
        tabIndex={canScroll ? 0 : undefined}
        aria-label={canScroll ? 'Código com rolagem horizontal' : undefined}
      >
        <code>{code}</code>
      </pre>
      {canScroll && (
        <div className="code-scroll-hint" aria-hidden="true">
          {direction !== 'right' && <ArrowLeft />}
          Role para ver mais
          {direction !== 'left' && <ArrowRight />}
        </div>
      )}
    </div>
  );
});

function inline(text: string): ReactNode[] {
  return text
    .split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|~~[^~\n]+~~|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g)
    .map((s, i) => {
      const link = s.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (link)
        return (
          <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer">
            {link[1]}
          </a>
        );
      return s.startsWith('`') && s.endsWith('`') ? (
        <code key={i}>{s.slice(1, -1)}</code>
      ) : s.startsWith('**') && s.endsWith('**') ? (
        <strong key={i}>{s.slice(2, -2)}</strong>
      ) : s.startsWith('*') && s.endsWith('*') && s.length > 1 ? (
        <em key={i}>{s.slice(1, -1)}</em>
      ) : s.startsWith('~~') && s.endsWith('~~') ? (
        <del key={i}>{s.slice(2, -2)}</del>
      ) : (
        <Fragment key={i}>{s}</Fragment>
      );
    });
}
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((s) => s.trim());
const divider = (line: string) => line.includes('|') && cells(line).every((s) => /^:?-{3,}:?$/.test(s));
function MarkdownContent({ text, copy }: { text: string; copy: (s: string) => void }) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const start = i;
    const line = lines[i++];
    if (!line.trim()) continue;
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      if (i < lines.length) i++;
      const code = body.join('\n');
      blocks.push(
        <CodeBlock
          key={start}
          language={line.trim().slice(3).trim() || 'código'}
          code={code}
          copy={copy}
        />,
      );
      continue;
    }
    if (
      line.includes('|') &&
      i < lines.length &&
      divider(lines[i]) &&
      cells(line).length === cells(lines[i]).length
    ) {
      const head = cells(line),
        align = cells(lines[i++]).map((s) =>
          s.startsWith(':') && s.endsWith(':') ? 'center' : s.endsWith(':') ? 'right' : 'left',
        );
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(cells(lines[i++]));
      }
      blocks.push(
        <div className="md-table-wrap" key={start}>
          <table className="md-table">
            <thead>
              <tr>
                {head.map((s, j) => (
                  <th key={j} style={{ textAlign: align[j] as 'left' | 'right' | 'center' }}>
                    {inline(s)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, j) => (
                <tr key={j}>
                  {head.map((_, k) => (
                    <td key={k} style={{ textAlign: align[k] as 'left' | 'right' | 'center' }}>
                      {inline(r[k] || '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) {
      blocks.push(<hr key={start} />);
      continue;
    }
    const list = /^\s*(?:([-*+])|(\d+)\.)\s+(.+)$/;
    const first = line.match(list);
    if (first) {
      const items = [first[3]];
      while (i < lines.length) {
        const next = lines[i].match(list);
        if (!next || Boolean(next[2]) !== Boolean(first[2])) break;
        items.push(next[3]);
        i++;
      }
      const Tag = first[2] ? 'ol' : 'ul';
      blocks.push(
        <Tag key={start}>
          {items.map((s, j) => (
            <li key={j}>{inline(s)}</li>
          ))}
        </Tag>,
      );
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.+)/);
    if (h) {
      const Tag = h[1].length === 1 ? 'h2' : h[1].length === 2 ? 'h3' : 'h4';
      blocks.push(<Tag key={start}>{inline(h[2])}</Tag>);
    } else if (line.startsWith('> '))
      blocks.push(<blockquote key={start}>{inline(line.slice(2))}</blockquote>);
    else blocks.push(<p key={start}>{inline(line)}</p>);
  }
  return <>{blocks}</>;
}

export const Markdown = memo(MarkdownContent, (a, b) => a.text === b.text && a.copy === b.copy);
