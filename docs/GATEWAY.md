# Gateway de texto do Orbit 2.2

Cada tentativa de geração enviada pelo servidor consome uma unidade da cota da conta e do servidor. A reserva ocorre antes da chamada, inclusive quando o provedor falha ou o usuário cancela. Comparar dois modelos pode consumir duas unidades. Nos modos automáticos, uma nova rota pode receber o mesmo contexto e consumir outra unidade. Para restringir o destino, selecione uma rota manual.

O SDK do Puter roda no navegador e usa a conta Puter. Essas chamadas ficam fora das cotas e das métricas do servidor Orbit.

## Configuração do servidor

Use [config.exemplo](../config.exemplo) como referência. Guarde chaves no ambiente do servidor ou em `.env.local` privado, sem o prefixo `VITE_`. Reinicie o processo após alterar o ambiente. Configure apenas os provedores desejados.

| Provedor              | Variáveis                                                                                                     | Rotas de chat                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| OpenRouter            | `ORBIT_OPENROUTER_KEY`                                                                                        | `openrouter-free` (padrão) e `openrouter-model:<id>:free` autorizado pelo catálogo |
| Groq                  | `ORBIT_GROQ_KEY`                                                                                              | `groq-fast`, `groq-reasoning`, `groq-qwen`                                         |
| Gemini                | `ORBIT_GEMINI_KEY`                                                                                            | `gemini-lite`                                                                      |
| Cloudflare Workers AI | `ORBIT_CLOUDFLARE_TOKEN`, `ORBIT_CLOUDFLARE_ACCOUNT` (32 dígitos hexadecimais) e `ORBIT_CLOUDFLARE_FREE=true` | `cf-glm`, `cf-gemma`. Habilite também no painel do gateway.                        |

Os valores abaixo são inteiros. Se ausentes ou vazios, valem os padrões. Valores fora das faixas impedem a inicialização.

| Variável                                                                                     | Padrão | Escopo                                                                                                              |
| -------------------------------------------------------------------------------------------- | -----: | ------------------------------------------------------------------------------------------------------------------- |
| `ORBIT_DAILY_REQUESTS`                                                                       |     60 | Tentativas por conta por dia UTC, de 0 a 100.000. **Zero bloqueia a conta** quando ela herda esse valor.            |
| `ORBIT_SERVER_DAILY_REQUESTS`                                                                |      0 | Tentativas diárias somadas no banco. **Zero desativa este teto**.                                                   |
| `ORBIT_GATEWAY_RPM`                                                                          |     30 | Solicitações por conta por minuto, mínimo 1                                                                         |
| `ORBIT_SERVER_RPM`                                                                           |    300 | Solicitações por processo por minuto, mínimo 1                                                                      |
| `ORBIT_GATEWAY_CONCURRENCY`                                                                  |      2 | Solicitações simultâneas por conta, de 1 a 100                                                                      |
| `ORBIT_SERVER_CONCURRENCY`                                                                   |     20 | Solicitações simultâneas por processo, de 1 a 1.000                                                                 |
| `ORBIT_LIMIT_OPENROUTER`, `ORBIT_LIMIT_GROQ`, `ORBIT_LIMIT_GEMINI`, `ORBIT_LIMIT_CLOUDFLARE` | 0 cada | Tentativas por provedor desde o início do processo, somando as contas e rotas. Zero desativa o teto correspondente. |

A administração pode substituir o limite diário de uma conta. Um valor individual de zero bloqueia novas tentativas. `null` restaura a herança de `ORBIT_DAILY_REQUESTS`. A edição vale na próxima reserva, preserva o consumo anterior e mantém o teto do servidor. As cotas também valem para administradores e para o proprietário indicado por `ORBIT_ADMIN_EMAIL`.

## Requisição e resposta

As quatro rotas abaixo recebem `POST` com `Content-Type: application/json`, origem correspondente a `ORBIT_PUBLIC_URL`, cookie de sessão válido e `X-Orbit-User` com o ID da conta da aba. A API verifica a identidade no servidor. Envie `{}` nas consultas sem parâmetros.

| Rota                   | Resultado                                                                |
| ---------------------- | ------------------------------------------------------------------------ |
| `/api/orbit/chat`      | Texto em fluxo SSE. Exemplo de corpo abaixo.                             |
| `/api/orbit/health`    | Cota diária, solicitações ativas, limites, disponibilidade e métricas    |
| `/api/orbit/models`    | Catálogos de OpenRouter, Groq e Gemini. O catálogo da Cloudflare é fixo. |
| `/api/orbit/key-usage` | Uso monetário da chave OpenRouter para administrador ou proprietário     |

```json
{
  "route": "groq-fast",
  "messages": [{ "role": "user", "content": "Explique o que é uma órbita." }]
}
```

O corpo aceita até 512 KiB e de 1 a 250 mensagens com papel `system`, `user` ou `assistant` e texto não vazio. `tools`, `tool_choice` e `attachments` recebem HTTP 400 com `TEXT_ONLY`. Conteúdo em lista também recebe 400. O adaptador `textRequest` em [gateway.mjs](../server/gateway.mjs) envia somente os campos de mensagem `role` e `content`. O servidor escolhe modelo, destino HTTPS, autenticação e parâmetros, solicita até 2.048 tokens de saída e não segue redirecionamentos.

