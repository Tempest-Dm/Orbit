const copy = {
  verify: {
    title: 'Confirme seu e-mail',
    text: 'Confirme este endereço somente se você criou a conta e escolheu a senha no Orbit.',
    action: 'Confirmar meu e-mail',
    warning: 'Se você não criou esta conta, ignore a mensagem e não confirme o endereço.',
    duration: '24 horas',
  },
  reset: {
    title: 'Redefina sua senha',
    text: 'Recebemos um pedido para redefinir sua senha do Orbit. Abra o link para escolher uma nova senha.',
    action: 'Escolher nova senha',
    warning: 'Se você não fez o pedido, ignore esta mensagem. Sua senha continua a mesma.',
    duration: '30 minutos',
  },
};

function template(kind, url) {
  const { title, text, action, warning, duration } = copy[kind];
  const expiry = `Este link é de uso único e expira em ${duration}.`;
  // The URL is assembled only from the configured origin and a base64url token.
  return {
    subject: `${title} • Orbit`,
    text: `${text}\n\n${action}: ${url}\n\n${expiry}\n\n${warning}`,
    html: `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:32px 16px;background:#0c1016;color:#f4f7fc;font:16px/1.6 Arial,sans-serif">
      <main style="margin:0 auto;max-width:480px;padding:32px;border-radius:22px;background:#151c24;border:1px solid #273340">
        <strong style="font-size:21px;color:#76ecd4">◉&nbsp; Orbit</strong>
        <h1 style="font-size:26px;line-height:1.2;margin:30px 0 16px">${title}</h1>
        <p>${text}</p>
        <p style="margin:26px 0"><a href="${url}" style="display:inline-block;background:#76ecd4;color:#0c1016;font-weight:bold;padding:12px 20px;border-radius:10px;text-decoration:none">${action}</a></p>
        <p style="font-size:14px;color:#bccad7">${expiry} ${warning}</p>
        <div style="margin-top:24px;border-top:1px solid #344153;padding-top:20px;color:#adbaca;font-size:13px">Se o botão não abrir, copie este endereço para o navegador.<br>
        <a style="color:#76ecd4;word-break:break-all" href="${url}">${url}</a></div>
      </main></body></html>`,
  };
}

export function createMailer(env, dev) {
  const key = env.ORBIT_RESEND_KEY?.trim();
  const from = env.ORBIT_MAIL_FROM?.trim();

  if (!key || !from) {
    if (!dev)
      throw new Error('Configure ORBIT_RESEND_KEY e ORBIT_MAIL_FROM para enviar e-mails em produção.');
    return async ({ kind, url }) => {
      console.info(`[Orbit • somente desenvolvimento] ${copy[kind].title}\n${url}`);
    };
  }

  return async ({ to, kind, url }) => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12_000),
      body: JSON.stringify({ from, to: [to], ...template(kind, url) }),
    });
    await response.body?.cancel().catch(() => {});
    if (!response.ok) throw new Error('Resend HTTP ' + response.status);
  };
}
