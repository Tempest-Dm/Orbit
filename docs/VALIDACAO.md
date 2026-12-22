# Orbit 2.2.0 · Relatório de entrega e validação

A versão Foundation Completion acrescenta controle de sessões e dados pessoais, administração com autorização no servidor, biblioteca de arquivos privada, migrações, sincronização por revisão e limites observáveis do Gateway. A arquitetura continua voltada a **uma instância Node.js com disco persistente**. A entrega inclui código, interface compilada, testes e procedimentos operacionais. A validação foi local, sem publicação do serviço.

## Auditoria inicial e critérios

A referência foi a 2.1.0 de `Tempest-Dm/Orbit`, commit `39eee6968dacc29cf4249971be64d9d27e2b34e9`. A árvore inicial estava limpa. A inspeção cobriu as instruções disponíveis, README, documentação, scripts, servidor, esquema SQLite, React, estilos, configuração e testes. Não havia arquivo AGENTS.md no projeto. Antes das alterações, a instalação pelo lockfile, o TypeScript, os cinco scripts do núcleo, os 12 testes Node e a compilação passaram.

| Situação na base | Escopo identificado | Critério de aceitação |
|---|---|---|
| Implementado | Cadastro, confirmação, login, recuperação, isolamento por conta, modelos, streaming, comparação e temas | Preservar os fluxos com APIs simuladas, sem transferir automaticamente dados legados |
| Parcial | Controle de revisões, cotas, telemetria, permissões de monitoramento, tratamento de falhas, renderização e preferências do Gateway | Recuperar falhas sem perda silenciosa, recusar sobrescrita concorrente e uso acima das cotas, medir o custo dos lotes e validar a configuração em telas pequenas |
| Ausente | Administração completa, gestão de sessões, exclusão confirmada, exportação pessoal, biblioteca privada e migração versionada | Garantir autorização no servidor, separar conteúdo por conta, comprovar atomicidade, migrar uma base 2.1 representativa e restaurar sem reativar credenciais antigas |

## O que passou

Ambiente de referência em Linux com Node.js 24.22.3, Chromium 156 e WebKit 26.5. Os testes usaram contas fictícias, bancos temporários ou em memória e respostas programadas. Não foram enviados e-mails reais nem consumidas cotas de IA.

- **Compilação e testes.** `npm test` executou TypeScript, os cinco scripts do núcleo com nove grupos de verificações e **52 testes Node**, todos aprovados, sem omissões. `npm run build` concluiu com Vite. O quadro abaixo decompõe os 52 testes, sem somar novamente os cenários de navegador.
- **Servidor.** Um proxy HTTPS local com certificado de teste e Resend e Groq simulados validou login, persistência após reinício, conversa, perfil e redefinição de senha. A imagem Docker foi construída e iniciou com usuário sem privilégios, rede externa desligada, volume temporário e sistema de arquivos raiz somente leitura. O teste verificou página inicial, sessão anônima e recusa do painel administrativo.
- **Entrega.** O teste de extração usa uma pasta nova, perfil de sistema temporário e nenhum arquivo privado de configuração. O roteiro inicia `npm run local` sem instalar dependências, segue os links locais de cadastro e recuperação e verifica que o banco fica fora do projeto. Uma instalação separada pelo lockfile permite repetir compilação e testes.

| Teste automatizado em `tests/` | Casos | Evidência principal |
|---|---:|---|
| accounts e auth-mail | 12 | Campos inválidos, cadastro concorrente, origem, sessão e cookie, expiração e uso único de links, recuperação genérica e revogação |
| security | 3 | Sessões próprias, exportação e exclusão com confirmação, reversão de falha, suspensão e proteção do proprietário |
| isolation | 3 | Administradores sem acesso ao conteúdo de terceiros, revogação durante operação e rebaixamento durante consulta |
| admin | 6 | Permissões em desenvolvimento, escopo dos dados, auditoria, conflitos, cotas, acentos e configuração inválida |
| migrations | 6 | Esquema 2.1 independente com dados representativos, reabertura, rollback, versão futura, integridade, WAL, backup e restauração, duas conexões |
| storage | 4 | Conteúdo privado, reserva atômica, recuperação de espaço, tamanho e tipos, nomes e concorrência |
| sync | 9 | Fila, atualizações concorrentes, envio confirmado com resposta truncada, conflitos, perda de conexão, edição simultânea à recuperação e saída |
| usage | 9 | Limites diários e por minuto, concorrência, renovação UTC, cancelamento, métricas, reversão, falhas externas e exclusão durante uso |

### Navegador e revisão visual

