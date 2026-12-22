# Arquitetura do Orbit 2.2

O navegador executa a interface React e acessa a API na mesma origem. Um processo Node.js 24.12 ou superior atende a API, acessa o SQLite local e faz as chamadas aos provedores de IA. O Puter é uma integração opcional e direta do navegador, com conta e cotas próprias.

## Inicialização e módulos

Em produção, `server/start.mjs` atende `/api/` e os recursos compilados de `dist`. O modo local usa o mesmo servidor com `--local`. Durante o desenvolvimento, `vite.config.ts` monta a API no Vite. Os dois modos de desenvolvimento usam `127.0.0.1:5500`, a base pessoal `.orbit-dev` e links de e-mail no terminal. Chaves de IA configuradas ainda podem gerar chamadas reais.

| Módulo em `server/`                                      | Responsabilidade                                                                                                            |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `runtime.mjs`, `database.mjs`                            | Abrir o SQLite em WAL, ativar chaves estrangeiras e executar as migrações antes de preparar consultas.                      |
| `api.mjs`, `http.mjs`                                    | Montar serviços, selecionar rotas, verificar método, origem e sessão, limitar requisições e responder a erros.              |
| `accounts.mjs`, `mail.mjs`, `policy.mjs`                 | Gerenciar contas, credenciais, sessões, links de confirmação e recuperação, papéis e cotas. O envio em produção usa Resend. |
| `workspace.mjs`, `storage.mjs`                           | Gravar o histórico com controle de revisão e manter a [biblioteca de arquivos](STORAGE.md) separada das conversas.          |
| `gateway.mjs`, `registry.mjs`, `health.mjs`, `usage.mjs` | Autorizar rotas de texto, consultar catálogos, transmitir respostas, limitar tentativas e registrar consumo.                |
| `admin.mjs`                                              | Consultar indicadores, listar contas, alterar permissões e cotas e registrar a auditoria.                                   |

O ponto de integração é `createApi({ db, env, dev, sendMail, fetcher })`. Os testes podem injetar um banco isolado, o remetente e o cliente HTTP. Os serviços compartilham uma conexão. Transações com `BEGIN IMMEDIATE` são síncronas e curtas. Chamadas de rede ficam fora delas. O servidor também importa `parseState` de `src/core/storage.ts`, que precisa acompanhar a distribuição mesmo com o front-end já compilado.

## O que muda ao atualizar da 2.1

- A criação de tabelas saiu dos serviços. A migração versionada reconhece a base anterior, preserva contas, sessões válidas, históricos, revisões e consumo disponível. Faça o [backup e o ensaio de restauração](BANCO.md) antes da troca.
- A 2.1 já conferia a revisão nas escritas. A 2.2 acrescenta consultas de revisão, reconhecimento de repetições idênticas e avisos entre abas.
- A conta confirmada e sem suspensão indicada por `ORBIT_ADMIN_EMAIL` recebe o papel de proprietário. O modo local deixou de conceder privilégios administrativos automaticamente. A 2.2 inclui gestão de sessões, arquivos privados, exportação pessoal, exclusão da conta e administração com auditoria.
- Confira a configuração antiga. Na 2.1, `ORBIT_DAILY_REQUESTS=0` acionava o padrão de 60 tentativas. Na 2.2, zero bloqueia chamadas da conta pelo gateway. Para manter o padrão, deixe a variável vazia ou defina 60.

## Contrato da API

`src/main.tsx` consulta `GET /api/auth/me`, vincula a conta em `src/core/session.ts` e busca o histórico. Sem sessão, a consulta retorna `{"user":null}`. O login emite um cookie `HttpOnly`, `SameSite=Lax`, com validade de 14 dias e `Secure` em HTTPS. Rotas privadas exigem o cookie e `X-Orbit-User` igual ao ID da conta. A conferência impede que uma aba antiga grave na conta aberta em outra aba.

Use a mesma origem do aplicativo. Para `POST` e `PUT`, envie `Origin` e `Content-Type: application/json`. O navegador define a origem. Os caminhos abaixo têm prefixo `/api/`. Falhas de aplicação antes da transmissão retornam JSON com `error` e `code`. Trate o código e o status HTTP sem depender do texto em português.

