import { spawn } from 'node:child_process';

// A página do QR só serve este formato; qualquer outra coisa nunca chega a um comando do sistema.
const URL_SEGURA = /^http:\/\/127\.0\.0\.1:\d{1,5}\/[0-9a-f]{32}$/;

/** Comando e argumentos (sem shell, sem interpolação) que abrem a URL no navegador padrão. */
export function comandoDoNavegador(url: string, plataforma: string = process.platform): { cmd: string; args: string[] } {
  if (!URL_SEGURA.test(url)) throw new Error('URL inesperada para abrir no navegador.');
  if (plataforma === 'darwin') return { cmd: 'open', args: [url] };
  // O `start` do cmd toma o primeiro argumento entre aspas como título da janela; por isso o "" vazio.
  if (plataforma === 'win32') return { cmd: 'cmd', args: ['/c', 'start', '""', url] };
  return { cmd: 'xdg-open', args: [url] };
}

/** Abre a URL no navegador padrão, em segundo plano. Falhar em abrir nunca derruba o servidor. */
export function abrirNavegador(url: string): void {
  const { cmd, args } = comandoDoNavegador(url);
  try {
    const filho = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    filho.on('error', () => {}); // por exemplo, sem xdg-open: a pessoa abre o link à mão
    filho.unref();
  } catch {
    // idem
  }
}
