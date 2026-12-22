# Desempenho de conversas longas

A versão 2.1 já agrupava os trechos recebidos em intervalos de 80 ms e reutilizava o Markdown das respostas anteriores. Mesmo assim, cada lote executava de novo o código dos avatares, rótulos e botões de todo o histórico.

Na 2.2, `MessageRow` usa `React.memo`. Como `useOrbit` preserva as referências das mensagens anteriores, um novo trecho só exige renderizar a linha que mudou. Mudanças de perfil, catálogo ou estado de geração continuam atualizando os controles. As ações de criar uma cópia e tentar novamente consultam a conversa e as funções vigentes após cada atualização do React. O rascunho chega apenas à linha em edição.

O componente `CodeBlock` também reutiliza blocos concluídos enquanto a resposta cresce. Um bloco que ainda recebe código continua sendo atualizado. A lista de mensagens ainda é percorrida a cada lote e o Markdown da resposta em andamento ainda é analisado por inteiro.

## Medição no Chromium

O teste abre o aplicativo compilado em 1440 × 900, com animações reduzidas e perfil estático. O histórico contém 100 perguntas e 100 respostas com código. Uma nova resposta começa com um bloco de código enviado em duas partes e quatro itens de aquecimento. O teste cronometra os 24 itens seguintes. Um observador do DOM confirma a exibição de cada item antes de liberar o próximo.

A métrica é o aumento de `ScriptDuration` do Chrome DevTools Protocol, em milissegundos, dividido pelos 24 lotes. Ela inclui os scripts da página e a instrumentação. O tempo ocioso entre lotes fica de fora. Os resultados não medem o tempo de resposta de um provedor, a pintura da tela ou o consumo de memória. Os valores variam com a máquina e a carga do sistema.

A sessão, a sincronização e a resposta em fluxo são simuladas no navegador. O teste bloqueia pedidos externos e também verifica o conteúdo recebido, a quebra de linhas, a cópia do código antigo e novo, a repetição da última pergunta, a criação de uma cópia e a edição em outra conversa.

### Resultados locais

O ensaio usou Chromium 156.0.8078.79 em modo headless, Playwright 1.62.0, Node 24.22.3 e Vite 7.3.8. Foram três execuções por versão, alternando a ordem dos builds. Cada célula de execução mostra o tempo médio de script por lote, em milissegundos.

| Build                                  | Execução 1 | Execução 2 | Execução 3 | Mediana |
| -------------------------------------- | ---------: | ---------: | ---------: | ------: |
| 2.1 original                           |      4,564 |      5,431 |      4,459 |   4,564 |
| 2.1 com Conversation e Markdown da 2.2 |      3,664 |      2,367 |      2,984 |   2,984 |
| 2.2 integrada em desenvolvimento       |      3,222 |      3,968 |      5,265 |   3,968 |

A troca isolada dos dois componentes reduziu a mediana em **34,6%**. No build integrado, a mediana ficou **13,1%** abaixo da 2.1. Houve variação entre execuções, inclusive uma execução da 2.2 integrada mais lenta que a da 2.1. Esta amostra pequena serve de referência local, sem garantir o mesmo ganho em outros ambientes.

## Reprodução

Use as dependências já instaladas do projeto. O teste opcional requer Python 3, Playwright para Python e Chromium. Defina `CHROMIUM` se o executável tiver outro nome ou caminho. Uma execução com apenas uma pasta de build também funciona.

```bash
npm run build
python3 tests/perf/conversation.py dist
```

Para comparar a 2.1 original, a mesma versão com apenas os dois componentes otimizados e o build da 2.2, execute na raiz de um clone com o commit `39eee69` disponível. Os comandos usam uma pasta temporária fora do projeto.

```bash
base=$(mktemp -d)
git archive 39eee69 | tar -x -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
(cd "$base" && node_modules/.bin/vite build --outDir antes)
cp src/components/Conversation.tsx src/components/Markdown.tsx "$base/src/components/"
(cd "$base" && node_modules/.bin/vite build --outDir isolado)
node_modules/.bin/vite build --outDir "$base/atual"
python3 tests/perf/conversation.py "$base/antes" "$base/isolado" "$base/atual"
```
