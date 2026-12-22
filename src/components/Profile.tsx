import { useRef, useState, type FormEvent } from 'react';
import {
  BadgeCheck,
  LogOut,
  Camera,
  UserRound,
  ShieldCheck,
  RefreshCw,
  Download,
  Trash2,
} from 'lucide-react';
import { Password } from './Auth';
import { api, changedAccount, localKey, type User } from '../core/session';
import { Modal } from './Common';
import { sdk } from '../core/puter';
import { APPEARANCE_KEY, readAppearance } from '../core/appearance';
import { readPrefs } from '../core/advanced';
import '../account22.css';

export function Portrait({ user }: { user: User }) {
  return (
    <span className="portrait" aria-hidden="true">
      {user.avatar ? (
        <img src={user.avatar} alt="" />
      ) : (
        user.name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((w) => Array.from(w)[0])
          .join('')
          .toUpperCase()
      )}
    </span>
  );
}
async function avatarOf(file: File) {
  if (file.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw Error();
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 240;
  canvas
    .getContext('2d')!
    .drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 240, 240);
  img.close();
  return canvas.toDataURL('image/jpeg', 0.86);
}

const categories = ['Perfil', 'Segurança', 'Sessões', 'Dados'] as const;
type Section = (typeof categories)[number];
type Sessions = {
  sessions: { id: string; created: number; lastSeen: number; expires: number; current: boolean }[];
  events: { action: string; created: number }[];
};
const eventNames: Record<string, string> = {
  'admin.suspend': 'Conta suspensa pela administração',
  'admin.reactivate': 'Conta reativada pela administração',
  'admin.role': 'Permissões alteradas pela administração',
  'admin.limits': 'Cotas alteradas pela administração',
  'account.verified': 'E-mail confirmado',
  'account.exported': 'Dados exportados',
  'password.changed': 'Senha alterada',
  'password.reset': 'Senha redefinida',
  'profile.updated': 'Perfil atualizado',
  'challenge.failed': 'Senha incorreta ao confirmar uma alteração ou exportação',
  'session.started': 'Acesso à conta',
  'session.ended': 'Saída da conta',
  'session.revoked': 'Sessão encerrada à distância',
  'sessions.revoked': 'Outras sessões encerradas',
};
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

async function endAccess(reason: 'logout' | 'password' | 'delete') {
  document.documentElement.dataset.expired = 'true';
  if (reason === 'delete') {
    try {
      // Leave legacy data and other accounts untouched.
      localStorage.removeItem(localKey(APPEARANCE_KEY));
      localStorage.removeItem(localKey('orbit-gateway-v13'));
      sessionStorage.removeItem(localKey('orbit-boot-shown-v2'));
    } catch {}
  }
  changedAccount();
  try {
    if (window.puter?.auth?.isSignedIn())
      await Promise.race([
        Promise.resolve(sdk().auth.signOut()),
        new Promise((r) => setTimeout(r, 1200)),
      ]);
  } catch {}
  history.replaceState(null, '', reason === 'password' ? '/#login&updated' : '/#login');
  location.reload();
}