- **Conta.** O Chromium completou cadastro, confirmação e login por teclado nos dois temas, incluindo erro e foco visível. Os seis cenários de clique duplo em 390 e 1366 px, com sucesso lento, HTTP 503 e desconexão, fizeram uma única solicitação inicial. A nova tentativa só ocorreu após ação do usuário. O teste de perfil incluiu nome, foto, revogação, exportação, senha, exclusão em tela estreita e bloqueio da exclusão do proprietário.
- **Administração.** Com 24 contas fictícias em 1440 e 390 px, foram verificados busca, filtros, paginação, cotas aplicadas à API, suspensão com revogação, reativação, papéis, auditoria, foco e conflito de edição.
- **Histórico e arquivos.** Duas contas alternadas no mesmo navegador mantiveram os dados separados, inclusive ao sair por outra aba. O histórico legado permaneceu local. Dois contextos da mesma conta sincronizaram nos dois sentidos. Uma edição foi preservada em conflito HTTP 409, com cópia JSON e uma tentativa de recuperação sem rede antes da recuperação bem-sucedida. O download móvel preservou nome e bytes. A exclusão recuperou a cota e tornou o arquivo indisponível.
- **Chat e Gateway.** Dois cliques geraram dois pedidos e duas chamadas simuladas. Os trechos SSE continuaram na conversa de origem após a troca. No Compare, Gemini 3.1 Flash Lite e Groq GPT OSS 120B receberam a mesma pergunta. O painel B terminou antes do A e os resultados permaneceram identificados. A configuração passou em oito combinações de largura e tema, de 320 a 1440 px. A rodada adicional de interface registrou 62 verificações aprovadas em 390 e 1440 px nos dois temas.
- **Teclado móvel.** O WebKit passou em 20 medições com áreas visíveis reduzidas simuladas para cadastro e mensagem. A simulação não cobre todas as combinações de Safari, teclado, barras do navegador e recursos assistivos de um aparelho físico.

Os três testes de navegador portáveis entregues estão em `tests/browser/`. As verificações adicionais de HTTPS, clique duplo, histórico legado, comparação, dimensões e WebKit foram executadas em roteiros de validação separados. A revisão visual não constitui certificação de acessibilidade.

### Desempenho observado

Em três execuções por versão com 200 mensagens, a mediana do tempo de JavaScript por lote caiu de **4,564 ms** na base para **3,968 ms** na integração medida, uma redução de 13,1%. A troca isolada de Conversation e Markdown mediu 2,984 ms. Houve variação, com uma execução integrada mais lenta. A medição não inclui latência da IA nem garante melhora equivalente em outros dispositivos. Consulte [método e reprodução](PERFORMANCE.md).

Há um custo de tamanho. Na compilação final, o JavaScript principal passou de 78,14 para 78,26 kB gzip e o módulo App de 38,72 para 44,33 kB gzip. Os módulos de administração e arquivos acrescentam 4,99 e 2,87 kB gzip quando abertos. Não há nova dependência de animação ou de execução.

## O que falhou durante a revisão e foi corrigido

- Uma confirmação HTTP 200 incompleta podia desalinhar a revisão. A repetição passou a preservar o conteúdo original e reconhecer o mesmo estado já gravado.
- A resolução de conflito acionava duas confirmações e dependia de recarregar a página. Agora a cópia local permanece até a resposta íntegra, e uma nova edição interrompe a substituição.
- A conversão de caixa do SQLite não cobria nomes com acentos. A busca agora normaliza os dois lados. O painel também restaura o foco após cancelamento e erros.
- A revisão detectou que um limite inválido podia cair em um padrão permissivo e que a indentação do JSON ampliava o backup perto do limite. O servidor valida as configurações e o backup de conversas usa JSON compacto.
- A revisão do perfil identificou risco de perda de alterações pendentes ao sair, trocar a senha ou excluir a conta. A interface passou a avisar antes dessas ações.

Nenhuma falha ficou aberta na suíte automatizada executada. Os limites abaixo permanecem relevantes para operação.

## O que não foi testado e riscos residuais

