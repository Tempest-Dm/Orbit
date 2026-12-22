# Publicação do Orbit

Para manter contas e conversas, use uma instância Node 24.12+ com um disco persistente local. Também há um Dockerfile. A hospedagem deve encaminhar o domínio HTTPS para a porta interna 3000 ou o valor de PORT. Mantenha essa porta privada. Se usar proxy próprio, preserve Origin, permita corpos de pelo menos 13 MiB para acomodar o histórico e o envelope JSON, desative buffering para eventos de chat e permita pelo menos 120 segundos para a resposta.

Antes de iniciar a 2.2 sobre uma instalação anterior, siga o [guia de backup e migração](BANCO.md). Pare o processo antigo e preserve a pasta persistente. O esquema é atualizado na abertura. Não execute versões diferentes sobre a mesma base.

## 1. Configurar as variáveis no servidor

Use o painel de segredos da hospedagem. Os valores abaixo são exemplos. Para rodar em servidor próprio também é possível usar um arquivo .env.local protegido na raiz do projeto com `npm start`. Nunca coloque segredos no cliente, em dist, no Git ou em variáveis que começam com VITE_.

| Variável | Valor |
|---|---|
| ORBIT_PUBLIC_URL | Origem HTTPS pública exata, por exemplo `https://orbit.seudominio.com`, sem barra final nem caminho |
| ORBIT_RESEND_KEY | Chave de envio criada em [Resend](https://resend.com/api-keys) |
| ORBIT_MAIL_FROM | Endereço do [domínio verificado](https://resend.com/domains) no Resend, por exemplo `contato@seudominio.com` |
| ORBIT_DATA_DIR | Caminho gravável no volume persistente. O padrão em Docker é /data e em Node é ./data |
| ORBIT_GROQ_KEY, ORBIT_GEMINI_KEY, ORBIT_OPENROUTER_KEY | Pelo menos uma para o Orbit Smart. Use as chaves que já tiver |
| ORBIT_DAILY_REQUESTS | De 0 a 100.000 por conta por dia UTC. O padrão é 60. **Zero bloqueia**, inclusive ao atualizar uma instalação da 2.1. Cada tentativa enviada ao provedor conta, inclusive na comparação e nas rotas automáticas |
| ORBIT_ADMIN_EMAIL | Endereço sob controle do proprietário. Após confirmação, concede acesso administrativo e gestão de papéis. Sem ele, o primeiro cadastro continua sendo usuário comum |
| ORBIT_TRUST_PROXY | 1 somente se o acesso direto ao servidor estiver bloqueado e o proxy de confiança definir ou acrescentar o endereço do cliente no final de X-Forwarded-For. Sem isso, o limite por IP é compartilhado pelo proxy |
| ORBIT_LIMIT_GROQ, ORBIT_LIMIT_GEMINI, ORBIT_LIMIT_OPENROUTER, ORBIT_LIMIT_CLOUDFLARE | Limites opcionais por processo e provedor. Reiniciar zera esses contadores. O limite diário de cada conta persiste |
| ORBIT_STORAGE_MIB | De 0 a 10.240 MiB por conta. Padrão de 50. Zero impede novos uploads |
| ORBIT_SERVER_DAILY_REQUESTS | Limite agregado persistente por dia UTC. Padrão zero desabilita esse teto |
| ORBIT_GATEWAY_RPM e ORBIT_SERVER_RPM | Pedidos por minuto por conta e processo. Padrões de 30 e 300, ambos positivos |
| ORBIT_GATEWAY_CONCURRENCY e ORBIT_SERVER_CONCURRENCY | Pedidos simultâneos por conta e processo. Padrões de 2 e 20, máximos de 100 e 1.000, mínimo 1 |
| PORT e HOST | Porta e interface internas de produção. Padrões de 3000 e 0.0.0.0 |

Use inteiros para os limites. Entradas inválidas ou acima dos tetos impedem a inicialização. A versão 2.1 aceitava valores diários acima de 100.000 e aplicava o padrão em entradas inválidas. A alteração das variáveis requer reinício. As cotas individuais do [Admin Center](ADMIN.md) substituem os padrões de conta. O teto agregado continua valendo. Configure limites de gasto nos provedores e acompanhe o [consumo do Gateway](GATEWAY.md). Planos ou modelos anunciados como gratuitos podem mudar de preço ou disponibilidade. O Puter funciona no navegador, com a conta externa do usuário.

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
- O histórico de cada conta é um conjunto de até 12 MiB. Evite edições simultâneas. Se outra aba salvar primeiro, o Orbit bloqueia a sobrescrita. Use **Baixar cópia local** antes de **Carregar do servidor**. A solicitação individual de IA é limitada a 512 KiB e 250 mensagens de contexto.

- Verifique permissões e suspensão com contas de teste. Controle o espaço livre com margem para WAL, cópias e novos arquivos, além das cotas individuais. O SQLite armazena os conteúdos dos arquivos sem criptografia própria. Configure retenção para a auditoria e os backups conforme os requisitos da operação.
- Revise a confiança no proxy. Aplique limites de conexão e de tráfego na borda. Desative a gravação de cookies, corpos, credenciais e links sensíveis nos logs. Só habilite o SDK externo do Puter se estiver de acordo com seus termos e com a política de privacidade da instalação.
