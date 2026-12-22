# Arquivos privados no Orbit 2.2

**Meus arquivos** permite enviar, listar, baixar e excluir arquivos da conta. Em outro dispositivo, abra o painel ou use **Atualizar arquivos** para consultar a lista atual. A biblioteca foi introduzida na 2.2. Migrar da 2.1 mantém o histórico separado e inicia a biblioteca vazia. O chat aceita texto e não anexa nem envia esses arquivos aos modelos.

## O que cada cópia preserva

| Operação                                | Conteúdo                                                                                                                                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Preferências → Exportar backup**      | Estado das conversas, modelo, instruções, conversa ativa e tema básico da aba. A importação substitui o estado atual após confirmação.                                                                            |
| **Meu perfil → Dados → Exportar dados** | Perfil, histórico salvo no servidor, cotas, consumo, sessões, eventos recentes e metadados dos arquivos. O navegador acrescenta as preferências locais de aparência e gateway. Baixe os arquivos individualmente. |
| [Backup do SQLite](BANCO.md)            | Banco inteiro de todas as contas, inclusive os conteúdos binários. Restrinja o acesso e proteja a cópia em repouso.                                                                                               |

## API da biblioteca

`src/components/FilesPanel.tsx` usa a [sessão da API](ARQUITETURA.md) para todas as operações. A API identifica o titular pelo cookie e confere `X-Orbit-User`. O identificador do arquivo por si só não autoriza acesso. Um administrador vê totais de uso e só pode baixar os próprios arquivos.

| Requisição               | Entrada e resposta                                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/files`         | Retorna `{files, used, count, limit, maxBytes, maxFiles}`. Cada item contém `id`, `name`, `mime`, `size` em bytes e `created` em milissegundos desde a época Unix. Os mais recentes vêm primeiro. |
| `POST /api/files/upload` | Envie `{name, mime, data}` em JSON. Use Base64 padrão em `data`, sem prefixo de URL. O sucesso retorna HTTP 201, a lista atualizada e `added` com o UUID criado.                                  |
| `GET /api/files/{id}`    | Retorna bytes como `application/octet-stream` para download, com `Content-Disposition: attachment`, `nosniff` e `Cache-Control: private, no-store`.                                               |
| `POST /api/files/delete` | Envie `{id}` em JSON. A resposta HTTP 200 contém a lista atualizada. A exclusão libera a cota imediatamente.                                                                                      |

Por exemplo, um envio de três bytes usa o corpo abaixo.

```json
{ "name": "nota.txt", "mime": "text/plain", "data": "T2kh" }
```

Cada envio cria um UUID, mesmo quando o nome se repete. Se a conexão cair antes da confirmação, atualize a lista antes de reenviar. A biblioteca não faz deduplicação.

## Validação, cotas e erros

- O servidor aceita TXT e MD em UTF-8, PNG, JPG/JPEG e PDF. Valida nome normalizado, extensão, tipo MIME, codificação e sinais básicos do conteúdo. O campo `mime` pode ser vazio quando o navegador desconhece o tipo. MD também aceita `text/plain`. Arquivos vazios são recusados. Essas verificações não detectam todo conteúdo malicioso. Abra apenas documentos confiáveis.
- Cada arquivo pode ter até **5 MiB** e cada conta até **500 arquivos**. O padrão `ORBIT_STORAGE_MIB=50` concede 50 MiB por conta. Em `POST /api/admin/update` com `action: "limits"`, informe também `id`, `version`, `daily` e `storage`. O painel converte MiB em bytes. A API aceita `storage` entre 0 e 10 GiB em bytes ou `null` para herdar o padrão.
- A cota soma os tamanhos originais, sem incluir Base64, histórico, avatar ou espaço adicional do banco. Reduzir a cota preserva os arquivos já salvos. Zero impede novos envios e mantém disponíveis o download e a exclusão.
- Um processo admite até seis transferências simultâneas, com duas por conta, somando envios e downloads. As operações da biblioteca compartilham o limite de 90 requisições por minuto por conta.

| HTTP       | Como proceder                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| 400 ou 415 | Confira o nome, a codificação e a correspondência entre extensão e conteúdo.                                              |
| 401        | Entre novamente na conta correta.                                                                                         |
| 404        | Atualize a lista. Um arquivo inexistente e um arquivo de outra conta produzem a mesma resposta.                           |
| 409        | A conta chegou ao máximo de arquivos. Exclua um antes de tentar de novo.                                                  |
| 413        | Confira o tamanho do corpo e do arquivo. O código `STORAGE_QUOTA` indica que é preciso liberar espaço ou aumentar a cota. |
| 429        | Aguarde as transferências terminarem ou a renovação do limite por minuto.                                                 |

## Persistência local e operação

`server/storage.mjs` grava metadados em `files` e os bytes em `file_contents`. O adaptador síncrono `sqliteObjects(db)` oferece `put(id, bytes)`, `get(id)` e `remove(id)`. O nome de exibição nunca vira caminho de disco. Uma transação verifica consumo e quantidade, insere metadados e salva o conteúdo. Uma falha desfaz tudo. A exclusão da conta remove os dois registros por chaves estrangeiras em cascata.

Envios e downloads mantêm o arquivo inteiro em memória. Base64 aumenta o corpo em aproximadamente um terço. Permita no proxy pelo menos 7 MiB para o envio de um arquivo de 5 MiB e reserve margem própria para o histórico de 12 MiB. O limite por conta não garante espaço livre no volume. Monitore o banco, o WAL e os backups. Excluir um arquivo permite reutilizar páginas no SQLite e pode manter o tamanho físico do banco. Cópias antigas permanecem sujeitas à política de retenção. O Orbit não cifra cada arquivo individualmente.

## Extensão futura para S3

A versão 2.2 usa apenas SQLite. O adaptador atual participa de uma transação local síncrona. Um serviço remoto exige um fluxo assíncrono com recuperação de falhas. Para manter a API e o isolamento por conta, uma implementação futura precisaria das seguintes etapas.

1. Reservar a cota e registrar o objeto como pendente em uma transação curta. Usar uma chave opaca gerada no servidor em um bucket privado.
2. Transferir fora da transação, verificar tamanho e integridade e só então marcar o arquivo como disponível. Reconciliar operações interrompidas, reservas vencidas e objetos órfãos.
3. Verificar sessão e titularidade antes de liberar o download. Ao excluir um arquivo ou uma conta, registrar a remoção remota em uma fila persistente na mesma transação que revoga o acesso. Repetir a remoção com segurança até confirmá-la.
4. Migrar os conteúdos existentes com verificação de integridade. Coordenar versões, retenção, backup e restauração dos objetos com os metadados. Ensaiar recuperação e reversão antes de remover os dados locais.
