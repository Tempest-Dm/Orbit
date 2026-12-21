import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CircleCheck,
  CircleAlert,
  Copy,
  Download,
  LoaderCircle,
  MessageSquare,
  RotateCcw,
  Square,
  SquareStop,
} from 'lucide-react';
import { Modal } from './Common';
import { Markdown } from './Markdown';
import { canCompare, readPrefs } from '../core/advanced';
import { streamGateway } from '../core/gateway';
import { errorText } from '../core/puter';
import { download } from '../core/storage';
import type { Model } from '../core/types';

const letters = ['A', 'B'];
const states = {
  'Em andamento': LoaderCircle,
  Concluído: CircleCheck,
  Interrompido: SquareStop,
  Falha: CircleAlert,
};
type Status = keyof typeof states;
type Result = { model: Model; text: string; status: Status; ms: number; error?: string };
function StatusIcon({ status }: { status: Status }) {
  const Glyph = states[status];
  return <Glyph className="compare-indicator" aria-hidden="true" />;
}

function pending(model: Model): Result {
  return { model, text: '', status: 'Em andamento', ms: 0 };
}

export function ComparePanel({
  catalog,
  close,
  system,
}: {
  catalog: Model[];
  close: () => void;
  system: string;
}) {
  const prefs = readPrefs();
  const options = catalog.filter((m) => canCompare(m, prefs));
  const [ids, setIds] = useState(() => options.slice(0, 2).map((m) => m.id));
  const [prompt, setPrompt] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState('');
  const controller = useRef<AbortController | null>(null);
  const dismiss = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const responseRefs = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(
    () => () => {
      controller.current?.abort();
      clearTimeout(dismiss.current);
    },
    [],
  );

  const selected = ids.map((id) => options.find((m) => m.id === id));
  const missing = selected.length < 2 || selected.some((m) => !m);
  const duplicate = ids[0] === ids[1];
  const invalid = missing || duplicate;
  const hasResults = results.length > 0;
  const edited = hasResults && prompt.trim() !== submitted;
  const changed = results.some((r, i) => r.model.id !== ids[i]);
  const waiting = results.flatMap((r, i) => (r.status === 'Em andamento' ? [letters[i]] : []));
  const busy = waiting.length > 0;
  const completed = results.filter((r) => r.status === 'Concluído').length;
  const progress =
    completed === 1
      ? '1 de 2 respostas concluídas'
      : completed === 2
        ? '2 de 2 respostas concluídas'
        : busy
          ? 'Aguardando respostas'
          : 'Nenhuma resposta concluída';

  // Preserve the submitted models and question when the user edits the next draft.
  // A retry is explicit and only replays the failed or interrupted side.
  async function compare(retry?: number) {
    if (controller.current) return;
    let question: string;
    let next: Result[];
    if (retry === undefined) {
      const [a, b] = selected;
      if (!a || !b || invalid || !prompt.trim()) return;
      question = prompt.trim();
      next = [pending(a), pending(b)];
      setSubmitted(question);
    } else {
      const last = results[retry];
      if (!last || !['Falha', 'Interrompido'].includes(last.status)) return;
      question = submitted;
      next = results.map((r, i) => (i === retry ? pending(r.model) : r));
    }
    const c = new AbortController();
    controller.current = c;
    setNotice('');
    setResults(next);
    const context = [
      ...(system.trim() ? [{ role: 'system' as const, content: system.trim() }] : []),
      { role: 'user' as const, content: question },
    ];
    try {
      await Promise.all(
        next.map(async (result, i) => {
          if (retry !== undefined && i !== retry) return;
          responseRefs.current[i]?.scrollTo(0, 0);
          const start = performance.now();
          let text = '';
          let failure = '';
          let timer: ReturnType<typeof setTimeout> | undefined;
          const patch = (status: Status) => {
            timer = undefined;
            const snapshot = {
              model: result.model,
              text,
              status,
              ms: Math.round(performance.now() - start),
              error: failure,
            };
            setResults((old) => old.map((r, j) => (j === i ? snapshot : r)));
          };
          try {
            await streamGateway(
              context,
              result.model.id,
              c.signal,
              (chunk) => {
                text += chunk;
                if (timer === undefined) timer = setTimeout(() => patch('Em andamento'), 80);
              },
              () => {},
              prefs,
            );
            if (!text.trim() && !c.signal.aborted) throw Error('O modelo enviou uma resposta vazia.');
          } catch (e) {
            if (!c.signal.aborted) failure = errorText(e) || 'Não foi possível gerar a resposta.';
          } finally {
            clearTimeout(timer);
            patch(c.signal.aborted ? 'Interrompido' : failure ? 'Falha' : 'Concluído');
          }
        }),
      );
    } finally {
      controller.current = null;
    }
  }

  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Texto copiado.');
    } catch {
      setNotice('Selecione o texto para copiar manualmente.');
    }
    clearTimeout(dismiss.current);
    dismiss.current = setTimeout(() => setNotice(''), 2600);
  }, []);
  function save() {
    const blocks = results.map((r, i) =>
      [
        '## Modelo ' + letters[i] + ' · ' + r.model.name,
        r.status + ' · ' + r.ms + ' ms',
        r.error,
        r.text && r.status !== 'Concluído' ? '**Resposta parcial**' : '',
        r.text,
      ]
        .filter(Boolean)
        .join('\n\n'),
    );
    download(
      'orbit-comparison.md',
      ['# Comparação do Orbit', submitted, ...blocks].join('\n\n'),
      'text/markdown',
    );
  }

  return (
    <Modal
      title="Comparar modelos"
      workspace
      close={() => {
        controller.current?.abort();
        close();
      }}
    >
      <div className="compare-workspace" data-results={hasResults}>
        <section className="compare-prompt">
          <div className="compare-heading">
            <label htmlFor="compare-prompt">
              {edited ? 'Rascunho' : hasResults ? 'Pergunta enviada' : 'Pergunta para os dois modelos'}
            </label>
            {hasResults && <span role="status">{progress}</span>}
          </div>
          <textarea
            id="compare-prompt"
            className="field"
            rows={2}
            placeholder="O que você quer comparar?"
            value={prompt}
            readOnly={busy}
            onChange={(e) => setPrompt(e.target.value)}
          />
          {edited && (
            <div className="compare-submitted" tabIndex={0} role="region" aria-label="Pergunta enviada">
              <strong>Pergunta enviada</strong> {submitted}
            </div>
          )}
          <div className="compare-actions">
            <span className="tool-status" role="status">
              {notice ||
                (missing
                  ? 'Ative pelo menos dois modelos no gateway.'
                  : duplicate
                    ? 'Escolha dois modelos diferentes.'
                    : edited || changed
                      ? 'Os resultados são da comparação anterior.'
                      : !hasResults
                        ? 'Duas solicitações, sem o histórico do chat.'
                        : '')}
            </span>
            <div className="modal-controls">
              {hasResults && !busy && (
                <button className="secondary" onClick={save}>
                  <Download /> Exportar
                </button>
              )}
              <button
                className="primary"
                disabled={!busy && (!prompt.trim() || invalid)}
                onClick={() => (busy ? controller.current?.abort() : void compare())}
              >
                {busy ? (
                  <>
                    <Square /> Interromper {waiting.length === 1 ? waiting[0] : 'ambos'}
                  </>
                ) : (
                  'Comparar'
                )}
              </button>
            </div>
          </div>
        </section>
        {hasResults && (
          <div className="compare-choices" role="group" aria-label="Escolher resposta para leitura">
            {results.map((r, i) => (
              <button
                key={i}
                aria-pressed={active === i}
                aria-controls={'compare-card-' + i}
                data-status={r.status}
                onClick={() => setActive(i)}
              >
                <strong>
                  {letters[i]} · {r.model.name.replace(/^(Google|Groq|Cloudflare|OpenRouter) · /, '')}
                </strong>
                <span>
                  <StatusIcon status={r.status} />
                  {r.status}
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="compare-columns">
          {letters.map((letter, i) => {
            const r = results[i];
            const m = selected[i];
            const failed = r?.status === 'Interrompido' || r?.status === 'Falha';
            const partial = failed && !!r.text;
            return (
              <article
                className="compare-model"
                data-active={active === i}
                data-status={r?.status}
                data-original={r && r.model.id === m?.id}
                id={'compare-card-' + i}
                key={i}
                aria-label={'Modelo ' + letter}
              >
                <header>
                  <span className="model-index">{letter}</span>
                  <label>
                    <span>{r && r.model.id !== m?.id ? 'Próxima escolha' : 'Modelo ' + letter}</span>
                    <select
                      className="field"
                      aria-label={'Modelo ' + letter}
                      value={ids[i] || ''}
                      disabled={busy}
                      onChange={(e) => {
                        const choices = [...ids];
                        choices[i] = e.target.value;
                        setIds(choices);
                      }}
                    >
                      {!m && <option value="">Selecione um modelo</option>}
                      {options.map((option) => (
                        <option value={option.id} key={option.id}>
                          {option.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </header>
                <div className="compare-status" role="status" aria-label={'Estado de ' + letter}>
                  <span>
                    {r && <StatusIcon status={r.status} />}
                    {r?.status || 'Aguardando pergunta'}
                  </span>
                  {r && r.model.id !== m?.id && <strong>Resposta de {r.model.name}</strong>}
                  {r && r.status !== 'Em andamento' && <time>{r.ms} ms</time>}
                </div>
                <div
                  className="compare-response bubble"
                  ref={(node) => {
                    responseRefs.current[i] = node;
                  }}
                  tabIndex={r?.text || failed ? 0 : undefined}
                  role="region"
                  aria-label={'Resposta de ' + letter}
                >
                  {failed && (
                    <div className="compare-failure" role="status">
                      <strong>
                        {r.error
                          ? 'Falha na resposta de ' + letter
                          : 'Resposta de ' + letter + ' interrompida'}
                      </strong>
                      {r.error && <span>{r.error}</span>}
                    </div>
                  )}
                  {r?.text ? (
                    <Markdown text={r.text} copy={copy} />
                  ) : (
                    !failed && (
                      <div className="compare-empty">
                        {r ? <LoaderCircle className="compare-indicator" /> : <MessageSquare />}
                        <span>
                          {r ? 'Aguardando resposta…' : 'A resposta de ' + letter + ' aparecerá aqui.'}
                        </span>
                      </div>
                    )
                  )}
                </div>
                {r && (
                  <footer>
                    {failed && (
                      <button className="secondary" disabled={busy} onClick={() => void compare(i)}>
                        <RotateCcw /> Repetir {letter}
                      </button>
                    )}
                    {r.text && (
                      <button className="secondary" onClick={() => void copy(r.text)}>
                        <Copy /> Copiar {partial || r.status === 'Em andamento' ? 'parcial' : 'resposta'}{' '}
                        de {letter}
                      </button>
                    )}
                  </footer>
                )}
              </article>
            );
          })}
        </div>
        <footer className="tool-note">
          As respostas ficam apenas nesta janela. Exporte a comparação antes de fechar para guardá-la.
        </footer>
      </div>
    </Modal>
  );
}
