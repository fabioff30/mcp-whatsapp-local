# Segurança

## Como reportar uma falha

Não abra uma issue pública para falhas de segurança.

Use o aviso privado do GitHub (GitHub Security Advisories):

1. Entre em <https://github.com/fabioff30/mcp-whatsapp-local/security/advisories/new>.
   Ou, na página do projeto, abra a aba **Security** e clique em **Report a vulnerability**.
2. Conte o que acontece, como reproduzir e qual versão você usou (a versão está no `package.json` ou no nome do arquivo `.mcpb`).
3. Não mande conversas, números, sessões nem o arquivo `dados.db` de ninguém. Se precisar de um exemplo, use dados inventados.

Só quem mantém o projeto vê o aviso. Este é um projeto mantido por voluntários e não há prazo garantido de resposta, mas falhas que expõem dados vêm na frente de qualquer outra coisa.

## O que é escopo

Conte para nós se você achar um jeito de:

- mensagens, transcrições, contatos ou a sessão do WhatsApp saírem do computador da pessoa por causa deste programa (além da conexão normal com o WhatsApp e do download do modelo de transcrição);
- ler a pasta de dados ou o `dados.db` sendo outro usuário do mesmo computador, quando o sistema permite restringir (macOS e Linux);
- acessar a página do QR de fora do próprio computador, ou sem o endereço completo que o programa gera;
- texto de mensagem, número ou contato aparecer nos logs;
- uma mensagem ir para o destinatário errado, por exemplo por confusão entre número e conversa;
- passar do limite de 30 envios por hora;
- o instalador apagar ou corromper a configuração de outro servidor num aplicativo;
- uma dependência do projeto com falha conhecida que afete este uso.

## O que não é escopo

- A suspensão do número pelo WhatsApp. É um risco conhecido do uso de uma API não oficial; veja o aviso de risco no README.
- Falhas do próprio WhatsApp, do Baileys ou de outras bibliotecas que não dependam do jeito como este projeto as usa. Reporte direto a elas.
- O comportamento do assistente de IA (Claude, Cursor, Codex, Antigravity...), inclusive o que ele faz com o que lê. Mensagens de terceiros podem conter instruções; as descrições das ferramentas mandam o assistente não segui-las e confirmar com a pessoa antes de enviar. Se você achar um caso em que uma mensagem recebida faz o assistente enviar algo sem a pessoa confirmar, conte para nós mesmo assim.
- Ataques que exigem já ter controle da conta da pessoa no computador.