O fluxo transmite `choices[0].delta.content` e termina com `data: [DONE]`. Um erro após o início do fluxo pode produzir `data: {"error":true}` ou interromper a conexão. Só conte como sucesso um fluxo com texto útil e término confirmado. O gateway limita a leitura a 8 MiB e sinaliza cancelamento após 120 segundos, no fechamento da conexão ou na perda da sessão, verificada também a cada três segundos durante a chamada.

## Como interpretar limites e falhas

1. O controle de solicitações por minuto (RPM) usa minutos fixos. Uma solicitação aceita nessa etapa conta no minuto mesmo se falhar depois na concorrência ou validação. HTTP 429 com `ORBIT_RATE_LIMIT` inclui `Retry-After` em segundos. Para `ORBIT_CONCURRENCY`, aguarde o fim de uma resposta. As três consultas auxiliares compartilham outro limite de 90 por conta por minuto.
2. Após validar o corpo, a rota, a configuração, a sessão e a disponibilidade do provedor, [usage.mjs](../server/usage.mjs) reserva em uma transação SQLite curta. `ORBIT_DAILY_LIMIT` e `ORBIT_SERVER_DAILY_LIMIT` indicam HTTP 429 até a renovação à meia-noite UTC. Uma falha na reserva retorna 503 com `ORBIT_LIMIT_UNAVAILABLE` e impede a geração. Nenhum desses bloqueios justifica repetir o pedido em outro provedor.
3. O processo pausa o provedor por pelo menos cinco minutos após HTTP 401, 402 ou 403 externo. Um 429 externo pausa a rota por pelo menos 30 segundos. O cabeçalho `Retry-After` pode ampliar essas pausas até 24 horas. Duas falhas 5xx consecutivas na rota geram uma pausa de 60 segundos. `PROVIDER_COOLDOWN` e `PROVIDER_SESSION_LIMIT` recusam novas chamadas antes da reserva. O gateway converte 401 externo em 502 para preservar a sessão Orbit.

## Telemetria, privacidade e custo

- Os **dados diários** de `dailyLimit`, `dailyUsed` e `dailyProviders` descrevem a conta atual, inclusive na visão administrativa. O SQLite registra tentativas, sucessos, falhas, cancelamentos (`cancelled`) e duração acumulada por provedor. A média em milissegundos considera apenas resultados registrados. Uma reserva em andamento, uma queda ou um erro de gravação pode deixar uma tentativa sem desfecho. A conclusão pertence ao dia da reserva. A exclusão da conta remove suas métricas e preserva o total diário do servidor. Veja [BANCO.md](BANCO.md).
- Nas **métricas em memória**, `user-session` mostra o tráfego da conta. `server-session` mostra aos administradores o tráfego do processo e os últimos cabeçalhos de cota filtrados por rota. A disponibilidade compartilhada pode refletir pausas causadas por outras contas. As estatísticas individuais em memória abrangem até 500 contas recentes. Reiniciar zera esses dados, as contagens por minuto e por provedor e as pausas. As reservas diárias permanecem no banco. Opere uma instância com disco persistente.
- A **duração** inclui a leitura do fluxo. A estimativa de tokens de entrada divide o comprimento do texto por quatro e arredonda para cima. Totais reportados dependem dos eventos de uso que cada provedor envia. Cabeçalhos podem faltar ou estar desatualizados. O monitor observa chamadas reais e não faz sondagens periódicas.
- As tabelas de métricas não armazenam prompts, respostas, credenciais ou diagnósticos brutos. O histórico da conta é separado. O provedor recebe o contexto enviado. Verifique **retenção, preços e faturamento** antes de habilitá-lo. Cancelar pode não impedir cobrança. O modo Free e o indicador da Cloudflare não garantem custo zero. O filtro dinâmico do OpenRouter exige sufixo `:free`, entrada e saída de texto e todos os preços informados iguais a zero. O catálogo fica em cache até cinco minutos. O uso da chave não informa a quantidade de chamadas gratuitas restantes.

## Contrato de extensão futura

A versão 2.2 aceita apenas texto. Os arquivos privados ficam fora das chamadas de IA. Para uma futura versão com multimodalidade ou chamadas de ferramentas, mantenha o contrato atual para clientes de texto e introduza explicitamente os seguintes pontos.

1. Declare capacidades por rota em uma lista autorizada no servidor e valide um esquema versionado antes da reserva. Descobrir um modelo no catálogo ou exibir uma etiqueta na interface não concede permissão.
2. Para mídia, aceite referências a arquivos autorizados para a conta, valide propriedade, tipo, tamanho e consentimento para envio ao destino. Converta o conteúdo no adaptador específico e impeça a leitura de URLs ou caminhos arbitrários.
3. Para ferramentas, separe a proposta do modelo da execução. Valide nome e argumentos contra esquemas permitidos, confira permissões e peça confirmação antes de ações com efeitos externos. Limite rodadas, tempo e custo. Evite repetir uma ação no fallback.
4. Defina eventos de fluxo tipados para cada saída e filtre os campos antes da entrega. Preserve cancelamento, sessão, isolamento, reserva por tentativa e métricas sem conteúdo. Teste também rejeição de capacidades incompatíveis, acesso entre contas e interrupção parcial.

## Verificação local

Execute `node --test tests/usage.test.mjs` em Node.js 24.12 ou posterior. A suíte usa HTTP em `127.0.0.1`, SQLite temporário, relógio controlado, e-mails e provedores simulados. Ela não valida disponibilidade, preços ou faturamento reais.
