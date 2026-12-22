# Orbit 2.2.0 · Foundation Completion

O Orbit é uma aplicação de chat em português com streaming, comparação de modelos, histórico por conta e personalização visual. Inclui React, TypeScript, a API Node.js e o banco SQLite. A pasta `dist` traz a interface compilada.

## Antes de atualizar a 2.1

**Preserve o banco antes da primeira inicialização.** Siga o [procedimento de backup, migração e restauração](docs/BANCO.md). O primeiro acesso do servidor migra o esquema automaticamente. O modo local usa o mesmo banco pessoal da versão anterior, mesmo em outra pasta. Em produção, preserve o caminho de `ORBIT_DATA_DIR` ou o volume original. Pare a instância antiga antes da troca.

Revise `ORBIT_ADMIN_EMAIL` e `ORBIT_DAILY_REQUESTS`. O e-mail configurado recebe o papel de proprietário após a confirmação. O valor diário zero, que na 2.1 caía no padrão de 60, agora bloqueia novas tentativas do servidor para contas que herdam esse limite. Use 60 ou deixe a variável ausente para manter o padrão. Valores inválidos ou acima de 100.000 impedem a inicialização.

## Novidades da versão

- **[Meu perfil](docs/CONTA.md)** permite consultar e encerrar sessões, acompanhar eventos, exportar os dados da conta e solicitar exclusão definitiva com senha e confirmação escrita. Alterar ou redefinir a senha revoga as sessões.
- **[Admin Center](docs/ADMIN.md)** traz resumo da atividade, busca e filtros, papéis, suspensão, reativação, cotas individuais e auditoria. Para o primeiro acesso, configure `ORBIT_ADMIN_EMAIL` em `.env.local`, reinicie e entre com a conta confirmada correspondente. O painel não abre conversas nem arquivos de outros usuários.
- **[Meus arquivos](docs/STORAGE.md)** guarda TXT, MD, PDF, PNG e JPEG em armazenamento privado local. O limite inicial é de 50 MiB por conta, 5 MiB por arquivo e 500 arquivos. Baixe os originais antes de excluir a conta. O JSON de exportação inclui metadados. Os arquivos não são enviados aos modelos.
- **[Sincronização](docs/ARQUITETURA.md)** consulta a revisão de outras abas e dispositivos e tenta novamente após falhas temporárias. Em conflito, baixe uma cópia local antes de escolher a versão do servidor. A fila pendente vive na memória da aba.
- **[Central do gateway](docs/GATEWAY.md)** mostra o estado dos provedores, cotas e uso. Ajuste provedores, Cloudflare e orçamento de contexto em **Configuração**. Limites internos do Orbit e preços ou limites externos são independentes.

## Abrir no VS Code

1. Pare a versão antiga com Ctrl+C. Guarde uma cópia dela. Extraia o ZIP em uma pasta nova e abra a pasta que contém este arquivo e o package.json.
2. Instale o [Node.js 24 LTS](https://nodejs.org/) atualizado, a partir da versão 24.12. Se você já usa o Orbit, copie seu arquivo privado `.env.local` para a nova pasta. As chaves anteriores continuam com os mesmos nomes. Nunca compartilhe esse arquivo.
3. No Windows, dê dois cliques em **Iniciar-Orbit.cmd**. Ou execute `npm run local` no terminal do VS Code em qualquer sistema. Ambos usam a versão pronta da pasta `dist` e funcionam sem instalar pacotes.
4. Acesse **http://127.0.0.1:5500/** e mantenha o terminal aberto. Para encerrar, pressione Ctrl+C.

**Para editar o código com atualização ao vivo**, pare o modo local e rode os dois comandos abaixo no terminal do VS Code no Windows. No macOS e Linux, troque `npm.cmd` por `npm`.

```powershell
npm.cmd ci
npm.cmd run dev
```

O servidor de desenvolvimento usa o mesmo endereço local. O Live Server do VS Code não executa a API.

**Primeiro acesso local** — Crie uma conta, copie o link de confirmação impresso no terminal, abra-o no navegador e confirme. Depois, entre com e-mail e senha. A recuperação funciona da mesma forma. O modo local nunca envia e-mails reais. Os links são privados. O banco local fica na pasta `.orbit-dev` do usuário do sistema e é separado da produção.

**IA** — Para o Orbit Smart, configure pelo menos uma chave de Groq, OpenRouter ou Gemini em `.env.local` e reinicie o servidor. Sem arquivo anterior, faça uma cópia de `config.exemplo` com o nome `.env.local`. Como alternativa, abra **Modelos → Puter · Automático** e use sua conta externa. Cada provedor define suas cotas, modelos e custos. A disponibilidade dos modelos pode mudar. O cadastro do Orbit independe do login do Puter.

## Trazer conversas da versão 1.4.1

Antes de trocar de versão, exporte um backup em **Preferences → Export backup**. Após entrar na sua conta no Orbit 2.2.0, abra **Preferências → Importar backup**. A importação substitui o histórico, modelo e instruções atuais após confirmação. Exporte o conteúdo atual antes de substituí-lo.

Usando o mesmo navegador e o endereço original, você também pode escolher **Importar histórico local da versão anterior**, se houver dados. Faça isso apenas em um perfil pessoal. Nenhuma conversa antiga é enviada automaticamente. A cópia antiga no navegador permanece até que você a apague. Temas podem ser importados separadamente em **Aparência**.

## Recursos

- **Meu perfil** permite alterar nome e foto, trocar a senha, conectar o Puter e sair. A troca da senha encerra todas as sessões.
- **Histórico** permite pesquisar pelo título, renomear e excluir. Use as reticências ao lado de uma conversa. É possível copiar, editar em uma conversa separada e baixar o chat em Markdown.
- **Modelos** inclui favoritos e filtros. O botão de atualização também consulta o Puter. **Comparar modelos** envia a mesma pergunta a dois modelos do servidor. O resultado pode ser exportado.
- **Ferramentas** reúne gateway, rede 3D, universo de modelos e comandos. Temas e filtros do gateway são preferências locais por conta e navegador.
- **Atalhos** — Ctrl+K abre uma nova conversa, Ctrl+Shift+P abre os comandos, Enter envia e Shift+Enter insere uma linha.
- **Testes** — Após `npm ci`, execute `npm test` e `npm run build`. Veja o [relatório da revisão](docs/VALIDACAO.md). As suítes usam bancos temporários e serviços simulados. Elas não gastam cota de IA nem enviam e-mails.

## Colocar na internet

Consulte [o guia de publicação](docs/PUBLICAR.md). A produção usa um único servidor com disco persistente, HTTPS e e-mail verificado. A pasta dist sozinha não fornece cadastro, histórico ou gateway. Os arquivos DESIGN.md e GATEWAY-V1.3.md em docs são registros das versões anteriores.

## Documentação de engenharia

Consulte a [arquitetura e os contratos](docs/ARQUITETURA.md), a [medição de desempenho](docs/PERFORMANCE.md), o [histórico de alterações](CHANGELOG.md) e o [relatório de entrega, testes e limitações](docs/VALIDACAO.md). As instruções de configuração para HTTPS, Resend, proxy, Docker e limites estão no [guia de publicação](docs/PUBLICAR.md).
