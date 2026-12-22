# Histórico de versões

## 2.2.0 · Foundation Completion

### Novidades

- Meu perfil reúne sessões ativas, revogação seletiva ou coletiva, eventos de segurança e exportação pessoal. A exclusão exige a senha atual e a palavra EXCLUIR. O proprietário precisa transferir a função antes de apagar a conta.
- O Orbit Admin Center apresenta contas e uso do Gateway, pesquisa paginada, filtros, suspensão, reativação, papéis, cotas e auditoria. As permissões são verificadas no servidor.
- Meus arquivos guarda os originais em SQLite com identificadores aleatórios, validação de conteúdo e cotas por usuário. Nenhum arquivo dessa biblioteca é enviado aos modelos.
- A API separa validação HTTP, permissões, banco, histórico, arquivos, administração e medição de uso. O esquema SQLite passa a ter migrações transacionais e ferramenta de backup e restauração.
- O Gateway registra reservas diárias por conta e servidor e resultados por provedor. A configuração usa uma lista compacta, exibe o estado observado, separa a Cloudflare e permite salvar e restaurar preferências.
- O histórico consulta revisões entre abas e dispositivos, recupera gravações interrompidas e oferece cópia local e resolução explícita de conflitos.

### Correções e desempenho

- A sessão é conferida novamente após operações assíncronas sensíveis. A recuperação de senha dá a mesma resposta para endereços com ou sem conta. Os erros externos passam por filtragem.
- O cliente evita novas rotas após bloqueios internos de cota e impede uma resposta parcial de aparecer em outra conversa.
- A exportação de backup de conversas usa JSON compacto. O Orbit avisa sobre alterações pendentes antes de sair, trocar a senha ou excluir a conta.
- Mensagens estáveis e blocos de código concluídos são reutilizados. Os painéis de administração e arquivos são carregados ao abrir.

### Atualização

- Faça e valide um backup antes da primeira abertura. O [guia do banco](docs/BANCO.md) explica a migração do esquema da 2.1 e a restauração em outro diretório.
- Confira o endereço em `ORBIT_ADMIN_EMAIL`. O titular confirmado passa a ser proprietário. Nenhum cadastro ganha privilégios pela ordem de criação.
- Com `ORBIT_DAILY_REQUESTS=0`, a cota padrão de envio passa a ser zero. Na versão anterior, o valor caía no padrão de 60. Mantenha 60 ou deixe a variável ausente para preservar o padrão. O teto global opcional e os tetos de processo por provedor usam zero para desativar o respectivo limite.
- Compare, catálogo, Puter, Smart Routing, Circuit Breaker, Context Optimizer, cancelamento, Adaptive Nexus e personalização foram mantidos. Consulte as [evidências e limitações](docs/VALIDACAO.md).

## 2.1.0

A versão anterior já tinha cadastro e confirmação por e-mail, recuperação de senha, histórico privado, rotas de texto, comparação de modelos e controles de aparência. A base usada para a migração foi o commit `39eee69`.
