# SQLite, migração e recuperação

O Orbit 2.2 usa um arquivo `orbit.sqlite` persistente. A aplicação abre uma conexão com WAL, chaves estrangeiras e até cinco segundos de espera por bloqueios. Mantenha uma instância com disco local persistente. Não coloque o banco em um diretório servido pela web, nem compartilhe o arquivo por rede entre réplicas.

| Modo                            | Caminho                                                          |
| ------------------------------- | ---------------------------------------------------------------- |
| `npm run local` e `npm run dev` | `.orbit-dev/orbit.sqlite` na pasta pessoal do usuário do sistema |
| `npm start`                     | `ORBIT_DATA_DIR/orbit.sqlite`, por padrão `./data/orbit.sqlite`  |
| Docker                          | `/data/orbit.sqlite` no volume persistente montado               |

## Atualizar a 2.1 sem perder dados

1. Confirme o caminho da base e a capacidade disponível para o banco, o WAL e uma cópia integral. Guarde a configuração e a versão antiga do aplicativo separadamente. Pare os escritores da versão antiga antes do backup final de troca.
2. Crie a cópia com o script da 2.2 e ensaie a restauração em um diretório de teste conforme as instruções abaixo. Confira a presença dos usuários e as revisões do histórico sem expor conversas.
3. Abra a **base original** com a 2.2 e a configuração correta. A migração ocorre antes da criação dos serviços da API. Não use o comando de restauração para uma atualização normal, pois a restauração invalida sessões e links.
4. Confira o login, a sincronização do histórico e as cotas antes de retomar o atendimento. Em caso de falha, interrompa a inicialização, preserve a origem e analise o erro em uma cópia.

A versão 2.1 não tinha numeração de esquema. `server/database.mjs` usa `PRAGMA user_version`, independente da versão do aplicativo. A etapa 1 reconhece ou cria as tabelas da 2.1. A etapa 2 adiciona permissões, estados, cotas, eventos, sessões, arquivos e consumo por provedor. A atualização ocorre em uma transação `BEGIN IMMEDIATE`, com validação de referências antes de confirmar. Em caso de erro, esquema e dados voltam juntos ao estado anterior. Um esquema mais novo é recusado. Nunca diminua manualmente o número da versão.

- Contas da 2.1 recebem papel de usuário e os limites do servidor, salvo a função de proprietário definida por `ORBIT_ADMIN_EMAIL`. O valor individual nulo herda a configuração atual. Zero bloqueia novos envios para aquela cota.
- As sessões mantêm expiração e credencial e recebem um UUID público independente. A 2.1 guardava apenas o vencimento. A criação e a última atividade iniciais dessas sessões são aproximadas pelo vencimento menos 14 dias. Para sessões novas, o sistema grava os próprios horários.
- O consumo total de cada dia começa com a soma das linhas disponíveis em `gateway_usage`. Contas apagadas posteriormente deixam de ter estatísticas individuais, mas o total do servidor permanece. Não se recriam métricas históricas ausentes.
- A revisão e o JSON de cada histórico são preservados. A atualização condicional rejeita escritas com revisão desatualizada. Leituras em outra conexão só veem as alterações confirmadas.
- A exclusão de uma conta remove por cascata suas sessões, links, histórico, eventos de segurança, arquivos e métricas individuais. Referências ao titular na auditoria administrativa ficam nulas. O espaço liberado pode ser reutilizado internamente pelo SQLite. O tamanho físico do arquivo não necessariamente diminui. Backups anteriores continuam contendo os dados.

## Gerar uma cópia consistente

Use Node.js 24.12 ou superior. Os exemplos partem da raiz do projeto. Substitua os caminhos pelos do ambiente. Crie previamente as pastas privadas de destino, fora de `dist`, do repositório e de qualquer diretório público. Use um nome exclusivo para cada cópia.

```sh
node scripts/backup.mjs backup ./data/orbit.sqlite ../backups/orbit-antes-de-22.sqlite
```

O script usa a API de backup do SQLite e aceita o banco ativo em WAL. A cópia inclui alterações confirmadas, metadados e conteúdos dos arquivos armazenados no SQLite. Prefira horários de baixa atividade, pois gravações intensas podem prolongar o backup. Copiar só o arquivo principal durante gravações pode perder dados. Para o Docker, monte um segundo volume privado gravável, por exemplo em `/backup`. Dentro do contêiner use `node scripts/backup.mjs backup /data/orbit.sqlite /backup/orbit-antes-de-22.sqlite`.

O script verifica as tabelas essenciais, a integridade SQLite e as chaves estrangeiras. O arquivo é produzido em diretório temporário e publicado por um link físico no mesmo volume. O destino precisa aceitar links físicos e estar livre de arquivos anteriores e auxiliares do SQLite. Em Linux o modo do arquivo é 0600. Configure permissões equivalentes no Windows. Guarde cópias criptografadas, restrinja acesso e defina retenção e periodicidade conforme o volume de dados e a perda máxima tolerável. O script não cifra, agenda ou transfere as cópias.

## Restaurar sem sobrescrever a origem

Restaure apenas backups de procedência confiável. Pare o servidor para a troca. A restauração reverte os dados ao instante da cópia, inclusive permissões, suspensões e senhas. Preserve primeiro a base atual para reconciliação. Crie um diretório privado **novo**, aqui `../recuperado`.

```sh
node scripts/backup.mjs restore ../backups/orbit-antes-de-22.sqlite ../recuperado/orbit.sqlite
```

O comando valida e migra a cópia, apaga as sessões e links de confirmação ou redefinição **na cópia restaurada** e verifica a integridade novamente. Assim, um link ou login revogado depois do backup não volta a funcionar. Os usuários devem entrar novamente ou solicitar links novos. A cópia de origem permanece intacta.

Antes de reabrir o acesso, reconcilie exclusões, papéis, alterações de senha e suspensões posteriores ao backup. Configure `ORBIT_DATA_DIR` para o novo diretório em produção ou monte o novo volume em `/data`. No modo local, com o servidor parado, mantenha a pasta pessoal `.orbit-dev` anterior guardada e só então posicione o diretório restaurado em seu lugar. Faça um teste de acesso com uma conta autorizada. Se necessário voltar à versão 2.1, use o aplicativo antigo e uma cópia preservada **anterior à migração**, com tratamento de sessões e links antigos pelo operador. Não aponte a 2.1 para o esquema novo. Uma reversão sem reconciliação perde gravações feitas desde a cópia.

## Verificação reproduzível

```sh
node tests/migrations.test.mjs
```

A suíte usa diretórios temporários, dados fictícios e uma definição independente do esquema 2.1. Cobre migração e reabertura, reversão de falha, rejeição de versão futura, isolamento e cascatas, restauração com arquivos em WAL, restauração de uma cópia da 2.1 e concorrência de revisões em duas conexões. Os testes não leem bancos reais.

As operações de escrita usam transações síncronas curtas. Não execute chamadas de rede dentro delas. Para evoluir, acrescente uma etapa ao fim da lista de migrações e um teste com a versão anterior. Um futuro adaptador externo de objetos precisará de política própria de consistência, retenção e restauração coordenada com os metadados.
