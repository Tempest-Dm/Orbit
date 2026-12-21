# Publicação do Orbit

Para manter contas e conversas, use uma instância Node 24.12+ com um disco persistente local. Também há um Dockerfile. A hospedagem deve encaminhar o domínio HTTPS para a porta interna 3000 ou o valor de PORT. Mantenha essa porta privada. Se usar proxy próprio, preserve Origin, permita corpos de até 12 MiB, desative buffering para eventos de chat e permita pelo menos 120 segundos para a resposta.

## 1. Configurar as variáveis no servidor

Use o painel de segredos da hospedagem. Os valores abaixo são exemplos. Para rodar em servidor próprio também é possível usar um arquivo .env.local protegido na raiz do projeto com `npm start`. Nunca coloque segredos no cliente, em dist, no Git ou em variáveis que começam com VITE_.

| Variável | Valor |
|---|---|
| ORBIT_PUBLIC_URL | Origem HTTPS pública exata, por exemplo `https://orbit.seudominio.com`, sem barra final nem caminho |
| ORBIT_RESEND_KEY | Chave de envio criada em [Resend](https://resend.com/api-keys) |
| ORBIT_MAIL_FROM | Endereço do [domínio verificado](https://resend.com/domains) no Resend, por exemplo `contato@seudominio.com` |
| ORBIT_DATA_DIR | Caminho gravável no volume persistente. O padrão em Docker é /data e em Node é ./data |
| ORBIT_GROQ_KEY, ORBIT_GEMINI_KEY, ORBIT_OPENROUTER_KEY | Pelo menos uma para o Orbit Smart. Use as chaves que já tiver |
| ORBIT_DAILY_REQUESTS | 60 por conta por dia UTC se não especificado. Cada tentativa enviada ao provedor conta, inclusive na comparação e nas rotas automáticas |
| ORBIT_ADMIN_EMAIL | Opcional. Endereço confirmado de quem pode ver telemetria global e consultar o uso da chave OpenRouter |
| ORBIT_TRUST_PROXY | 1 somente se o acesso direto ao servidor estiver bloqueado e o proxy de confiança definir ou acrescentar o endereço do cliente no final de X-Forwarded-For. Sem isso, o limite por IP é compartilhado pelo proxy |
| ORBIT_LIMIT_GROQ, ORBIT_LIMIT_GEMINI, ORBIT_LIMIT_OPENROUTER, ORBIT_LIMIT_CLOUDFLARE | Limites opcionais por processo e provedor. Reiniciar zera esses contadores. O limite diário de cada conta persiste |

Cloudflare é opcional. Defina ORBIT_CLOUDFLARE_ACCOUNT, ORBIT_CLOUDFLARE_TOKEN e ORBIT_CLOUDFLARE_FREE=true apenas com Workers Free confirmado. Ative em Ferramentas → Gateway → Configuração. Revise os limites de cobrança diretamente nos provedores antes de abrir o cadastro ao público.

## 2. Iniciar o site

**Node.js** — Para uma instalação a partir dos fontes, use os comandos abaixo na pasta do projeto. A compilação precisa das dependências de desenvolvimento.

```sh
npm ci --include=dev
npm run build
npm start
```

**Docker** — O ZIP inclui a pasta dist pronta. Se modificar o código ou usar um checkout sem dist, execute `npm ci --include=dev` e `npm run build` antes de criar a imagem. Use o Dockerfile fornecido e monte o volume em /data. O arquivo .env.production deve ficar fora da imagem e conter as variáveis da tabela sem aspas, usando PORT=3000 e ORBIT_DATA_DIR=/data. O exemplo supõe um proxy HTTPS na mesma máquina.

```sh
docker build -t orbit:2 .
docker run -d --restart unless-stopped --name orbit --env-file .env.production -v orbit-data:/data -p 127.0.0.1:3000:3000 orbit:2
```

Use a URL HTTPS pública para acessar. O servidor exige o domínio e o envio de e-mails configurados. Não exponha o Vite de desenvolvimento na internet. Hospedagem apenas estática ou com disco temporário não serve para esta arquitetura.

## 3. Verificar antes de abrir o cadastro

- Verifique se GET /api/auth/me retorna HTTP 200 com user nulo em janela privada. Teste criação de conta e recebimento do link em um e-mail seu. A confirmação dura 24 horas e a recuperação, 30 minutos. O link mais recente substitui o anterior. Desative o rastreamento de cliques do Resend para preservar links sensíveis.
- Teste um chat, a troca de senha e a saída em outra aba. Reinicie a instância e confirme a persistência. Monitore o painel do Resend para erros e devoluções. O servidor responde de forma genérica para proteger a privacidade e registra falhas de transporte sem o token. O usuário pode pedir reenvio. Não há fila persistente de e-mail.
- Os cookies de produção usam Secure, HttpOnly e SameSite=Lax. A sessão dura 14 dias. O servidor usa scrypt com salt aleatório para senhas e armazena hashes dos tokens. Os textos das conversas ficam legíveis no banco. Controle o acesso ao disco e aos backups, use criptografia do volume e defina aviso de privacidade e retenção adequados à sua operação.
- Use o recurso de backup consistente do SQLite ou faça cópias da pasta de dados com o processo parado. O SQLite usa WAL. Copiar só o .sqlite durante gravações pode perder dados. Não compartilhe o arquivo entre servidores.
- O histórico de cada conta é um conjunto de até 12 MiB. Evite edições simultâneas. Se outra aba salvar primeiro, o Orbit bloqueia a sobrescrita. Exporte uma cópia em Preferências antes de recarregar. A solicitação individual de IA é limitada a 512 KiB e 250 mensagens de contexto.