| Método e caminho                                                                              | Acesso e dados                                                                                                                                            |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST auth/register`, `auth/resend`, `auth/verify`, `auth/login`, `auth/forgot`, `auth/reset` | Públicos. Confirmação válida por 24 horas e redefinição por 30 minutos. Cada link vale uma vez.                                                           |
| `POST auth/profile`, `auth/password`, `auth/logout`                                           | Perfil com nome e avatar, troca de senha e saída da sessão atual. Trocar ou redefinir senha invalida todas as sessões e links.                            |
| `POST auth/sessions`, `auth/revoke`                                                           | Envie `{}` para listar sessões e eventos recentes. Para encerrar outra sessão, envie `{id}` com o UUID público ou `{"others":true}` para todas as demais. |
| `POST auth/export`, `auth/delete`                                                             | Exigem `currentPassword`. A exclusão também exige `{"confirmation":"EXCLUIR"}` e é vedada ao proprietário.                                                |
| `GET workspace`, `GET workspace/revision`, `PUT workspace`                                    | Consultar estado e revisão, consultar só a revisão ou salvar `{revision, state}`.                                                                         |
| `GET files`, `GET files/{id}`, `POST files/upload`, `POST files/delete`                       | Listar, baixar, enviar ou excluir arquivos da própria conta.                                                                                              |
| `POST orbit/models`, `orbit/health`, `orbit/key-usage`                                        | Catálogo, indicadores e consumo da chave OpenRouter. O consumo da chave é restrito à administração. O segredo fica no servidor.                           |
| `POST orbit/chat`                                                                             | Envie `{route, messages}` com texto. A resposta usa eventos SSE.                                                                                          |
| `GET admin/summary`, `POST admin/users`, `admin/audit`, `admin/update`                        | Administração. A busca aceita `query`, `filter` e `page`. Listas têm 20 registros por página, começando em zero.                                          |

O administrador gerencia usuários confirmados. Só o proprietário pode alterar papéis ou gerenciar administradores. Ninguém altera a própria conta ou o proprietário por `admin/update`. A rota recebe `id`, `version` da listagem e `action` entre `limits`, `role`, `suspend` e `reactivate`. A alteração e o evento de auditoria são atômicos. Em caso de `409`, atualize a lista. Alterações de acesso revogam sessões e links. Ajustes de cota mantêm as sessões. Para `limits`, envie `daily` em tentativas por dia e `storage` em bytes. O valor `null` herda o padrão do servidor e zero impede novos envios nessa categoria.

## Histórico entre abas e dispositivos

1. Uma conta sem histórico começa com `revision: 0` e `state: null`. O servidor valida o estado completo com o mesmo código usado na importação de backups. O limite é de 12 MiB de JSON normalizado por conta. Uma resposta ainda pendente é registrada como interrompida.
2. `src/core/sync.ts` mantém uma gravação em andamento e o estado pendente mais recente. O servidor aceita a revisão atual e devolve a próxima. Se a confirmação se perder, repetir o mesmo estado normalizado com a revisão anterior confirma a gravação sem duplicá-la.
3. `src/hooks/useSync.ts` avisa as outras abas por `BroadcastChannel` com a revisão. A aba visível e conectada consulta a versão a cada 20 segundos e ao recuperar foco ou visibilidade. A aplicação de alterações remotas aguarda o fim de edições, diálogos e respostas em curso.
4. Falhas temporárias permitem nova tentativa. Uma revisão divergente gera `409 WORKSPACE_CONFLICT`. O cliente também interrompe a sincronização se a revisão remota retroceder. Use **Baixar cópia local** antes de **Carregar do servidor**. A fila fica na memória da aba e pode se perder ao fechá-la ou encerrar a sessão. A resolução é manual. O botão de recuperação só substitui a cópia após receber uma resposta íntegra e desde que não tenha ocorrido outra edição durante a leitura. Se a conexão falhar, é possível tentar de novo.

## Gateway e cotas

`src/core/advanced.ts` escolhe candidatos e limita o contexto. `src/core/gateway.ts` envia uma rota concreta por tentativa. O servidor aceita até 250 mensagens e 512 KiB por pedido, valida a rota e encaminha texto aos provedores configurados. O fluxo SSE entrega trechos em `choices[0].delta.content` e termina com `[DONE]`. Um evento de erro ou o fim prematuro indica falha. Os modos automáticos interrompem novas tentativas ao receber texto ou um bloqueio de cota da conta ou do servidor.

| Controle                    | Padrão por conta              | Padrão global                                          | Persistência |
| --------------------------- | ----------------------------- | ------------------------------------------------------ | ------------ |
| Tentativas por dia UTC      | `ORBIT_DAILY_REQUESTS=60`     | `ORBIT_SERVER_DAILY_REQUESTS=0` desativa o teto global | SQLite       |
| Pedidos de chat por minuto  | `ORBIT_GATEWAY_RPM=30`        | `ORBIT_SERVER_RPM=300`                                 | Processo     |
| Pedidos de chat simultâneos | `ORBIT_GATEWAY_CONCURRENCY=2` | `ORBIT_SERVER_CONCURRENCY=20`                          | Processo     |

O limite por minuto é verificado na entrada. O servidor reserva a tentativa diária após validar a rota, a configuração e a disponibilidade, antes da chamada externa. Cada tentativa encaminhada conta, inclusive falhas, cancelamentos, alternativas automáticas e cada lado de uma comparação. A reserva sobrevive a reinícios. Uma interrupção pode deixar uma tentativa sem resultado registrado. O total diário global permanece após a exclusão da conta, enquanto suas métricas por provedor são removidas.

`orbit/health` mostra o consumo diário da conta e indicadores em memória da conta ou, para administradores, do processo. Os limites `ORBIT_LIMIT_*` por provedor, os bloqueios temporários e os contadores em memória reiniciam com o processo. As cotas do provedor são independentes.

## Limites de operação

Execute uma instância com disco persistente e proxy HTTPS que permita respostas SSE sem retenção. O SQLite serializa escritas e as operações síncronas ocupam o processo Node. Gravar o histórico inteiro, transferir arquivos e agregar métricas aumentam o consumo de memória e de disco. Monitore latência, espaço livre, tamanho do WAL e tempo de backup. Para operar com várias réplicas, será necessário coordenar limites e sessões em serviços compartilhados, rever a persistência transacional e testar a concorrência. A [proposta de armazenamento S3](STORAGE.md) cobre apenas os arquivos.
