# Revisão do Orbit 2.1.0

O foco desta revisão foi impedir que uma pessoa veja o histórico de outra e verificar o acesso por e-mail. Os testes usaram contas fictícias, bancos SQLite descartáveis e serviços de e-mail e IA simulados. O projeto foi verificado em Linux com Node.js 24.22.3, Chromium e WebKit.

## O que passou

| Item | Resultado observado |
|---|---|
| 1. Visual | Cadastro e login foram inspecionados nos dois temas em 320, 390 e 1440 px. A arte ocupa uma área separada, sem cobrir as ações nem criar rolagem horizontal. |
| 2. Teclado móvel emulado | Vinte cenários no WebKit com tela de 390 × 844 px e duas áreas visíveis de 458 e 360 px de altura. O campo ativo e o botão ficaram acessíveis no cadastro, no chat vazio e na conversa em andamento. O segundo cenário incluiu deslocamento vertical de 72 px. |
| 3. Acessibilidade | Cadastro, confirmação, tentativa com senha errada e login concluídos em ambos os temas usando o teclado. Verificados rótulos, foco, exibição da senha e alertas em português para nome vazio, e-mail inválido, senha curta e credenciais incorretas. |
| 4. Formulários | Seis cenários de clique duplo, no computador e em tela móvel, com atraso superior a um segundo. Houve uma única requisição por tentativa. Após desconexão e erro HTTP 503, o formulário manteve nome e e-mail, limpou a senha e aceitou nova tentativa. |
| 5. Validação | A API rejeitou 13 entradas inválidas com HTTP 400, sem criar usuário, sessão ou link. Dois cadastros simultâneos com variações de maiúsculas e espaços no mesmo endereço produziram uma conta e um link válido. |
| 6. Autenticação | Verificados o conteúdo das mensagens, a confirmação, a redefinição, o reenvio, a expiração e o uso único dos links. Sair revogou a sessão. Trocar a senha invalidou as sessões antigas. A recuperação devolveu a mesma resposta para endereços desconhecidos, pendentes e confirmados, inclusive ao atingir o limite individual. O limite geral por IP continua ativo. |
| 7. Histórico | Duas contas usaram o mesmo navegador. Cada uma encontrou apenas suas mensagens ao voltar. A API recusou o acesso com identificador de outra conta. Sair em outra aba removeu a conversa da tela. O botão Voltar não restaurou o histórico da sessão encerrada. O histórico da versão 1.4.1 permaneceu no navegador, sem importação automática. |
| 8. Chat e entrega | Cada clique de envio gerou uma requisição ao provedor simulado. Ao mudar de conversa no meio da resposta, o texto continuou no chat de origem. Na comparação, Gemini 3.1 Flash Lite e GPT OSS 120B via Groq receberam a mesma pergunta, sem histórico, e terminaram em ordem inversa nas colunas corretas. O ZIP inclui a versão compilada e um modelo de configuração sem credenciais. |

## Interface e navegação

- O cabeçalho, o histórico, a identificação dos modelos 20B e 120B, o foco do painel e os comandos foram verificados em Chromium a 390 e 1440 px, nos temas claro e escuro.
- A comparação foi testada com respostas em ordem inversa, espera, interrupção e repetição de uma falha isolada. A central do gateway foi verificada com dados simulados, incluindo limite HTTP 429 e indisponibilidade temporária.
- A revisão incluiu os controles de aparência, as listas de modelos, a navegação pelo mapa 3D e a opção de reduzir movimento do navegador.

## O que falhou e foi corrigido

- O cabeçalho podia esconder controles no celular. Agora o título cede espaço aos botões, e versões como GPT OSS 20B e 120B são identificáveis no seletor.
- Quando um link expirava, o formulário permitia insistir no mesmo link. Agora a tela oferece um pedido novo.
- O painel do sistema deixava o foco ir para a conversa atrás dele no celular. A gaveta agora mantém o foco e pode ser fechada com Esc.
- A busca de comandos sem resultados não explicava o estado. Agora há uma mensagem e uma ação para limpar a consulta.

## Correções de segurança e acesso mantidas da versão 2.0.1

- A resposta do limite individual na recuperação podia revelar pedidos anteriores para um endereço. A API passou a aplicar esse limite sem alterar a resposta pública.
- Uma aba em segundo plano podia aguardar a rede antes de apagar a conversa após a saída em outra aba. A interface agora descarta os dados exibidos quando recebe o aviso de troca de sessão.
- O teclado simulado cobria controles. O formulário também ultrapassava a largura disponível em 320 px. A interface agora usa a área visível do navegador e ajusta a largura dos campos.
- A tela de acesso usava apenas o tema escuro. Agora acompanha a preferência do sistema e permite alternar o tema. A navegação pelo teclado ganhou indicação de foco e mensagens de validação em português.

## Limites da verificação

- A simulação do teclado no WebKit para Linux não reproduz todos os comportamentos do Safari em um iPhone físico. No aparelho, abra o cadastro, toque em cada campo e confirme que consegue tocar em **Criar conta**. Repita com uma conversa vazia e outra com mensagens, inclusive depois de rolar a tela.
- O transporte de e-mail do Resend foi interceptado nos testes. A entrega na caixa de entrada, o domínio e a reputação do remetente dependem da configuração real. Os testes com IA também não medem disponibilidade ou cotas dos provedores.
- A inicialização local foi verificada pelo terminal em Linux. O atalho do Windows não foi executado. O teste de teclado não substitui uma auditoria com leitores de tela.

## Como repetir as verificações

Extraia o ZIP em uma pasta nova e siga o [README](../README.md). Com Node.js 24.12 ou mais recente, use `npm run local` para abrir a compilação incluída. Não é preciso instalar dependências para esse passo. Use os links mostrados no terminal para confirmar uma conta e redefinir a senha. Pare o servidor com Ctrl+C.

Para repetir as suítes do código, execute `npm ci`, `npm test` e `npm run build`. Os testes de contas e mensagens ficam em `tests/accounts.test.mjs` e `tests/auth-mail.test.mjs`. Os testes de interface descritos na tabela foram executados separadamente com Playwright. Para publicar, siga o [guia de produção](PUBLICAR.md).
