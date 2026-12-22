# Orbit Admin Center

O painel permite acompanhar o uso do servidor, gerenciar o acesso das contas e consultar a auditoria. O acesso depende de uma conta confirmada, sem suspensão, com o papel de proprietário ou administrador. A API confere a sessão e as permissões em cada operação, inclusive no modo local.

## Primeiro acesso

1. Escolha um endereço de e-mail sob seu controle. Defina `ORBIT_ADMIN_EMAIL` no ambiente do servidor. Para testar localmente, use `.env.local` na raiz do projeto. Se o arquivo ainda não existir, copie `config.exemplo`. Mantenha as demais configurações existentes.
2. Inicie ou reinicie o servidor. Com as dependências instaladas, use `npm run dev` ou, após `npm run build`, `npm run local`. Abra [o Orbit local](http://127.0.0.1:5500/). Para produção, siga o [guia de publicação](PUBLICAR.md).
3. Cadastre o endereço configurado e confirme o link. No modo local, o terminal exibe o link. Em produção, consulte a caixa de entrada. Se a conta já estiver confirmada, basta entrar novamente.
4. Abra **Admin Center** no menu lateral. No celular, toque primeiro em **Abrir menu**. Pelo teclado, pressione **Ctrl + Shift + P**, digite `admin`, pressione **Tab** e depois **Enter**. Use **Esc** para fechar.

Exemplo de configuração local com um endereço fictício

```dotenv
ORBIT_ADMIN_EMAIL=responsavel@example.org
ORBIT_DAILY_REQUESTS=60
ORBIT_STORAGE_MIB=50
```

O servidor aceita um único endereço de proprietário. A configuração não cria uma conta nem confirma o e-mail. Sem essa variável, ninguém recebe automaticamente o papel de proprietário. Os administradores já cadastrados mantêm suas permissões.

## Papéis e transferência

| Papel         | Permissões                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Proprietário  | Consulta o painel e a auditoria, ajusta cotas, suspende e reativa usuários e administradores. Só o proprietário pode conceder ou retirar o papel de administrador. |
| Administrador | Consulta o painel e a auditoria. Pode ajustar cotas, suspender e reativar usuários comuns já confirmados.                                                          |
| Usuário       | Acessa os próprios dados. Não tem acesso ao Admin Center.                                                                                                          |

O painel bloqueia alterações na própria conta, no proprietário e em contas pendentes. O proprietário e os administradores também podem consultar a telemetria do processo e o uso da chave OpenRouter no Gateway. O Admin Center exibe nomes, e-mails, estados de acesso e totais de uso. As conversas e o conteúdo dos arquivos permanecem privados.

Para **transferir a propriedade**, verifique se a nova conta já está confirmada e sem suspensão. Atualize `ORBIT_ADMIN_EMAIL`, reinicie o servidor e entre com a nova conta. Confira o acesso da pessoa anterior em **Usuários**. Ela volta ao papel salvo no banco e pode continuar como administradora. Se necessário, retire essa permissão no painel. A transferência também é necessária antes que o proprietário possa excluir a própria conta.

## Como ler o resumo

| Indicador   | O que entra na contagem                                                                                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cadastradas | Todas as contas presentes no banco, inclusive as confirmadas sem sessão válida.                                                                                              |
| Ativas      | Contas confirmadas, sem suspensão e com pelo menos uma sessão válida. Várias sessões da mesma conta contam uma vez. Uma sessão válida não indica atividade naquele instante. |
| Pendentes   | Contas sem confirmação de e-mail e sem suspensão.                                                                                                                            |
| Suspensas   | Contas com o acesso bloqueado pela administração.                                                                                                                            |

Por isso, a soma de **Ativas**, **Pendentes** e **Suspensas** pode ficar abaixo de **Cadastradas**. Em **Usuários**, o filtro **Confirmadas** inclui as contas ativas e as confirmadas sem sessão, desde que estejam sem suspensão.

**Gateway de hoje** agrupa por provedor as tentativas do dia UTC. Cada tentativa reservada antes do envio conta, inclusive em comparações, novas tentativas automáticas, falhas e cancelamentos. A média em milissegundos considera apenas resultados registrados. Uma tentativa em curso ou interrompida pode ficar sem resultado. O Puter usa a conta externa e fica fora desses totais. O contador global de proteção do servidor preserva o consumo de contas excluídas, cujas métricas individuais deixam de aparecer no painel.

**Armazenamento** mostra o número e o tamanho total dos arquivos em **Meus arquivos**. O histórico de conversas tem um limite separado de 12 MiB por conta. As datas da interface usam o fuso do navegador. Selecione **Atualizar** para consultar os dados atuais.

## Gerenciar contas e cotas

Em **Usuários**, procure parte do nome ou do e-mail, escolha um filtro e pressione **Buscar** ou **Enter** no campo de pesquisa. A busca ignora acentos e diferenças entre maiúsculas e minúsculas. A lista mostra até 20 contas por página. Escolha **Gerenciar** ao lado do endereço correto.

| Campo                | Padrão do servidor        | Faixa individual                                              | Efeito do zero                                   |
| -------------------- | ------------------------- | ------------------------------------------------------------- | ------------------------------------------------ |
| Pedidos por dia UTC  | `ORBIT_DAILY_REQUESTS=60` | 0 a 100.000, em números inteiros                              | Bloqueia novas tentativas pelo gateway da conta. |
| Armazenamento em MiB | `ORBIT_STORAGE_MIB=50`    | 0 a 10.240 MiB, com frações arredondadas ao byte mais próximo | Bloqueia novos uploads.                          |

- **Ajustar cotas** — Preencha um ou ambos os campos. Um campo vazio passa a usar o padrão do servidor. Selecione **Salvar cotas**, confira os valores e escolha **Confirmar alteração**. A mudança vale para os próximos pedidos e uploads, sem encerrar sessões. Reduzir a cota preserva os arquivos e o consumo já registrado.
- **Suspender conta** — Confira o e-mail e confirme. A ação bloqueia o acesso, invalida as sessões e os links de autenticação e mantém os dados da conta. **Reativar conta** permite um novo login. As sessões antigas continuam inválidas.
- **Alterar papel** — Escolha **Tornar administrador** ou **Remover permissão administrativa** e confirme. A mudança invalida as sessões e os links de autenticação. Para promover uma conta suspensa, reative-a primeiro.

Os padrões no ambiente aceitam apenas inteiros nas faixas indicadas. A cota diária se renova à meia-noite UTC. O espaço para arquivos é cumulativo. Cada arquivo pode ter até 5 MiB, com até 500 arquivos por conta. Consulte os [limites de arquivos](STORAGE.md) e os [limites do gateway](GATEWAY.md) para os demais controles. O valor `ORBIT_SERVER_DAILY_REQUESTS=0` desativa apenas o teto diário global. As cotas individuais e dos provedores continuam valendo.

## Auditoria e conflitos

**Auditoria** lista primeiro as alterações mais recentes, com data, ação, responsável e conta afetada. Mudanças de papel e de cotas mostram os valores anteriores e novos. O painel usa o nome atual e os oito primeiros caracteres do identificador. Se uma conta for excluída, o evento permanece com a indicação **Conta removida**.

A alteração e seu registro são gravados na mesma transação. Se outra pessoa tiver alterado a conta desde a abertura do formulário, o servidor recusa a gravação com HTTP 409. Selecione **Voltar à lista**, confira os dados atualizados e revise a ação antes de confirmar novamente. Em caso de HTTP 429 no painel, aguarde o próximo minuto. A API administrativa aceita até 120 solicitações por conta a cada minuto.

## Teste local de navegador

Com [Python, Playwright e Chromium configurados](CONTA.md#teste-local-de-navegador), execute na raiz do projeto, separadamente de `npm test`.

```sh
npm run build
python3 tests/browser/admin.py
```

O teste abre o painel em 1440 e 390 px e verifica busca, paginação, foco pelo teclado, cotas, suspensão, reativação, permissões, auditoria e conflitos de edição. Usa a API em uma porta livre de `127.0.0.1`, SQLite em memória e contas fictícias. Os acessos externos ficam bloqueados.

Para salvar capturas PNG, defina `ORBIT_TEST_SHOTS` com a pasta de destino. Use `ORBIT_TEST_DIST` para escolher outra compilação ou `ORBIT_CHROMIUM` para indicar o executável do navegador.
