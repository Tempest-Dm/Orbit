# Orbit V1.3 — Advanced AI Gateway

Atualização cumulativa da V1.2.2. React + TypeScript + Vite + Puter.js, OpenRouter, Groq, Gemini e Cloudflare Workers AI (opcional). Mantém o histórico e o formato de backup anteriores. Não exige assinatura nova.

## Instalação no Windows

1. Na versão anterior, faça Preferences > Export backup. Pare o Vite com Ctrl+C.
2. Extraia esta versão em outra pasta e abra-a no VS Code. Copie o `.env.local` antigo para a raiz, ao lado de `package.json`. As três variáveis existentes não mudam:

```dotenv
ORBIT_OPENROUTER_KEY=
ORBIT_GROQ_KEY=
ORBIT_GEMINI_KEY=
```

Não compartilhe chaves. Não use prefixo `VITE_`. Não publique `.env.local`. Não ative faturamento nos provedores gratuitos. As APIs podem mudar ou restringir modelos por conta ou região.

3. Execute separadamente:

```powershell
npm.cmd install
npm.cmd run test:core
npm.cmd run typecheck
npm.cmd run build
npm.cmd run dev
```

4. Abra exatamente http://127.0.0.1:5500/ no mesmo perfil de navegador. Não use Live Server. Caso não apareça o histórico, restaure o backup. As preferências novas do Gateway e favoritos permanecem localmente no navegador, separadas do backup de conversas.

## Escopo da atualização

| Módulo | Implementação |
|---|---|
| Circuit Breaker | Backend: 402/401/403 bloqueiam provedor por no mínimo 5 minutos; 429 bloqueia rota por no mínimo 30 s ou Retry-After; 2 falhas consecutivas 5xx bloqueiam rota por 60 s. Uma nova tentativa pode ocorrer após a pausa; não há consulta remota periódica. Puter: pausa de 5 minutos na sessão da página após erro de quota. |
| Provider Expansion | Groq Qwen 3.8 27B e duas rotas opcionais Cloudflare: GLM 4.7 Flash e Gemma 4 26B. As rotas antigas e descoberta de modelos continuam. |
| Quota Manager | Limites locais opcionais por sessão, cabeçalhos de cotas quando fornecidos, uso monetário da chave OpenRouter, allowance mensal Puter. Não há cálculo fictício de saldo Gemini/Cloudflare. |
| Context Optimizer | Orçamento em caracteres, 18.000 por padrão, configurável ou desativável; preserva instruções de sistema e sufixo de mensagens recentes. Avisa quando omite contexto. Não apaga histórico, não faz resumo por IA, não mede tokens exatos. |
| Smart Routing | Regras determinísticas para reconhecer tarefas de código e raciocínio, com lista de prioridade e fallback autorizado. Sem requisição extra a um classificador e sem alegar ranking de qualidade comprovado. |
| Intelligence Modes | Smart Auto, Fast, Reasoning, Code, Free, seleção manual; Compare é um painel separado. Os dois modos Auto legados continuam disponíveis. |
| Gateway Monitor | Requisições, sucessos/falhas/cancelamentos, duração média, tokens estimados e reportados quando disponíveis, estado do breaker, snapshots de cabeçalhos e exportação JSON. |
| Model Comparison | Comparação de 2 rotas locais explicitamente selecionadas, em paralelo, com streaming independente, cancelamento e exportação Markdown. Nova pergunta independente do histórico. |
| Model Favorites | Favoritos persistentes no navegador e filtro de favoritos. |
| Provider Settings | Ativar/desativar provedores no app e ajustar contexto. Cloudflare exige opt-in adicional. |
| Error Handler | Erros HTTP sanitizados, recuperação em modos automáticos, timeout e bloqueio de fallback após texto parcial. |
| Model Registry 2.0 | Busca, fontes, IDs, janela de contexto quando informada, seleção autorizada, favoritos e etiquetas heurísticas de capacidades. |

## Primeiros testes

1. No seletor de modelos: teste OpenRouter Free Router, GPT OSS 20B, GPT OSS 120B, Gemini 3.1 Flash-Lite e Qwen 3.8 27B. O modelo exibido identifica a rota pedida, não prova independente da identidade do modelo executado pelo serviço.
2. Teste Orbit Smart Auto, Fast, Reasoning, Code e Free. São rotas opt-in, podem compartilhar o contexto com mais de um provedor quando há falha. Use seleção manual para restringir o envio. Free usa rotas candidatas a cotas gratuitas; **não é garantia de custo zero se suas contas estiverem com faturamento ativo**. Puter fica fora dos novos modos automáticos. A seleção não é um benchmark de qualidade.
3. Abra **Gateway**, consulte as métricas e as cotas reais disponíveis. Desative temporariamente um provedor, salve, e teste Smart Auto. Reative depois. Teste o monitor Puter após autenticar e o uso OpenRouter com a chave existente.
4. Abra **Compare**, selecione dois modelos diferentes, envie uma pergunta curta. Cada rota consome uma requisição; respostas não entram automaticamente no histórico. Teste cancelamento e exportação.
5. Clique em **Load catalog**, marque estrelas nos modelos desejados e filtre **Favorites only**. As etiquetas de capacidades são heurísticas; não medem desempenho. Modelos descobertos de Groq/Gemini fora da lista autorizada são informativos. OpenRouter libera apenas variantes :free com modalidades de texto e preços declarados zero (validação server-side, cache de até 5 minutos).
6. Contexto: use o Gateway para mudar o orçamento em caracteres; o chat mantém tudo no histórico mas pode enviar apenas mensagens recentes. Uma instrução de sistema ou mensagem recente excepcionalmente longa pode exceder o alvo; a API local rejeita corpo acima de 512 KiB ou mais de 250 mensagens. Escolha Off para usar histórico inteiro, sujeito aos limites.

