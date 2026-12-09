# Mudanças

Este projeto ainda é experimental. As versões seguem o formato `maior.menor.correção`.

## 0.1.1

Correções de estabilidade, principalmente para quem usa o WhatsApp em mais de um aplicativo (Claude, Cursor...) no mesmo computador.

- O servidor não cai mais quando o banco de dados está ocupado por outro aplicativo na hora de uma tarefa automática (renovar a conexão, marcar a sincronização, fim do prazo do pareamento) ou de um aviso do WhatsApp. O erro fica registrado no log e o servidor segue. A marca de sincronização é refeita na próxima renovação; o que roda uma vez só (como o fim do prazo do pareamento) pode ficar pela metade, e aí basta pedir para conectar de novo.
- A página do QR também não derruba mais o servidor se não conseguir ler o estado da conexão.
- Ao desconectar, este computador só libera o WhatsApp para os outros aplicativos depois de apagar a sessão e os dados. Antes, outro aplicativo podia pegar a sessão que estava sendo apagada.
- Pedir para desconectar enquanto outro aplicativo usa o WhatsApp não atrapalha mais o que estava em andamento neste (por exemplo, uma transcrição).
- Quando outro aplicativo apaga os dados, o pedido que já estava em andamento aqui não quebra mais no meio: ele vai até o fim com os dados que tinha no começo (que já podem não ter mais a conexão; nesse caso a resposta é que o WhatsApp não está conectado). Os pedidos novos já usam os dados novos.
- Com dois aplicativos no mesmo computador, um pedido antigo que terminava depois de um novo pareamento não derruba mais esse pareamento: cada conexão só mexe na própria trava, mesmo dentro do mesmo programa.
- Se outro aplicativo toma a conexão no meio de um pareamento, este para de mostrar "sincronizando" na hora (antes ficava assim por até 10 minutos).
- Depois de `desinstalar` (que apaga a pasta de dados), os aplicativos ainda abertos não recriam mais a pasta só para mostrar o status ou ler conversas: respondem que o WhatsApp não está conectado. A pasta só volta quando você pede para conectar.
- Para quem contribui: a varredura de privacidade ganhou a opção `--so-conteudo`, usada no CI, para que PRs de outras pessoas não falhem por causa do nome e do e-mail nos commits (autor, committer e linhas como `Signed-off-by:`).

## 0.1.0

Primeira versão de teste (pré-lançamento experimental).

- Servidor MCP local para usar o seu próprio WhatsApp no Claude e em outros aplicativos: listar e ler conversas, buscar mensagens e contatos, ver pendências, enviar mensagens (com limite por hora) e marcar como lidas.
- Conexão pelo código de pareamento ou pelo QR, com os dados guardados só no seu computador.
- Transcrição de áudios no próprio computador, com o Whisper.
- Vários aplicativos no mesmo computador dividem a mesma pasta de dados, sem abrir duas conexões ao mesmo tempo.
- Linha de comando para instalar, ver o status, sair e desinstalar, e extensão `.mcpb` para o Claude Desktop.
