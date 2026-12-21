import { useRef, useState, type FormEvent } from 'react';
import { BadgeCheck, LogOut, Camera, UserRound, ShieldCheck } from 'lucide-react';
import { Password } from './Auth';
import { api, changedAccount, type User } from '../core/session';
import { Modal } from './Common';
import { sdk } from '../core/puter';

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

export function Profile({
  user,
  onUser,
  close,
  busy,
  puter,
  connect,
}: {
  user: User;
  onUser: (u: User) => void;
  close: () => void;
  busy: boolean;
  puter: boolean;
  connect: () => void;
}) {
  const [name, setName] = useState(user.name),
    [avatar, setAvatar] = useState(user.avatar);
  const [password, show] = useState(false),
    [error, fail] = useState(''),
    [note, info] = useState(''),
    [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function save(e?: FormEvent<HTMLFormElement>) {
    e?.preventDefault();
    if (loading) return;
    fail('');
    info('');
    setLoading(true);
    try {
      if (e && !password) {
        const { user: next } = await api<{ user: User }>('auth/profile', { name, avatar });
        onUser(next);
        setName(next.name);
        info('Perfil atualizado.');
      } else {
        if (e) await api('auth/password', Object.fromEntries(new FormData(e.currentTarget)));
        else await api('auth/logout', {});
        document.documentElement.dataset.expired = 'true';
        changedAccount();
        try {
          if (window.puter?.auth?.isSignedIn())
            await Promise.race([
              Promise.resolve(sdk().auth.signOut()),
              new Promise((r) => setTimeout(r, 1200)),
            ]);
        } catch {}
        history.replaceState(null, '', e ? '/#login&updated' : '/#login');
        location.reload();
      }
    } catch (err) {
      fail((err as Error).message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <Modal title="Meu perfil" close={close}>
      <div className="profile-head">
        <Portrait user={{ ...user, avatar }} />
        <div>
          <strong>{user.name}</strong>
          <span>{user.email}</span>
          <small>
            <BadgeCheck />
            E-mail confirmado
          </small>
        </div>
      </div>
      <div className="profile-tabs">
        {['Perfil', 'Segurança'].map((label, i) => (
          <button
            key={label}
            disabled={loading}
            aria-pressed={password === !!i}
            onClick={() => {
              show(!!i);
              fail('');
              info('');
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <form onSubmit={save} className="profile-form">
        {password ? (
          <>
            <Password id="currentPassword" label="Senha atual" login />
            <Password label="Nova senha" />
            <p>Alterar a senha encerra as sessões em todos os dispositivos.</p>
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
                <button type="button" className="secondary" onClick={() => setAvatar('')}>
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
        {error && (
          <div role="alert" className="auth-error">
            {error}
          </div>
        )}
        {note && (
          <div role="status" className="success">
            <ShieldCheck />
            {note}
          </div>
        )}
        <button
          type="submit"
          disabled={loading || busy || (!password && !name.trim())}
          className="primary"
        >
          {password ? 'Alterar senha' : 'Salvar alterações'}
        </button>
      </form>
      <div className="profile-foot">
        <button className="secondary" disabled={busy || loading} onClick={connect}>
          {puter ? 'Desconectar Puter' : 'Conectar Puter'}
        </button>
        <button className="secondary sign-out" disabled={busy || loading} onClick={() => void save()}>
          <LogOut />
          Sair da conta
        </button>
      </div>
      <p>
        O Puter é opcional e usa uma conta externa neste navegador. Desconecte-o antes de compartilhar o
        dispositivo.
      </p>
    </Modal>
  );
}
