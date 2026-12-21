# Orbit 2.1.0

Versão baseada no Orbit 1.4.1. O projeto inclui o código React + TypeScript, um servidor Node.js, SQLite, e-mails via Resend e a integração com os provedores de IA. A interface está em português do Brasil.

## O que mudou na versão 2.1

- **Acesso**. Se um link tiver vencido ou já tiver sido usado, escolha **Pedir novo link**. Nome e e-mail são preservados após falhas de cadastro.
- **Conversas**. O histórico mostra mais do título. Blocos de código permitem quebrar linhas. Ao mudar de chat durante uma resposta, você vê onde ela continua.
- **Central do gateway**. Veja o provedor e a rota usados no último envio desta sessão, separados da seleção para a próxima pergunta. Os estados aparecem em texto e com ícones.
- **Comparar modelos**. No celular, alterne entre A e B pelos nomes dos modelos e acompanhe o andamento de cada resposta. No computador, veja as duas lado a lado.
- **Aparência e navegação**. As opções básicas e avançadas estão separadas. Use a lista de modelos para navegar sem o mapa 3D. Em telas pequenas, o painel do sistema só abre quando você o solicita.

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

Antes de trocar de versão, exporte um backup em **Preferences → Export backup**. Após entrar na sua conta no Orbit 2.1.0, abra **Preferências → Importar backup**. A importação substitui o histórico, modelo e instruções atuais após confirmação. Exporte o conteúdo atual antes de substituí-lo.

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
