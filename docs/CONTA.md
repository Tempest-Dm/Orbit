# Conta e privacidade no Orbit 2.2

## Entrar ou recuperar o acesso

Crie uma conta com nome, e-mail e senha de 10 a 128 caracteres. Abra o link recebido e selecione **Confirmar e-mail**. Depois, entre com a senha escolhida. O link vale por 24 horas e só funciona uma vez. Se pedir outro link de confirmação, use o mais recente.

Para recuperar o acesso, escolha **Esqueci minha senha** na tela de login. Se o endereço tiver uma conta confirmada, o Orbit enviará um link de uso único válido por 30 minutos. Depois de redefinir a senha, entre novamente nos seus dispositivos. Em desenvolvimento local sem serviço de e-mail configurado, procure o link no terminal do servidor.

## Meu perfil

Selecione seu nome no menu lateral. No celular, abra o menu no canto superior esquerdo.

- **Perfil** permite alterar o nome e escolher ou remover a foto. Selecione uma imagem PNG, JPEG ou WebP de até 8 MiB. O navegador recorta o centro e converte a foto em um JPEG de 240 × 240 pixels. Selecione **Salvar alterações** para confirmar.
- **Segurança** permite trocar a senha informando a atual e a nova. A troca encerra todas as sessões, inclusive a atual, e invalida os links de recuperação pendentes.
- **Sessões** mostra início, última atividade e vencimento de cada acesso ativo. A data e a hora seguem o fuso horário do navegador. A atividade pode levar cerca de um minuto para ser atualizada. Selecione **Atualizar** para consultar o servidor. Para revisar os dez eventos mais recentes, expanda **Atividade de segurança recente**.
- **Dados** permite baixar suas informações e excluir a conta. As duas ações pedem a senha atual.

### Encerrar acessos

A sessão expira 14 dias após o login. Em **Sessões**, use **Encerrar** ao lado de um acesso específico ou **Encerrar outras sessões** para manter apenas o atual. O código abreviado identifica a sessão. O Orbit não exibe o endereço IP nem o nome do dispositivo. Se tiver dúvidas sobre um acesso, encerre as outras sessões e altere a senha.

O servidor recusa novos pedidos de sessões revogadas. Uma tela já aberta em outro dispositivo pode continuar exibindo dados até que volte a se comunicar com o Orbit. Para encerrar a sessão deste navegador, escolha **Sair da conta**. Se conectou o Puter, desconecte-o antes de compartilhar o dispositivo.

### Guardar alterações pendentes

Se o histórico da aba tiver alterações que ainda não chegaram ao servidor, o Orbit pede confirmação antes de sair, trocar a senha ou concluir a exclusão. **Cancele a ação**, feche o perfil e escolha **Baixar cópia local** no aviso da conversa. Guarde o arquivo `orbit-copia-local.json`. Se a conexão voltar, confira o estado da sincronização antes de sair. A confirmação de perda vale para a aba atual. Confira também as demais abas e dispositivos.

### Exportar os dados

Em **Dados**, informe a senha e selecione **Exportar dados**. Guarde `orbit-dados-pessoais.json` em local privado. O arquivo pode conter conversas e instruções pessoais em texto legível.

O JSON `orbit-personal-v1` inclui o perfil, o histórico salvo no servidor, as preferências de aparência e do gateway deste navegador, as cotas, o consumo registrado, as sessões ativas, até 100 eventos de segurança e a lista de arquivos com nome, tipo, tamanho, identificador e data. Alterações pendentes, senhas, credenciais de sessão e conteúdo dos arquivos ficam de fora. Para obter os arquivos, abra **Meus arquivos** e baixe cada um separadamente. Para importar conversas em outra instalação, use o backup de histórico em **Preferências**.

### Excluir a conta

1. Exporte seus dados e baixe os arquivos que quiser guardar.
2. Em **Dados**, selecione **Excluir minha conta**. Para desistir, use **Cancelar exclusão**.
3. Digite `EXCLUIR` em maiúsculas, informe a senha atual e selecione **Excluir definitivamente**.

A exclusão é irreversível. O Orbit apaga da base ativa o perfil, o histórico, os arquivos, as sessões, os links, os eventos de segurança e as métricas individuais. O navegador que conclui a exclusão também remove as preferências locais de aparência e do gateway dessa conta. Contas externas, cópias baixadas, dados locais de outros dispositivos e backups anteriores permanecem. Consulte [Banco e recuperação](BANCO.md) para entender a retenção de totais agregados e registros administrativos.

A conta principal não pode ser excluída enquanto estiver configurada como proprietária. Para transferir a administração, o responsável pelo servidor deve configurar `ORBIT_ADMIN_EMAIL` com o endereço de outra conta confirmada, reiniciar o serviço e verificar o acesso do novo titular.

## Teste local de navegador

A partir da raiz do projeto, com Node.js 24.12 ou superior, dependências do projeto instaladas e Python com Playwright e Chromium disponíveis, execute o teste separadamente de `npm test`.

```sh
npm run build
python3 tests/browser/account.py
```

Para preparar um ambiente Python novo, instale `playwright` com `python3 -m pip install playwright` e, se necessário, instale o navegador com `python3 -m playwright install chromium`. A variável `ORBIT_CHROMIUM` aceita o caminho de um executável específico. `ORBIT_TEST_DIST` substitui a pasta `dist` por outra compilação e `ORBIT_TEST_SHOTS` indica onde salvar capturas PNG opcionais.

O teste usa o servidor da API em uma porta aleatória de `127.0.0.1`, SQLite em memória, contas fictícias e dois contextos independentes do Chromium. Simula a entrega de e-mails e a resposta de IA e bloqueia pedidos externos do navegador. Exercita cadastro, confirmação, login, foto, nome, revogação, falha de sincronização, download e leitura dos JSONs, troca e recuperação de senha, exclusão em tela estreita e proteção da conta principal. Não acessa a base do usuário.