## Cloudflare opcional — nenhum cadastro adicional obrigatório

O pacote funciona com as três chaves já existentes. Cloudflare permanece desabilitado por padrão. Caso queira testar, use uma conta Workers Free sem faturamento pago, crie um token com permissão Workers AI e obtenha o Account ID. Adicione ao `.env.local`:

```dotenv
ORBIT_CLOUDFLARE_TOKEN=
ORBIT_CLOUDFLARE_ACCOUNT=
ORBIT_CLOUDFLARE_FREE=true
```

Reinicie o Vite, abra Gateway, marque Enable optional Cloudflare routes e salve. As duas rotas ficam disponíveis. O servidor exige o opt-in explícito e ID de conta válido; ele não consegue verificar seu plano de faturamento. Não use a opção com plano pago se deseja custo zero. A cota e disponibilidade dependem da conta. O catálogo Cloudflare desta versão é fixo, não dinâmico.

## Limites locais opcionais

```dotenv
ORBIT_LIMIT_OPENROUTER=50
ORBIT_LIMIT_GROQ=100
ORBIT_LIMIT_GEMINI=20
ORBIT_LIMIT_CLOUDFLARE=20
```

Exemplos de limites **locais por processo**, não cotas oficiais. Valores 0 ou ausentes desativam esse limite local. Reiniciar Vite zera os contadores e circuit breakers; não é um mecanismo de faturamento, segurança de produção, nem controle diário persistente. As cotas upstream permanecem em vigor. Os snapshots de headers podem estar desatualizados. OpenRouter key usage é consumo monetário da chave, não saldo diário de chamadas grátis. Puter allowance é da conta inteira, todos os recursos. Tokens estimados usam caracteres/4, não um tokenizer. Totais de tokens reportados podem ser incompletos quando a API não os fornece.

## Arquitetura e segurança

- `server/gateway.mjs` — middleware local, autenticação upstream, validação de origem, lista de rotas autorizadas, SSE, no máximo 2 solicitações simultâneas, timeout 120 s e limite de saída solicitado de 2048 tokens (provedor pode contabilizar raciocínio).
- `server/health.mjs` — circuit breaker, métricas, cotas observadas e limites locais em memória.
- `server/registry.mjs` — descoberta dos catálogos e cache de até 5 min.
- `src/core/advanced.ts` — regras de roteamento, filtros, preferências, otimização de contexto.
- `src/core/gateway.ts` — execução manual e automática, streaming, erros, proteção de fallback, breaker Puter no browser.
- `src/components/GatewayPanel.tsx` — controle, monitor e comparação.
- `src/core/storage.ts` — histórico local no mesmo formato anterior. Não criptografado, não sincronizado, não separado por conta Puter no mesmo perfil do navegador.

**Não exponha Vite ou esse middleware local na internet.** Não use `--host 0.0.0.0`, encaminhamento de porta ou túnel. As chaves estão no backend de desenvolvimento, mas não há autenticação de usuários públicos. `npm run build` produz só o frontend e `npm run preview` não fornece as APIs do Gateway. Antes de lançar aos amigos, implemente autenticação, autorização, cotas persistentes por usuário, gestão de segredos, controle de abuso, consentimento e política de privacidade. Interromper streaming não garante que o serviço remoto não contabilize tokens. Modelos gratuitos podem ter condições de processamento de dados específicas; evite enviar dados sensíveis. Claude permanece fora deste pacote.

## Validação e limitações

Testes existentes e novos do núcleo TypeScript e middleware HTTP executados com APIs simuladas: passaram. Verificação de sintaxe TS/TSX: passou. Não houve chamadas reais aos provedores; a instalação das dependências React/Vite neste ambiente não foi concluída. Portanto, a tipagem integral, compilação final e os testes reais da interface e dos novos modelos precisam ser realizados no computador do usuário.

## Referências oficiais

- Groq: https://console.groq.com/docs/rate-limits
- Gemini: https://ai.google.dev/gemini-api/docs/openai
- OpenRouter: https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key
- Cloudflare: https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/ e https://developers.cloudflare.com/changelog/post/2026-07-28-models-require-workers-paid/
- Puter: https://docs.puter.com/Auth/getMonthlyUsage/ e https://docs.puter.com/Objects/monthlyusage/
