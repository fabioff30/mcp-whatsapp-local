# WhatsApp (local) para o Claude e outros assistentes

Use o seu WhatsApp pessoal no Claude, no Cursor, no Codex e no Antigravity: ler conversas, achar o que ficou sem resposta, transcrever áudios e responder, tudo rodando no seu computador.

**Experimental:** ainda não foi testado com um WhatsApp de verdade. Leia o [aviso de risco](#aviso-de-risco) antes de usar.

## Experimental

Este projeto é novo. O que já foi testado é só a parte automática: cerca de 300 testes que rodam no computador de quem desenvolve, sem WhatsApp de verdade. Eles cobrem:

- o banco de dados local (gravação, busca de texto e pendências);
- a tradução dos eventos do WhatsApp para o banco, com eventos gravados de exemplo (mensagens repetidas, editadas e apagadas);
- a conexão e a trava entre aplicativos, com um WhatsApp simulado;
- as 11 ferramentas, uma por uma, com dados de exemplo;
- o instalador, com arquivos de configuração de exemplo de cada aplicativo;
- a linha de comando, a página do QR e o arquivo da extensão do Claude Desktop;
- a transcrição de áudio (um teste lento, que baixa o modelo e transcreve um áudio de verdade).

> Ainda não foi testado de ponta a ponta com um WhatsApp de verdade. Se você testar, conte como foi numa issue.

### O que ainda não foi verificado

- Parear, sincronizar o histórico e enviar mensagens com um WhatsApp de verdade.
- O uso no Windows e no Linux, na prática.
- A extensão `.mcpb` instalada dentro do Claude Desktop. Isso inclui saber qual versão do Node o Claude Desktop traz embutida: o programa precisa do Node 22.16 ou mais novo, ou do 24 em diante (por causa do banco `node:sqlite` com a busca de texto).
- Macs com processador Intel, inclusive a instalação pelo `npx` (o npm baixa partes nativas que o programa não usa, e não se sabe se a instalação passa nesses Macs).
- Se o Antigravity, o Cursor e o Codex de fato carregam a configuração escrita pelo instalador.
- Quanto demora a primeira execução pelo `npx` (ele baixa e prepara o projeto) e a abertura do servidor nos aplicativos depois disso.
- Se o `npx` refaz a consulta ao GitHub a cada abertura do aplicativo (o que deixaria a abertura mais lenta e dependente da internet).
- O nome com que este computador aparece na lista de aparelhos conectados do celular.

Por isso a lista de [Problemas](#problemas) e o [roteiro de teste](#roteiro-de-teste-para-voluntários) estão aqui. Sua ajuda testando vale muito.

## O que é e o que não é

**É** um programa que roda no seu computador e liga o seu WhatsApp ao assistente de IA que você já usa. Ele funciona como o WhatsApp Web: o computador vira um "aparelho conectado" ao seu celular. As mensagens ficam guardadas num arquivo no seu computador, e o assistente consulta esse arquivo quando você pede.

Serve para uso pessoal, por exemplo:

- saber quem está esperando resposta;
- achar uma conversa antiga;
- transcrever os áudios que você não teve tempo de ouvir;
- responder uma mensagem de vez em quando.

**Não é** ferramenta de disparo em massa, de atendimento automático ou de monitorar outras pessoas. O envio tem limite de 30 mensagens por hora, de propósito.

<a id="aviso-de-risco"></a>

## ⚠️ Aviso de risco

- Este projeto usa uma API não oficial do WhatsApp, chamada Baileys.
- Isso vai contra os Termos de Serviço do WhatsApp. O seu número pode ser suspenso.
- Enviar mensagens por aqui aumenta esse risco. Ler é mais seguro do que enviar.
- Este projeto não tem nenhuma relação com o WhatsApp nem com a Meta.
- Recomendação: teste primeiro com um número secundário, que você não se importe de perder.

Usando, você assume esse risco.

## Requisitos

- Um computador com Windows, macOS ou Linux.
- Um destes caminhos:
  - **Claude Desktop** (Windows ou macOS): não precisa instalar mais nada.
  - **Os outros aplicativos** (Claude Code, Cursor, Codex, Antigravity, ou o Claude Desktop sem a extensão): precisa do **Node.js 22.16 ou mais novo** (no Node 23 não funciona; use o 24 ou mais novo) e do **Git**. Veja [como instalar o Node](#como-instalar-o-node) e [como instalar o Git](#como-instalar-o-git).
- O celular com o WhatsApp, à mão, para conectar.
- Internet. Na primeira transcrição de áudio, o programa baixa um modelo de cerca de 80 MB.

## Instalação no Claude Desktop

O jeito mais fácil é a extensão do Claude Desktop, um arquivo que termina em `.mcpb`.

1. Abra a página de versões do projeto: <https://github.com/fabioff30/mcp-whatsapp-local/releases>. A versão mais nova está marcada como "Pre-release" (versão de teste).
2. Em "Assets", baixe o arquivo `mcp-whatsapp-local-<versão>.mcpb` (por exemplo `mcp-whatsapp-local-0.1.1.mcpb`). Ele tem cerca de 50 MB.
   <!-- PRINT: página de Releases com o arquivo .mcpb destacado -->
3. Abra o Claude Desktop.
4. Dê dois cliques no arquivo baixado. Se não funcionar, abra no Claude Desktop o menu de Configurações, entre em **Extensões** e arraste o arquivo para essa tela. (O nome dos menus pode mudar um pouco entre versões do Claude Desktop.)
   <!-- PRINT: tela de Extensões do Claude Desktop -->
5. Confira as informações e clique em **Instalar**. Se aparecer um aviso sobre a origem da extensão, saiba que este projeto não é da Anthropic nem verificado por ela. Instale só se você aceita o [aviso de risco](#aviso-de-risco).
   <!-- PRINT: janela de instalação da extensão -->
6. Deixe a extensão **ativada**.
7. Opcional: nas configurações da extensão você pode escolher:
   - **Modelo de transcrição de áudio:** `base` (padrão, mais leve e rápido) ou `small` (entende melhor o português, mas é mais lento e baixa cerca de 250 MB);
   - **Pasta dos dados:** deixe em branco para usar a pasta padrão.
   <!-- PRINT: configurações da extensão -->
8. Abra uma conversa nova no Claude e siga [Como conectar o WhatsApp](#como-conectar-o-whatsapp).

## Instalação nos outros aplicativos

Vale para Claude Code, Cursor, Codex e Antigravity. Vale também para o Claude Desktop, se você não quiser ou não conseguir usar a extensão.

### Como instalar o Node

1. Entre em <https://nodejs.org/pt-br/download>.
2. Baixe a versão **LTS** para o seu sistema e instale como qualquer programa (avançar, avançar, concluir).
3. Feche e abra de novo o terminal (veja abaixo).
4. Para conferir, digite `node --version` e aperte Enter. Deve aparecer `v24` ou mais (ou `v22.16.0` ou mais, no Node 22). O Node 23 não serve.

### Como instalar o Git

O `npx` usa o Git para baixar o programa do GitHub. Sem ele, o comando falha.

- **Windows:** entre em <https://git-scm.com/downloads/win>, baixe o instalador e instale deixando as opções como vêm (avançar, avançar, concluir). Depois feche e abra de novo o terminal.
- **macOS:** no terminal, digite `git --version` e aperte Enter. Se aparecer uma janela pedindo para instalar as "Ferramentas de Linha de Comando" (Command Line Developer Tools), aceite e espere terminar. Se aparecer um número de versão, o Git já está instalado.
- **Linux:** instale pelo gerenciador de pacotes do seu sistema. No Ubuntu e no Debian: `sudo apt install git`.

Para conferir, digite `git --version` e aperte Enter. Deve aparecer um número de versão.

### Como abrir o terminal

- **Windows:** clique no menu Iniciar, digite `Prompt de Comando` e abra. Prefira o Prompt de Comando ao PowerShell, que às vezes bloqueia o `npx`.
- **macOS:** aperte Command + Espaço, digite `Terminal` e aperte Enter.
- **Linux:** em muitos sistemas, aperte Ctrl + Alt + T.

### Instalar com um comando

No terminal, copie e cole este comando e aperte Enter:

```
npx -y github:fabioff30/mcp-whatsapp-local instalar
```

Na primeira vez ele baixa e prepara o programa, o que pode demorar alguns minutos. Depois:

1. Ele mostra os aplicativos que encontrou no computador e pergunta se pode configurar. Digite `s` e aperte Enter.
2. Antes de mudar cada arquivo de configuração, ele guarda uma cópia. O nome da cópia termina em `.bak-` e a data.
3. Ele pergunta se você quer conectar o WhatsApp agora. Se quiser, digite `s`. Depois digite seu número para receber um código, ou só aperte Enter para usar o QR. Veja [Como conectar o WhatsApp](#como-conectar-o-whatsapp).
4. Ele pergunta se pode baixar agora o modelo de transcrição de áudio (cerca de 80 MB). Se disser que não, o modelo é baixado na primeira vez que você pedir uma transcrição.
5. No fim, **feche e abra de novo** os aplicativos para o WhatsApp aparecer neles.

<!-- PRINT: terminal com a saída do comando instalar -->

### Configuração manual

Se o instalador não achou o seu aplicativo, ou se você prefere fazer à mão, coloque a configuração abaixo no arquivo do aplicativo. Se o arquivo já tiver outros servidores dentro de `mcpServers`, acrescente só o bloco `"whatsapp"`, separado dos outros por vírgula.

**Onde fica o arquivo de cada aplicativo:**

| Aplicativo | Arquivo |
|---|---|
| Claude Desktop | macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`<br>Windows: `%APPDATA%\Claude\claude_desktop_config.json` |
| Cursor | `~/.cursor/mcp.json` (no Windows, `%USERPROFILE%\.cursor\mcp.json`) |
| Codex | `~/.codex/config.toml` (ou `config.toml` dentro da pasta de `CODEX_HOME`, se você usa essa variável) |
| Antigravity | `~/.gemini/antigravity/mcp_config.json` |
| Claude Code | não tem arquivo; use o comando mais abaixo |

O sinal `~` quer dizer a sua pasta de usuário.

**Claude Desktop, Cursor e Antigravity, no macOS e no Linux:**

```json
{
  "mcpServers": {
    "whatsapp": {
      "command": "npx",
      "args": ["-y", "github:fabioff30/mcp-whatsapp-local"]
    }
  }
}
```

**Claude Desktop, Cursor e Antigravity, no Windows:**

```json
{
  "mcpServers": {
    "whatsapp": {
      "command": "cmd",
      "args": ["/c", "npx", "-y", "github:fabioff30/mcp-whatsapp-local"]
    }
  }
}
```

No Windows o `cmd /c` é necessário: sem ele os aplicativos não acham o `npx`.

**Codex (`config.toml`), no macOS e no Linux:**

```toml
[mcp_servers.whatsapp]
command = "npx"
args = ["-y", "github:fabioff30/mcp-whatsapp-local"]
```

**Codex, no Windows:**

```toml
[mcp_servers.whatsapp]
command = "cmd"
args = ["/c", "npx", "-y", "github:fabioff30/mcp-whatsapp-local"]
```

**Claude Code**, num terminal:

```
claude mcp add --scope user whatsapp -- npx -y github:fabioff30/mcp-whatsapp-local
```

No Windows:

```
claude mcp add --scope user whatsapp -- cmd /c npx -y github:fabioff30/mcp-whatsapp-local
```

**Para usar o modelo de transcrição `small`** (melhor em português, mais lento), acrescente a variável `MCP_WHATSAPP_MODELO`. No JSON, dentro do bloco `"whatsapp"`:

```json
"env": { "MCP_WHATSAPP_MODELO": "small" }
```

No Codex, dentro da seção `[mcp_servers.whatsapp]`:

```toml
env = { MCP_WHATSAPP_MODELO = "small" }
```

Atenção: rodar o `instalar` de novo reescreve a entrada `whatsapp` e tira essa variável.

Depois de mudar o arquivo, feche e abra de novo o aplicativo.

### Comandos do terminal

Todos começam com `npx -y github:fabioff30/mcp-whatsapp-local`:

| Comando | O que faz |
|---|---|
| `instalar` | configura o WhatsApp no Claude Desktop, Claude Code, Cursor, Codex e Antigravity |
| `parear` | conecta o seu WhatsApp (abre uma página com o QR) |
| `parear --numero 5584900000088` | conecta com um código para digitar no celular, em vez do QR (use o seu número, com DDI e DDD, só dígitos) |
| `status` | mostra se o WhatsApp está conectado e como está a sincronização |
| `sair` | desconecta este computador do seu WhatsApp e pergunta se apaga os dados guardados |
| `desinstalar` | tira a configuração dos aplicativos e, se você quiser, apaga os dados |
| `--ajuda` | mostra a ajuda |

Sem comando, ele roda o servidor. É assim que os aplicativos o iniciam; você não precisa deixar nada aberto no terminal.

## Como conectar o WhatsApp

Você só faz isso uma vez. Há dois jeitos: com um código de 8 letras e números ou com o QR.

### Pelo código (pedindo ao assistente)

1. Numa conversa com o assistente, escreva algo como:

   > Conecta meu WhatsApp. Meu número é 5584900000088.

   Use o seu número no formato: 55 (o código do Brasil), o DDD e o número, tudo junto, só dígitos. Por exemplo, para (84) 90000-0088, escreva `5584900000088`.
2. O assistente mostra um código de 8 letras e números, por exemplo `ABCD-EFGH`.
3. No celular, abra o WhatsApp e vá em **Configurações** (no Android, os três pontinhos) → **Aparelhos conectados** → **Conectar aparelho** → **Conectar com número de telefone**.
4. Digite o código. Faça isso logo: você tem cerca de 2 a 3 minutos. Se passar disso, peça um código novo.
5. Peça ao assistente: "meu WhatsApp está conectado?". Na primeira vez ele traz o histórico de conversas, o que pode levar alguns minutos (até cerca de 10).

<!-- PRINT: celular na tela "Conectar com número de telefone" -->

### Pelo QR

- **Pedindo ao assistente:** escreva "conecta meu WhatsApp pelo QR". Uma página abre no seu navegador com o QR. Essa página roda só no seu computador (o endereço começa com `http://127.0.0.1`). O QR também é salvo como imagem, no arquivo `qr.png` da [pasta de dados](#privacidade), e alguns aplicativos mostram a imagem na própria conversa.
- **Pelo terminal:** rode `npx -y github:fabioff30/mcp-whatsapp-local parear`. A mesma página abre no navegador.

Depois, no celular: **Configurações** (ou os três pontinhos) → **Aparelhos conectados** → **Conectar aparelho**, e aponte a câmera para o QR. Quando der certo, a página mostra "Conectado!". Se o QR expirar antes, a página avisa; aí é só pedir de novo.

<!-- PRINT: página do QR no navegador -->

Pelo terminal também dá para usar o código: `npx -y github:fabioff30/mcp-whatsapp-local parear --numero 5584900000088` (com o seu número).

Se um aplicativo (Claude, Cursor...) estiver aberto usando o WhatsApp, o comando do terminal pode dizer que o WhatsApp está em uso. Feche os aplicativos ou espere uns minutos e tente de novo.

## Exemplos de pedidos

- "O que ficou pendente no meu WhatsApp esta semana?"
- "Transcreve os áudios da Maria."
- "Procura onde falaram de orçamento em outubro."
- "Quais conversas têm mensagens não lidas?"
- "Lê a conversa com o João de ontem."
- "Responde pro João que eu chego às 15h." (o assistente deve mostrar o texto e pedir sua confirmação antes de enviar)
- "Marca a conversa do grupo da família como lida."
- "Meu WhatsApp está conectado?"

## As 11 ferramentas

São as ações que o assistente pode fazer. Você não precisa chamá-las pelo nome: é só pedir com suas palavras. O "jid" que aparece em algumas é o código interno de uma conversa; o assistente cuida disso.

| Ferramenta | O que faz |
|---|---|
| `status_whatsapp` | Mostra se o WhatsApp está conectado, o progresso da sincronização do histórico e desde quando há mensagens guardadas. |
| `conectar_whatsapp` | Conecta este computador ao seu WhatsApp. Com o seu número, devolve um código para digitar no celular; sem número, abre a página com o QR. |
| `desconectar_whatsapp` | Desconecta este computador do seu WhatsApp. Se você pedir, apaga também o histórico e as transcrições guardadas. O assistente deve confirmar antes. |
| `listar_conversas` | Lista as conversas, da mais recente para a mais antiga, com as não lidas e um trecho da última mensagem. |
| `ler_conversa` | Lê as mensagens de uma conversa, em ordem, com filtro de datas. Aceita o número com DDI. |
| `buscar_contato` | Procura contatos e conversas por parte do nome ou do número. Devolve até 20. |
| `buscar_mensagens` | Procura uma palavra nas mensagens (padrão: últimos 30 dias), sem diferenciar maiúsculas nem acentos. Inclui áudios já transcritos. |
| `pendencias` | Mostra as conversas esperando resposta sua (padrão: últimos 7 dias, sem grupos), com as mensagens que chegaram depois da sua última resposta. |
| `transcrever_audio` | Transcreve áudios em texto, no seu computador, de 1 a 5 por vez. Um áudio já transcrito volta na hora. |
| `enviar_mensagem` | Envia de verdade uma mensagem de texto, em seu nome. O assistente deve confirmar com você o destinatário e o texto. Limite de 30 por hora. |
| `marcar_como_lida` | Marca mensagens recebidas de uma conversa como lidas (sem escolher quais, marca as 50 mais recentes). |

## Privacidade

**Onde ficam os dados.** Numa pasta do seu computador:

- macOS: `~/Library/Application Support/mcp-whatsapp-local`
- Windows: `%APPDATA%\mcp-whatsapp-local`
- Linux: `~/.local/share/mcp-whatsapp-local` (ou `$XDG_DATA_HOME/mcp-whatsapp-local`, se essa variável existir)

Dá para trocar a pasta com a variável `MCP_WHATSAPP_PASTA` ou, no Claude Desktop, nas configurações da extensão. Use o caminho completo da pasta (um `~` no começo vale como a sua pasta pessoal). O ideal é uma pasta só para isso: se a pasta escolhida já existir, o programa não muda quem pode abri-la, só protege os arquivos que ele cria. Dentro dela ficam:

- `dados.db`: o banco com as conversas, os contatos, as transcrições **e a sessão do WhatsApp**;
- `modelos/`: o modelo de transcrição de áudio;
- `qr.png`: a imagem do último QR, quando você conecta pelo QR;
- `trava`: um arquivo pequeno que evita dois aplicativos usarem o WhatsApp ao mesmo tempo.

Quem tiver uma cópia do `dados.db` pode ler suas conversas e usar a sua conexão. Não mande essa pasta para ninguém e cuidado com backups automáticos para a nuvem. No macOS e no Linux, só o seu usuário consegue abrir a pasta padrão e os arquivos dela.

**O que sai do computador:**

- O programa não manda nada para servidores deste projeto nem de terceiros. Não há telemetria, e os registros de erro (logs) nunca levam texto de mensagem, número ou contato.
- Ele conversa com os servidores do WhatsApp, como o WhatsApp Web faz.
- Na primeira transcrição, ele baixa o modelo Whisper do site Hugging Face, uma vez só. Os áudios são transcritos no seu computador e não vão para lugar nenhum.
- **Atenção:** o que o assistente lê (mensagens, transcrições, nomes) entra na conversa com o assistente e vai para a empresa do assistente (Anthropic, OpenAI, Google, Cursor...), como qualquer coisa que você escreve para ele. Isso não depende deste projeto.

**Como apagar tudo:**

1. No terminal, rode:

   ```
   npx -y github:fabioff30/mcp-whatsapp-local sair
   ```

   Quando ele perguntar se apaga o histórico e as transcrições, digite `s`. Isso desconecta o computador do seu WhatsApp e apaga o banco, o QR e o modelo de transcrição.

   Outra forma: peça ao assistente "desconecta meu WhatsApp e apaga os dados".

   Feche antes os outros aplicativos que usam o WhatsApp (Claude, Cursor...). Se um deles estiver usando o WhatsApp naquele momento, nada é desconectado nem apagado: a resposta pede para fechar o outro aplicativo (ou esperar uns 3 minutos) e tentar de novo.
2. Para tirar também a configuração dos aplicativos e a pasta, rode `npx -y github:fabioff30/mcp-whatsapp-local desinstalar`. No Claude Desktop com a extensão, remova a extensão na tela de Extensões.
3. No celular, abra **Aparelhos conectados**. Se este computador ainda aparecer lá, toque nele e escolha **Desconectar**. Isso acontece quando o computador estava sem internet na hora de sair; a resposta avisa quando não conseguiu avisar o celular.

Se você usa uma pasta própria (`MCP_WHATSAPP_PASTA`), rode os comandos com a mesma variável, ou apague essa pasta à mão.

## Limites

- **30 dias sem usar desconecta.** O WhatsApp desliga aparelhos conectados que ficam 30 dias sem uso. Aí é preciso conectar de novo.
- **O celular precisa abrir o WhatsApp pelo menos a cada 14 dias.** Senão o WhatsApp desliga os aparelhos conectados.
- **Mensagens de períodos sem uso podem faltar.** O programa só recebe mensagens quando o assistente usa o WhatsApp. O WhatsApp guarda o que não foi entregue por um tempo limitado, então quem passa muito tempo sem usar pode ficar com buracos no histórico. Na primeira conexão, é o WhatsApp que decide quanto histórico antigo manda.
- **Só um aplicativo usa o WhatsApp por vez.** Se o Claude e o Cursor estiverem abertos, só um deles se conecta ao WhatsApp naquele momento. O outro continua lendo, e os dois usam o mesmo banco: enquanto a conexão do primeiro estiver aberta, o outro lê as mensagens em dia. Para enviar, marcar como lida, transcrever um áudio novo ou desconectar, ele responde que o WhatsApp está "em uso por outro aplicativo" e não faz nada. É só tentar de novo um pouco depois: a conexão se fecha sozinha depois de uns 3 minutos sem uso, e aí o outro aplicativo consegue usar.
- **A transcrição roda em WebAssembly em todos os computadores.** WebAssembly é um jeito de rodar o programa que funciona igual em qualquer sistema, sem peças específicas de cada máquina. A instalação fica mais simples, mas a transcrição é mais lenta, e em máquinas fracas ou antigas ela é bem lenta. Num Mac com processador Apple (M1 ou mais novo), um áudio de 18 segundos levou cerca de 3 segundos com o modelo `base` e cerca de 10 segundos com o `small`.
  - O modelo `base` é o padrão. O download dele leva cerca de 1 minuto. O `small` entende melhor o português, mas é maior (cerca de 250 MB), demora mais para baixar e para transcrever.
  - Cada pedido tem cerca de 50 segundos. Os áudios que não couberem nesse tempo voltam com um aviso, e é só pedir de novo esses. Um áudio que começou a ser transcrito continua no fundo; pedindo de novo, ele vem pronto (ou termina antes).
  - Áudios com mais de 10 minutos não são transcritos.
- **Áudios muito antigos** podem não estar mais disponíveis no WhatsApp para baixar.
- **Só texto.** Não envia fotos, áudios nem documentos, e não abre outras mídias além de áudio.
- **Limite de envio:** 30 mensagens por hora.
- **Um número por computador.**
- **Só no computador.** Não funciona no claude.ai pelo navegador nem no aplicativo do celular.

## Problemas

**"Seu WhatsApp ainda não está conectado."**
Siga [Como conectar o WhatsApp](#como-conectar-o-whatsapp).

**"O WhatsApp foi desconectado pelo celular." ou "O celular desconectou este computador (ou ficou mais de 30 dias sem uso)."**
O aparelho foi removido no celular, ou ficou muito tempo sem uso. O histórico guardado continua. Conecte de novo, pelo código ou pelo QR.

**"O WhatsApp está em uso por outro aplicativo; tente de novo em instantes."**
Outro aplicativo (Claude, Cursor, o terminal...) está conectado ao WhatsApp agora. Espere uns minutos ou feche o outro aplicativo. Veja "Só um aplicativo usa o WhatsApp por vez" em [Limites](#limites).

**"Outro aplicativo (Claude, Cursor...) está usando o WhatsApp agora. Feche-o ou espere uns 3 minutos e peça de novo para desconectar."** (no terminal: "... então não desconectei nem apaguei nada")
Para desconectar, nenhum outro aplicativo pode estar usando o WhatsApp naquele momento; senão a sessão dele ficaria quebrada. Nada foi apagado. Feche os outros aplicativos (ou espere uns 3 minutos) e tente de novo.

**"A sessão deste computador foi encerrada, mas não consegui apagar os dados guardados..."**
Acontece no Windows quando outro aplicativo (Claude, Cursor...) está com o banco aberto. Feche os outros aplicativos e peça de novo para desconectar apagando os dados (ou rode o `sair` de novo).

**"Não consegui avisar o celular (sem internet?)..."**
O computador saiu, mas o celular pode não ter ficado sabendo. No celular, abra **Aparelhos conectados**; se este computador ainda aparecer lá, toque nele e escolha **Desconectar**.

**"Já há uma conexão em andamento..."**
Você já pediu para conectar. Se ainda não confirmou no celular, termine por lá com o código ou o QR que recebeu. Se já confirmou, o histórico está chegando: pergunte "meu WhatsApp está conectado?".

**"Mostrando dados até dd/mm/aaaa hh:mm; não consegui atualizar agora."**
A resposta veio do que já estava guardado. Confira a internet. Se outro aplicativo estiver usando o WhatsApp, espere e peça de novo.

**"O pareamento ainda está em andamento. Confirme no celular e tente de novo em instantes."**
Termine o passo no celular e espere um pouco.

**"O código expirou ou o pareamento foi cancelado no celular." ou "O QR expirou..." (também na página do QR)**
Peça um código novo (ou rode o `parear` de novo) e digite o código em até 2 a 3 minutos.

**"O WhatsApp recusou o pedido de código. Confira o número com DDI e DDD e tente de novo."** ou **"Informe o número com DDI e DDD, por exemplo 5584900000088."**
Escreva o número só com dígitos: 55, o DDD e o número. Sem `+`, sem espaços, sem traço.

**"O WhatsApp não respondeu ao pedido de pareamento." ou "Não consegui conectar ao WhatsApp agora."**
Confira a internet e tente de novo em instantes.

**"Não consegui abrir a página do QR."**
Use o código: `npx -y github:fabioff30/mcp-whatsapp-local parear --numero 55DDDNUMERO` (com o seu número), ou peça ao assistente para conectar informando o número.

**"Limite de 30 mensagens por hora atingido."**
É um freio de propósito, porque o projeto é para uso pessoal. Espere e tente mais tarde.

**"Esse número não tem WhatsApp."**
Confira o número, com DDI e DDD.

**"O WhatsApp não confirmou o envio. Confira no celular antes de tentar de novo."**
A mensagem pode ter saído ou não. Olhe a conversa no celular antes de pedir de novo, para não mandar duas vezes.

**"Baixando o modelo de transcrição (x%). Isso só acontece uma vez; peça de novo em alguns minutos."**
Na primeira transcrição o modelo é baixado. Espere uns minutos e peça de novo.

**"Não deu tempo de transcrever este áudio agora; peça de novo só este id."**
Cada pedido tem cerca de 50 segundos. Peça de novo os áudios que faltaram. A transcrição que já tinha começado continua no fundo, então o próximo pedido é mais rápido.

**"A mídia não está mais disponível no WhatsApp (mensagem antiga)."**
O WhatsApp não guarda mais esse áudio. Não há como transcrever.

**"Áudio longo demais para transcrever (máx. 10 min)."**
O limite é de 10 minutos por áudio.

**A transcrição está lenta.**
Veja [Limites](#limites). Use o modelo `base` (o padrão) e peça poucos áudios por vez.

**Faltam mensagens antigas.**
Na primeira conexão o histórico chega aos poucos; pergunte "meu WhatsApp está conectado?" para ver o progresso. Depois disso, o que fica faltando é o que o WhatsApp não mandou ou o que se perdeu em períodos longos sem uso. Veja [Limites](#limites).

**Parou de funcionar.**
Pergunte "meu WhatsApp está conectado?" ou rode `npx -y github:fabioff30/mcp-whatsapp-local status`. Se estiver desconectado, conecte de novo.

**"Este programa precisa do Node.js 22 (versão 22.16 ou mais nova) ou do 24 em diante, e o seu é o ..."**
Instale a versão LTS do Node (veja [Como instalar o Node](#como-instalar-o-node)), feche e abra o terminal e rode o comando de novo.

**"spawn git ENOENT", "'git' não é reconhecido como um comando" ou "xcrun: error: invalid active developer path".**
Falta o Git. Instale (veja [como instalar o Git](#como-instalar-o-git)), feche e abra o terminal (ou o aplicativo) e tente de novo. No Mac, se aparecer a janela das Ferramentas de Linha de Comando, aceite e espere terminar.

**No Windows, o PowerShell diz que "a execução de scripts foi desabilitada neste sistema".**
Use o Prompt de Comando em vez do PowerShell.

**"Não encontrei nenhum aplicativo compatível neste computador (...)"**
Instale um dos aplicativos e rode o `instalar` de novo, ou faça a [configuração manual](#configuração-manual).

**"... o arquivo ... não é um JSON válido; não mexi nele."**
O arquivo de configuração do aplicativo tem um erro de digitação. Corrija o arquivo (ou apague, se estiver vazio) e rode o `instalar` de novo.

**O WhatsApp não aparece no aplicativo.**
Feche o aplicativo por completo e abra de novo. Confira se a configuração está no arquivo certo (veja a [configuração manual](#configuração-manual)). Na primeira vez, o `npx` pode demorar para baixar e preparar o programa; espere um pouco e abra o aplicativo de novo.

**A extensão não instala ou não liga no Claude Desktop.**
Pode ser que o Node que vem dentro do Claude Desktop seja antigo demais (isso ainda não foi verificado). Instale o Node LTS (24 ou mais novo) e use o caminho do `instalar`, que configura o Claude Desktop pelo `npx`. Conte numa issue o que aconteceu.

**As ferramentas aparecem duas vezes no Claude Desktop.**
Isso acontece se você instalou a extensão e também rodou o `instalar`. Fique com um só: desative a extensão, ou tire o bloco `"whatsapp"` do `claude_desktop_config.json`.

**"Não consegui abrir a pasta de dados..."**
Confira se há espaço em disco e permissão para gravar na pasta, ou escolha outra pasta com `MCP_WHATSAPP_PASTA`.

**"Erro inesperado."**
Tente de novo. Se continuar, abra uma issue contando o que você fez, o sistema, o aplicativo e o texto do erro. Não cole mensagens, nomes ou números de ninguém.

## Roteiro de teste para voluntários

Obrigado por testar! Use um **número de teste**, não o seu número principal (veja o [aviso de risco](#aviso-de-risco)). O ideal é testar no macOS e no Windows, no Claude Desktop e em pelo menos um outro aplicativo.

1. **Instalar:** pela extensão do Claude Desktop ou pelo `instalar`. Anote quanto tempo levou e se algo travou.
2. **Parear pelo código:** peça "conecta meu WhatsApp" com o número. Digite o código no celular.
3. **Sincronizar:** pergunte "meu WhatsApp está conectado?" algumas vezes, até o histórico terminar de chegar. Confira se o computador aparece em Aparelhos conectados no celular e com que nome.
4. **Ler:** "lista minhas conversas", "lê a conversa com fulano".
5. **Pendências:** "o que ficou pendente no meu WhatsApp esta semana?".
6. **Buscar:** procure uma palavra que você sabe que está numa conversa.
7. **Transcrever:** mande um áudio para o número de teste e peça a transcrição. Anote quanto tempo levou na primeira vez (com o download) e nas seguintes.
8. **Enviar:** peça para responder uma conversa. Confira se o assistente pediu confirmação e se a mensagem chegou certa, para a pessoa certa.
9. **Marcar como lida:** confira no celular.
10. **Dois aplicativos:** com dois aplicativos abertos, use o WhatsApp nos dois e veja o que acontece.
11. **Desconectar pelo celular:** no celular, em Aparelhos conectados, desconecte o computador. Peça algo ao assistente e veja a mensagem.
12. **Parear de novo, pelo QR:** peça "conecta meu WhatsApp pelo QR" (ou rode o `parear`) e escaneie.
13. **Sair:** rode o `sair` com um aplicativo usando o WhatsApp (deve pedir para fechá-lo e não apagar nada). Depois feche os aplicativos, rode de novo e confira se os dados foram apagados e se o computador sumiu de Aparelhos conectados.

**Como contar o resultado:** abra uma issue em <https://github.com/fabioff30/mcp-whatsapp-local/issues> com:

- sistema (Windows, macOS ou Linux, e a versão) e, no Mac, se é Intel ou Apple (M1 ou mais novo);
- o aplicativo usado (Claude Desktop, Cursor...) e o caminho (extensão ou `npx`);
- a versão do Node (`node --version`), se você usou o `npx`;
- o que funcionou, o que não funcionou e o texto exato dos erros;
- os tempos que você anotou.

**Não** coloque na issue prints com conversas, nomes ou números de outras pessoas. Para falhas de segurança, siga o [SECURITY.md](SECURITY.md), e não abra issue pública.

## Desenvolvimento

Precisa do Node 22.16 ou mais novo (ou do 24 em diante; o 23 não serve) e do Git.

```
npm install
npm test                      # testes automáticos
npm run typecheck             # confere os tipos
RODAR_LENTOS=1 npm test       # inclui o teste lento, que baixa o modelo e transcreve um áudio de verdade
npm run build                 # gera a pasta dist/
node dist/cli.js --ajuda      # roda a linha de comando a partir do código
node scripts/empacotar-mcpb.mjs    # gera o mcp-whatsapp-local-<versão>.mcpb do Claude Desktop
node scripts/spike-whisper.mjs wasm base    # mede o Whisper (wasm|cpu, small|base, arquivo .ogg opcional)
bash scripts/varrer-privacidade.sh          # procura dados pessoais nos arquivos e no histórico do git
bash scripts/varrer-privacidade.sh --so-conteudo   # o mesmo, sem autores nem linhas "Algo-by:" (é o que o CI usa)
```

A varredura completa também confere o nome e o e-mail de quem fez cada commit e só aceita o endereço do dono do repositório. Num PR de outra pessoa isso falharia, então o CI usa `--so-conteudo` (ou `VARREDURA_SO_CONTEUDO=1`), que deixa de fora só o nome e o e-mail de autor e committer e as linhas de assinatura das mensagens no formato `Algo-by: ...` (`Signed-off-by:`, `Co-authored-by:`...). Arquivos, conteúdo de todos os commits e o resto das mensagens continuam conferidos.

Variáveis de ambiente:

- `MCP_WHATSAPP_PASTA`: pasta dos dados (caminho completo; `~` no começo é a pasta pessoal);
- `MCP_WHATSAPP_MODELO`: `base` (padrão) ou `small`;
- `MCP_WHATSAPP_LOG`: nível do log no stderr (padrão `warn`).

Para contribuir, veja o [CONTRIBUTING.md](CONTRIBUTING.md).

## Licença e agradecimentos

Licença MIT. Veja o arquivo [LICENSE](LICENSE).

Este projeto só existe graças a:

- [Baileys](https://github.com/WhiskeySockets/Baileys), a biblioteca que conecta ao WhatsApp;
- [transformers.js](https://github.com/huggingface/transformers.js), que roda o Whisper no computador;
- [ONNX Runtime Web](https://onnxruntime.ai/), [ogg-opus-decoder](https://github.com/eshaz/wasm-audio-decoders) e o [SDK do Model Context Protocol](https://github.com/modelcontextprotocol/typescript-sdk).