function downloadPersonalData(data: object) {
  const localPreferences = { appearance: readAppearance(), gateway: readPrefs() };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify({ ...data, localPreferences })], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'orbit-dados-pessoais.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function Profile({
  user,
  onUser,
  close,
  busy,
  unsaved = false,
  puter,
  connect,
}: {
  user: User;
  onUser: (u: User) => void;
  close: () => void;
  busy: boolean;
  unsaved?: boolean;
  puter: boolean;
  connect: () => void;
}) {
  const [name, setName] = useState(user.name),
    [avatar, setAvatar] = useState(user.avatar);
  const [section, choose] = useState<Section>('Perfil');
  const [deleting, setDeleting] = useState(false);
  const [activity, setActivity] = useState<Sessions>();
  const [error, fail] = useState(''),
    [note, info] = useState(''),
    [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const blocked = busy || loading;
  function clearMessages() {
    fail('');
    info('');
  }
  function confirmExit(action: string) {
    return (
      !unsaved ||
      window.confirm(
        'Há alterações no histórico desta aba que ainda não foram salvas. ' +
          'Para guardá-las, cancele e escolha “Baixar cópia local” na conversa.\n\n' +
          action +
          ' e perder as alterações pendentes?',
      )
    );
  }
  async function run(operation: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    clearMessages();
    setLoading(true);
    try {
      await operation();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }

  function refresh(revoke?: { id: string } | { others: true }) {
    void run(async () => {
      const result = await api<Sessions>(revoke ? 'auth/revoke' : 'auth/sessions', revoke ?? {});
      setActivity(result);
      if (revoke) info('Acesso encerrado. Esta sessão continua ativa.');
    });
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (blocked) return;
    if (section === 'Segurança' && !confirmExit('Alterar a senha')) return;
    if (deleting && !confirmExit('Excluir a conta definitivamente')) return;
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    if (section !== 'Perfil') form.reset();
    void run(async () => {
      if (section === 'Perfil') {
        const { user: next } = await api<{ user: User }>('auth/profile', { name, avatar });
        onUser(next);
        setName(next.name);
        info('Perfil atualizado.');
      } else if (section === 'Dados' && !deleting) {
        const data = await api<object>('auth/export', values);
        downloadPersonalData(data);
        info('Download solicitado. Guarde o arquivo em um local seguro.');
      } else {
        const action = deleting ? 'delete' : 'password';
        await api('auth/' + action, values);
        await endAccess(action);
      }
    });
  }
  const feedback = (
    <>
      {error && (
        <div role="alert" className="auth-error">
          {error}
        </div>
      )}
      {note && (
        <div role="status" className="success">
          <ShieldCheck aria-hidden />
          {note}
        </div>
      )}
      {loading && (
        <span className="account-progress" role="status">
          Aguarde…
        </span>
      )}
    </>
  );
  return (
    <Modal title="Meu perfil" close={close}>
      <div className="profile-head">
        <Portrait user={{ ...user, avatar }} />
        <div>
          <strong>{user.name}</strong>
          <span>{user.email}</span>
          <small>
            <BadgeCheck aria-hidden />
            E-mail confirmado
          </small>
        </div>
      </div>
      <div className="profile-tabs account-tabs" role="group" aria-label="Seções do perfil">
        {categories.map((label) => (
          <button
            key={label}
            disabled={loading}
            aria-pressed={section === label}
            onClick={() => {
              choose(label);
              setDeleting(false);
              clearMessages();
              if (label === 'Sessões') {
                setActivity(undefined);
                refresh();
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {section === 'Sessões' ? (
        <section className="account-sessions" aria-label="Sessões ativas">
          <div className="account-row">
            <h3>Sessões ativas</h3>
            <button className="secondary" onClick={() => refresh()} disabled={loading}>
              <RefreshCw aria-hidden /> Atualizar
            </button>
          </div>
          {feedback}
          {activity && (
            <>
              <ul>
                {activity.sessions.map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>{item.current ? 'Esta sessão' : 'Sessão ' + item.id.slice(0, 8)}</strong>
                      <small>Início em {dateTime.format(item.created)}</small>
                      <small>Última atividade em {dateTime.format(item.lastSeen)}</small>
                      <small>Expira em {dateTime.format(item.expires)}</small>
                    </div>
                    {!item.current && (
                      <button
                        className="secondary"
                        disabled={loading}
                        onClick={() => refresh({ id: item.id })}
                        aria-label={'Encerrar sessão ' + item.id.slice(0, 8)}
                      >
                        Encerrar
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {activity.sessions.length > 1 && (
                <button
                  className="secondary"
                  disabled={loading}
                  onClick={() => refresh({ others: true })}
                >
                  Encerrar outras sessões
                </button>
              )}
              <details>
                <summary>Atividade de segurança recente</summary>
                <ul>
                  {activity.events.map((event, i) => (
                    <li key={i}>
                      <div>
                        {eventNames[event.action] ?? 'Atualização da conta'}
                        <small>{dateTime.format(event.created)}</small>
                      </div>
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </section>
      ) : (
        <form key={section + deleting} onSubmit={submit} className="profile-form account-form">
          {section === 'Segurança' ? (
            <>
              <Password id="currentPassword" label="Senha atual" login />
              <Password label="Nova senha" />
              <p>Alterar a senha encerra as sessões em todos os dispositivos.</p>
            </>
          ) : section === 'Dados' ? (
            <>
              {deleting ? (
                <>
                  <h3 className="account-warning">Excluir a conta definitivamente</h3>
                  <p id="delete-warning">
                    Você perderá suas conversas, arquivos e acesso ao Orbit em todos os dispositivos.
                    Esta ação é irreversível e não exclui contas externas.
                  </p>
                  <div className="auth-field">
                    <label htmlFor="confirmation">Digite EXCLUIR para confirmar</label>
                    <input
                      className="field"
                      id="confirmation"
                      name="confirmation"
                      autoComplete="off"
                      autoFocus
                      aria-describedby="delete-warning"
                      required
                      maxLength={7}
                      pattern="EXCLUIR"
                    />
                  </div>
                </>
              ) : (
                <>
                  <h3>Exportar meus dados</h3>
                  <p>
                    O JSON inclui perfil, histórico salvo no servidor, preferências deste navegador, uso,
                    sessões e a lista de arquivos. Baixe o conteúdo de cada arquivo separadamente na área
                    de arquivos.
                  </p>
                  {unsaved && (
                    <p role="status">
                      As alterações pendentes ficam fora desta exportação. Na conversa, escolha “Baixar
                      cópia local” para guardá-las.
                    </p>
                  )}
                </>
              )}
              <Password id="currentPassword" label="Senha atual" login />
            </>
          ) : (
            <>
              <div className="backup-row">
                <input
                  ref={input}
                  type="file"
                  accept="image/jpeg,image/webp,image/png"
                  hidden
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    fail('');
                    info('');
                    setLoading(true);
                    try {
                      setAvatar(await avatarOf(file));
                    } catch {
                      fail('Use uma imagem PNG, JPEG ou WebP de até 8 MB.');
                    } finally {
                      setLoading(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className="secondary"
                  onClick={() => input.current?.click()}
                  disabled={loading}
                >
                  <Camera />
                  Alterar foto
                </button>
                {avatar && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={loading}
                    onClick={() => {
                      clearMessages();
                      setAvatar('');
                    }}
                  >
                    Remover
                  </button>
                )}
              </div>
              <div className="auth-field">
                <label htmlFor="profileName">Nome</label>
                <div className="auth-input">
                  <UserRound />
                  <input
                    required
                    disabled={loading}
                    maxLength={80}
                    id="profileName"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      info('');
                    }}
                  />
                </div>
              </div>
            </>
          )}
          {feedback}
          {deleting && (
            <button
              className="secondary"
              type="button"
              disabled={loading}
              onClick={() => {
                setDeleting(false);
                clearMessages();
              }}
            >
              Cancelar exclusão
            </button>
          )}
          <button
            type="submit"
            disabled={blocked || (section === 'Perfil' && !name.trim())}
            className={deleting ? 'account-delete' : 'primary'}
          >
            {section === 'Perfil' ? (
              'Salvar alterações'
            ) : section === 'Segurança' ? (
              'Alterar senha'
            ) : deleting ? (
              <>
                <Trash2 aria-hidden />
                Excluir definitivamente
              </>
            ) : (
              <>
                <Download aria-hidden />
                Exportar dados
              </>
            )}
          </button>
          {section === 'Dados' &&
            !deleting &&
            (user.role === 'owner' ? (
              <p>Para excluir esta conta, transfira antes a administração principal do Orbit.</p>
            ) : (
              <button
                className="secondary sign-out"
                type="button"
                disabled={blocked}
                onClick={() => {
                  clearMessages();
                  setDeleting(true);
                }}
              >
                <Trash2 aria-hidden />
                Excluir minha conta
              </button>
            ))}
        </form>
      )}
      {!deleting && (
        <>
          <div className="profile-foot">
            <button className="secondary" disabled={blocked} onClick={connect}>
              {puter ? 'Desconectar Puter' : 'Conectar Puter'}
            </button>
            <button
              className="secondary sign-out"
              disabled={blocked}
              onClick={() => {
                if (!confirmExit('Sair da conta')) return;
                void run(async () => {
                  await api('auth/logout', {});
                  await endAccess('logout');
                });
              }}
            >
              <LogOut aria-hidden />
              Sair da conta
            </button>
          </div>
          <p>
            O Puter é opcional e usa uma conta externa neste navegador. Desconecte-o antes de
            compartilhar o dispositivo.
          </p>
        </>
      )}
    </Modal>
  );
}