| Limite | Risco e próximo passo |
|---|---|
| Provedores, Puter e Resend reais, DNS, TLS público e entrega de e-mail | Disponibilidade, preço, reputação e configuração variam. Antes da abertura pública, validar os destinos autorizados em homologação com limites de custo |
| iPhone físico, leitores de tela, Windows nativo e aparelhos de baixo desempenho | Repetir cadastro, teclado, foco, leitura de erros, streaming e rolagem nesses ambientes |
| Alta carga, uso prolongado de memória e banco real | Testar com volume representativo isolado, acompanhar memória, latência, WAL, disco e duração do backup. A busca por parte do nome pode percorrer usuários. O histórico é uma unidade de até 12 MiB |
| Múltiplas réplicas e S3 | Os limites por minuto e o circuito são locais ao processo. Manter uma instância. Um adaptador externo futuro precisa de reserva, compensação de falhas, expurgo e restauração coordenados |
| Dados privados e cópias antigas | SQLite não cifra o conteúdo por conta. Proteger volume e backups, definir retenção e reconciliar exclusões ao restaurar. As assinaturas de arquivo não substituem análise antimalware |
| Perda de conectividade | A sincronização é eventual, com consulta de revisão a cada 20 segundos na aba visível. Não há mesclagem automática nem fila durável offline. Guarde a cópia local antes de fechar a aba em conflito |
| Revisão defensiva | Os testes cobrem os cenários descritos. Não demonstram segurança absoluta. Antes de produção, revisar o proxy, os registros, as permissões do disco, a política de privacidade e a recuperação de incidentes |

## Equipe, decisões e arquivos modificados

As dez funções foram distribuídas em rodadas. A coordenação integrou os contratos HTTP, a política de acesso, a interface e a sincronização, corrigiu problemas apontados nas revisões e repetiu os testes com os componentes reunidos.

| Função | Contribuição e principais arquivos |
|---|---|
| 01 Arquitetura | Auditoria independente da base, riscos, interfaces e sequência de migração. Decisões consolidadas em [ARQUITETURA.md](ARQUITETURA.md) |
| 02 Backend | Revisão independente da integração, limites, exportação e recuperação. A coordenação integrou `server/api.mjs`, `http.mjs`, `policy.mjs` e `workspace.mjs` |
| 03 Banco de dados | `server/database.mjs`, `scripts/backup.mjs`, testes de migração e [BANCO.md](BANCO.md) |
| 04 Conta e segurança | `server/accounts.mjs`, `Profile.tsx`, `account22.css`, testes de segurança e navegador e [CONTA.md](CONTA.md) |
| 05 Armazenamento e sincronização | Biblioteca e validação em `server/storage.mjs`, testes e [STORAGE.md](STORAGE.md). Integração em `FilesPanel.tsx`, `files22.css`, `src/core/sync.ts`, `session.ts`, `useSync.ts` e `useOrbit.ts` |
| 06 Administração | `server/admin.mjs`, `AdminCenter.tsx`, `admin22.css`, testes de autorização e navegador e [ADMIN.md](ADMIN.md) |
| 07 Gateway | `server/gateway.mjs`, `health.mjs`, `registry.mjs`, `usage.mjs`, `src/core/gateway.ts`, testes de uso e [GATEWAY.md](GATEWAY.md) |
| 08 Interface | Configuração compacta em `GatewayPanel.tsx` e `gateway.css`, revisão de largura, temas e foco. Integração em `App.tsx`, `Sidebar.tsx`, `Dialogs.tsx` e `polish.css` |
| 09 Desempenho | `Conversation.tsx`, `Markdown.tsx`, medição comparativa em `tests/perf/conversation.py` e [PERFORMANCE.md](PERFORMANCE.md) |
| 10 QA e revisão independente | Testes defensivos em `tests/isolation.test.mjs`, validação de sincronização e arquivos em `tests/browser/` e revisão de entrega |

A entrega também atualiza `package.json`, o lockfile, as regras de exclusão, o Dockerfile, `config.exemplo`, README, [PUBLICAR.md](PUBLICAR.md), [CHANGELOG.md](../CHANGELOG.md), as suítes em `tests/` e a compilação em `dist/`. O código da aplicação não ganhou sistemas de agentes, mídia ou execução de ferramentas.

## Como reproduzir

Em uma pasta nova com Node.js 24.12 ou superior, siga o [README](../README.md) para executar. Antes de usar um banco pré-existente, faça o [backup e o ensaio de restauração](BANCO.md). Para validar os fontes, execute na raiz do projeto.

```sh
npm ci
npm test
npm run build
```

Para repetir os testes de interface entregues, use Python com Playwright e Chromium conforme [CONTA.md](CONTA.md).

```sh
python3 tests/browser/account.py
python3 tests/browser/admin.py
python3 tests/browser/sync_files.py
```

## Preparação para 2.3 · Multimodal Intelligence

Comece por um contrato de capacidades por rota e consentimento explícito para cada arquivo enviado. Verifique propriedade, tipo, conteúdo seguro, expiração, orçamento e destino antes de disponibilizar qualquer mídia ao provedor. Faça primeiro um ensaio com arquivos sintéticos e adaptadores simulados. Preserve cancelamento e isolamento, registre custo sem conteúdo e não habilite execução automática de ferramentas. Os pontos de extensão estão em [GATEWAY.md](GATEWAY.md) e [STORAGE.md](STORAGE.md).
