import { useEffect, useRef, useState } from 'react';
import {
  Download,
  FileImage,
  FileText,
  FolderOpen,
  HardDrive,
  LockKeyhole,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Modal } from './Common';
import { api, gatewayHeaders } from '../core/session';
import '../files22.css';

type Entry = { id: string; name: string; mime: string; created: number; size: number };
type Library = {
  files: Entry[];
  used: number;
  limit: number;
  maxBytes: number;
  maxFiles: number;
};
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const size = (amount: number) => {
  const n = amount < 1024 ? 0 : amount < 1048576 ? 1 : amount < 1073741824 ? 2 : 3;
  return number.format(amount / 1024 ** n) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][n];
};

function encode(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo. Selecione outro.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
}

async function download(file: Entry) {
  const response = await fetch('/api/files/' + file.id, {
    cache: 'no-store',
    headers: gatewayHeaders(),
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401) window.dispatchEvent(new Event('orbit-expired'));
  if (!response.ok || response.headers.get('content-type') !== 'application/octet-stream') {
    throw new Error('Arquivo indisponível. Atualize a lista e tente novamente.');
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export default function FilesPanel({ close }: { close: () => void }) {
  const [library, setLibrary] = useState<Library>();
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState('');
  const [selected, select] = useState<File>();
  const [deleting, confirm] = useState<Entry>();
  const input = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const lock = useRef(false);

  async function run(label: string, task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setPending(label);
    setNote('');
    setError('');
    try {
      await task();
    } catch (err) {
      setError(
        err instanceof Error && err.name === 'Error'
          ? err.message
          : 'Não foi possível concluir a transferência. Confira sua conexão e atualize a lista.',
      );
    } finally {
      lock.current = false;
      setPending('');
    }
  }
  function refresh() {
    return run('Atualizando arquivos…', async () => {
      setLibrary(await api<Library>('files'));
    });
  }
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (deleting) cancel.current?.focus();
  }, [deleting]);

  function choose(file?: File) {
    setError('');
    setNote('');
    confirm(undefined);
    select(undefined);
    if (!library || !file) return;
    if (!file.size || file.size > library.maxBytes) {
      setError('Escolha um arquivo com conteúdo de até ' + size(library.maxBytes) + '.');
    } else if (file.size > library.limit - library.used) {
      setError('Espaço insuficiente. Exclua arquivos ou escolha um arquivo menor.');
    } else select(file);
  }
  function save(file: File) {
    void run('Salvando arquivo…', async () => {
      const data = await encode(file);
      setLibrary(await api<Library>('files/upload', { name: file.name, mime: file.type, data }));
      select(undefined);
      setNote('Arquivo salvo.');
      requestAnimationFrame(() => picker.current?.focus());
    });
  }
  function remove(file: Entry) {
    void run('Excluindo arquivo…', async () => {
      setLibrary(await api<Library>('files/delete', { id: file.id }));
      confirm(undefined);
      setNote('Arquivo excluído. Espaço liberado.');
      requestAnimationFrame(() => picker.current?.focus());
    });
  }
  const busy = !!pending;
  const full = library && (library.used >= library.limit || library.files.length >= library.maxFiles);
  return (
    <Modal title="Meus arquivos" close={close}>
      <div className="file-library">
        <div className="file-summary">
          <HardDrive aria-hidden="true" />
          <strong>
            {library ? size(library.used) + ' de ' + size(library.limit) : 'Armazenamento'}
          </strong>
          <button
            className="icon-btn"
            aria-label="Atualizar arquivos"
            title="Atualizar arquivos"
            disabled={busy}
            onClick={refresh}
          >
            <RefreshCw aria-hidden="true" />
          </button>
        </div>
        {library && (
          <progress
            aria-label="Espaço utilizado"
            value={Math.min(library.used, library.limit)}
            max={library.limit || 1}
            aria-valuetext={size(library.used) + ' de ' + size(library.limit)}
          />
        )}
        <p className="file-privacy">
          <LockKeyhole aria-hidden="true" />
          Os arquivos ficam na sua conta e não são enviados aos modelos de IA.
        </p>
        <input
          ref={input}
          type="file"
          accept=".txt,.md,.pdf,.png,.jpg,.jpeg"
          hidden
          aria-label="Selecionar arquivo"
          onChange={(event) => {
            choose(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        {selected ? (
          <div className="file-decision">
            <span>
              <strong>{selected.name}</strong> · {size(selected.size)}
            </span>
            <button className="primary" onClick={() => save(selected)} disabled={busy}>
              <Upload aria-hidden="true" />
              Salvar arquivo
            </button>
            <button
              className="secondary"
              onClick={() => {
                choose();
                requestAnimationFrame(() => picker.current?.focus());
              }}
              disabled={busy}
            >
              <X aria-hidden="true" />
              Cancelar
            </button>
          </div>
        ) : (
          library && (
            <div className="file-add">
              <button
                className="primary"
                ref={picker}
                disabled={busy || full || !!deleting}
                onClick={() => input.current?.click()}
                aria-describedby="file-limits"
              >
                <Upload aria-hidden="true" />
                Adicionar arquivo
              </button>
              <small id="file-limits">
                {full
                  ? 'Limite atingido. Libere espaço ou solicite mais armazenamento.'
                  : 'TXT, MD, PDF, PNG ou JPG até ' + size(library.maxBytes)}
              </small>
            </div>
          )
        )}
        <div role="status">{pending || note}</div>
        {error && <p role="alert">{error}</p>}
        {library && (
          <>
            <div className="file-count">
              <strong>
                {library.files.length === 1 ? '1 arquivo' : library.files.length + ' arquivos'}
              </strong>
              <small>{size(Math.max(0, library.limit - library.used))} livres</small>
            </div>
            {!library.files.length ? (
              <div className="file-empty">
                <FolderOpen aria-hidden="true" />
                <strong>Você ainda não salvou arquivos.</strong>
                <p>Adicione um arquivo para baixá-lo em outro dispositivo.</p>
              </div>
            ) : (
              <ul aria-label="Arquivos salvos">
                {library.files.map((file) => {
                  const Symbol = file.mime.startsWith('image/') ? FileImage : FileText;
                  return (
                    <li key={file.id}>
                      <Symbol aria-hidden="true" />
                      <div className="file-name">
                        <strong>{file.name}</strong>
                        <small>
                          {size(file.size)} · {date.format(file.created)}
                        </small>
                      </div>
                      <button
                        className="icon-btn"
                        aria-label={'Baixar ' + file.name}
                        title="Baixar"
                        onClick={() => run('Baixando arquivo…', () => download(file))}
                        disabled={busy || !!deleting}
                      >
                        <Download aria-hidden="true" />
                      </button>
                      <button
                        className="icon-btn"
                        aria-label={'Excluir ' + file.name}
                        title="Excluir"
                        disabled={busy || !!deleting || !!selected}
                        onClick={() => {
                          confirm(file);
                          setNote('');
                          setError('');
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                      </button>
                      {deleting?.id === file.id && (
                        <div className="file-decision" role="group" aria-label="Confirmar exclusão">
                          <span>
                            Excluir <strong>{file.name}</strong> definitivamente?
                          </span>
                          <button
                            ref={cancel}
                            className="secondary"
                            disabled={busy}
                            onClick={(e) => {
                              const trigger = e.currentTarget.parentElement
                                ?.previousElementSibling as HTMLButtonElement;
                              confirm(undefined);
                              requestAnimationFrame(() => trigger?.focus());
                            }}
                          >
                            Cancelar
                          </button>
                          <button
                            className="secondary file-remove"
                            disabled={busy}
                            onClick={() => remove(file)}
                          >
                            Excluir arquivo
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
