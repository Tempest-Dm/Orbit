import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  Mail,
  UserRound,
  LockKeyhole,
  Eye,
  EyeOff,
  LoaderCircle,
  MailCheck,
  MailWarning,
  ShieldCheck,
  CircleAlert,
  Moon,
  Sun,
} from 'lucide-react';
import { api, changedAccount, RequestError } from '../core/session';
import { signInTheme } from '../core/signInTheme';
import { Modal } from './Common';

export function Brand() {
  return (
    <span className="wordmark">
      <img src="/orbit.svg" alt="" />
      Orbit
    </span>
  );
}
function AuthError({ message }: { message: string }) {
  return (
    <div id="form-error" tabIndex={-1} className="auth-error" role="alert">
      <CircleAlert aria-hidden />
      <span>{message}</span>
    </div>
  );
}
export function Password({
  label = 'Senha',
  id = 'password',
  placeholder,
  login = false,
  error = '',
}: {
  label?: string;
  id?: string;
  placeholder?: string;
  login?: boolean;
  error?: string;
}) {
  const [visible, show] = useState(false);
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="auth-input">
        <LockKeyhole />
        <input
          autoComplete={login ? 'current-password' : 'new-password'}
          type={visible ? 'text' : 'password'}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? 'form-error' : undefined}
          name={id}
          id={id}
          required
          minLength={10}
          maxLength={128}
          placeholder={placeholder || (login ? 'Sua senha' : 'Mínimo de 10 caracteres')}
        />
        <button
          type="button"
          className="reveal"
          onClick={() => show(!visible)}
          aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </div>
      {error && <AuthError message={error} />}
    </div>
  );
}
const copy = {
  register: ['Crie sua conta', 'Comece a explorar o Orbit com seu e-mail.', 'Criar conta'],
  login: ['Boas-vindas de volta', 'Entre para continuar suas conversas.', 'Entrar'],
  forgot: ['Recuperar senha', 'Informe seu e-mail para receber um link de recuperação.', 'Enviar link'],
  reset: ['Nova senha', 'Crie uma nova senha para voltar a acessar o Orbit.', 'Salvar nova senha'],
  verify: [
    'Confirme seu e-mail',
    'Confirme que foi você quem solicitou esta conta no Orbit.',
    'Confirmar e-mail',
  ],
  sent: [
    'Confira seu e-mail',
    'Se o endereço ainda não estiver confirmado, use o link de ativação que enviamos.',
    'Ir para o login',
  ],
  requested: [
    'Confira seu e-mail',
    'Se houver uma conta confirmada, você receberá um link para trocar sua senha.',
    'Voltar ao login',
  ],
  resend: ['Reenviar confirmação', 'Informe o endereço usado para criar sua conta.', 'Enviar novo link'],
};
type Screen = keyof typeof copy;
type Field = 'name' | 'email' | 'password';
export function Auth({ link }: { link: URLSearchParams }) {
  const [theme, setTheme] = useState(signInTheme);
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const [invalid, setInvalid] = useState<Field | ''>('');
  const [invalidLink, setInvalidLink] = useState(false);
  const [screen, set] = useState<Screen>(
    link.has('verify')
      ? 'verify'
      : link.has('reset')
        ? 'reset'
        : link.has('login')
          ? 'login'
          : 'register',
  );
  const [email, setEmail] = useState(''),
    [pending, wait] = useState(false),
    [error, fail] = useState(''),
    [note, info] = useState(link.has('updated') ? 'Senha atualizada. Entre novamente.' : '');
  const [dialog, open] = useState<'Privacidade' | 'Ajuda' | null>(null);
  const [title, subtitle, action] = copy[screen];
  const login = screen === 'login',
    register = screen === 'register',
    sent = screen === 'sent' || screen === 'requested';
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    const page = heading.current?.closest('.auth-page');
    if (page) page.scrollTop = 0;
  }, [screen]);
  useLayoutEffect(() => {
    if (!error) return;
    const target = document.getElementById(invalid || 'form-error');
    target?.focus();
    (target?.closest('.auth-field') || target)?.scrollIntoView({ block: 'nearest' });
  }, [error, invalid]);
  function toggleTheme() {
    const next = theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try {
      localStorage.setItem('orbit-sign-in-theme', next);
    } catch {}
  }
  function go(page: Screen, message = '') {
    setInvalid('');
    setInvalidLink(false);
    fail('');
    info(message);
    set(page);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || inFlight.current) return;
    if (sent) return go('login');
    if (invalidLink) return go(screen === 'verify' ? 'resend' : 'forgot');
    const form = e.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const invalidField = (id: Field, message: string) => {
      setInvalid(id);
      fail(message);
      if (error === message) document.getElementById(id)?.focus();
    };
    if (register && !String(fields.name).trim()) return invalidField('name', 'Digite seu nome.');
    const address = form.querySelector<HTMLInputElement>('#email');
    if (address) {
      if (!address.value.trim()) return invalidField('email', 'Digite seu e-mail.');
      if (address.validity.typeMismatch || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address.value))
        return invalidField('email', 'Digite um e-mail válido, como voce@exemplo.com.');
    }
    const secret = form.querySelector<HTMLInputElement>('#password');
    if (secret && (!secret.value.trim() || secret.value.length < 10 || secret.value.length > 128))
      return invalidField('password', 'Digite uma senha de 10 a 128 caracteres.');
    inFlight.current = true;
    setInvalid('');
    wait(true);
    fail('');
    info('');
    try {
      await api('auth/' + screen, { ...fields, token: link.get(screen) ?? undefined });
      if (login) {
        changedAccount();
        location.reload();
        return;
      }
      if (screen === 'reset') changedAccount();
      if (screen === 'verify' || screen === 'reset')
        go(
          'login',
          screen === 'verify'
            ? 'E-mail confirmado! Entre para começar.'
            : 'Senha alterada. Entre com a nova senha.',
        );
      else go(screen === 'forgot' ? 'requested' : 'sent');
    } catch (e) {
      if (e instanceof RequestError && e.code === 'UNVERIFIED') go('resend', e.message);
      else {
        if (secret) secret.value = '';
        if (e instanceof RequestError) {
          if (login && e.status === 401) setInvalid('password');
          if (e.status === 400) {
            if (
              (screen === 'verify' || screen === 'reset') &&
              (e.code === 'INVALID_LINK' || e.message.startsWith('Link inválido ou expirado'))
            ) {
              setInvalidLink(true);
            } else if (address && e.message === 'Informe um e-mail válido.') {
              setInvalid('email');
            } else if (register && e.message.startsWith('Informe um nome')) {
              setInvalid('name');
            } else if (secret && e.message.startsWith('A senha deve ter')) {
              setInvalid('password');
            }
          }
        }
        fail((e as Error).message);
      }
    } finally {
      inFlight.current = false;
      wait(false);
    }
  }
  return (
    <main className="auth-page" data-auth-theme={theme}>
      <div className="auth-side">
        <header>
          <Brand />
          <button
            type="button"
            className="auth-theme"
            aria-label={theme === 'light' ? 'Usar tema escuro' : 'Usar tema claro'}
            title={theme === 'light' ? 'Usar tema escuro' : 'Usar tema claro'}
            onClick={toggleTheme}
          >
            {theme === 'light' ? <Moon /> : <Sun />}
          </button>
        </header>
        <div className="auth-center">
          <div className="auth-box" key={screen}>
            {(sent || screen === 'verify' || invalidLink) && (
              <div className="mail-symbol">{invalidLink ? <MailWarning /> : <MailCheck />}</div>
            )}
            <h1 ref={heading} tabIndex={-1}>
              {title}
            </h1>
            <p>
              {invalidLink
                ? screen === 'verify'
                  ? 'O link de confirmação vale por 24 horas e só pode ser usado uma vez.'
                  : 'O link para trocar a senha vale por 30 minutos e só pode ser usado uma vez.'
                : subtitle}
            </p>
            {sent && location.origin === 'http://127.0.0.1:5500' && (
              <div className="auth-note">
                Em desenvolvimento, abra o link que aparece no terminal do VS Code. Nenhum e-mail real é
                enviado.
              </div>
            )}
            {note && (
              <div role="status" className="auth-note">
                <ShieldCheck />
                {note}
              </div>
            )}
            <form
              noValidate
              onSubmit={submit}
              aria-busy={pending}
              onInput={(event) => {
                if (error && (!invalid || login || (event.target as HTMLInputElement).id === invalid)) {
                  fail('');
                  setInvalid('');
                }
              }}
            >
              {register && (
                <div className="auth-field">
                  <label htmlFor="name">Nome</label>
                  <div className="auth-input">
                    <UserRound />
                    <input
                      name="name"
                      id="name"
                      aria-invalid={invalid === 'name' || undefined}
                      aria-describedby={invalid === 'name' ? 'form-error' : undefined}
                      required
                      maxLength={80}
                      autoComplete="name"
                      placeholder="Seu nome"
                    />
                  </div>
                  {invalid === 'name' && error && <AuthError message={error} />}
                </div>
              )}
              {(login || register || screen === 'forgot' || screen === 'resend') && (
                <div className="auth-field">
                  <label htmlFor="email">E-mail</label>
                  <div className="auth-input">
                    <Mail />
                    <input
                      id="email"
                      aria-invalid={invalid === 'email' || undefined}
                      aria-describedby={invalid === 'email' ? 'form-error' : undefined}
                      name="email"
                      type="email"
                      required
                      maxLength={254}
                      autoComplete="email"
                      placeholder="voce@exemplo.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                  {invalid === 'email' && error && <AuthError message={error} />}
                </div>
              )}
              {(login || register || (screen === 'reset' && !invalidLink)) && (
                <Password
                  error={invalid === 'password' ? error : ''}
                  label={screen === 'reset' ? 'Nova senha' : 'Senha'}
                  login={login}
                />
              )}
              {login && (
                <button
                  className="auth-link forgot"
                  disabled={pending}
                  type="button"
                  onClick={() => go('forgot')}
                >
                  Esqueci minha senha
                </button>
              )}
              {!invalid && error && <AuthError message={error} />}
              <button type="submit" disabled={pending} className="cta">
                {pending ? (
                  <>
                    <LoaderCircle className="spin" />
                    Aguarde
                  </>
                ) : (
                  <>
                    {invalidLink ? 'Pedir novo link' : action}
                    <ArrowRight />
                  </>
                )}
              </button>
            </form>
            <div className="auth-switch">
              {login || register ? (
                <>
                  {login ? 'Ainda não tem uma conta?' : 'Já tem uma conta?'}{' '}
                  <button
                    className="auth-link"
                    disabled={pending}
                    onClick={() => go(login ? 'register' : 'login')}
                  >
                    {login ? 'Criar conta' : 'Entrar'}
                  </button>
                </>
              ) : (
                <button
                  disabled={pending}
                  className="auth-link"
                  onClick={() => go(sent ? (screen === 'sent' ? 'resend' : 'forgot') : 'login')}
                >
                  <ArrowLeft />
                  {sent ? 'Pedir novo link' : 'Voltar ao login'}
                </button>
              )}
            </div>
          </div>
        </div>
        <footer>
          <span>© {new Date().getFullYear()} Orbit</span>
          <button onClick={() => open('Privacidade')}>Privacidade</button>
          <button onClick={() => open('Ajuda')}>Ajuda</button>
        </footer>
      </div>
      <aside className="auth-art" aria-hidden="true">
        <img src="/astronauta.webp" alt="" fetchPriority="high" />
        <div className="art-copy">
          <strong>
            Vários modelos.
            <br />
            <em>Um só Orbit.</em>
          </strong>
          <span aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      </aside>
      {dialog && (
        <Modal close={() => open(null)} title={dialog}>
          {dialog === 'Privacidade' ? (
            <>
              <h3>Conta e histórico</h3>
              <p>
                O servidor guarda seu nome, e-mail, foto opcional e conversas. A senha é armazenada como
                hash. Um cookie mantém sua sessão por até 14 dias. Você pode exportar e apagar suas
                conversas em Preferências.
              </p>
              <h3>Serviços externos</h3>
              <p>
                Em produção, o Resend recebe seu endereço para enviar links de acesso. Ao conversar, o
                conteúdo e as instruções seguem para o provedor selecionado. Modos automáticos podem usar
                mais de um provedor. Evite enviar dados sensíveis.
              </p>
            </>
          ) : (
            <>
              <h3>Não recebeu a confirmação?</h3>
              <p>
                Verifique o endereço e a pasta de spam. O link mais recente vale por 24 horas. Links para
                trocar a senha valem por 30 minutos.
              </p>
              <button
                className="secondary"
                disabled={pending}
                onClick={() => {
                  open(null);
                  go('resend');
                }}
              >
                Reenviar confirmação
              </button>
              <h3>Já tinha conversas no Orbit?</h3>
              <p>Depois de entrar, abra Preferências para importar um backup da versão antiga.</p>
            </>
          )}
        </Modal>
      )}
    </main>
  );
}
