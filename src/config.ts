import { chmodSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NOME = 'mcp-whatsapp-local';

export const FRESCOR_MS = 60_000;
export const ESPERA_PENDENTES_MS = 15_000;
export const OCIOSIDADE_MS = 180_000;
export const ESPERA_TRAVA_MS = 20_000;
export const VIDA_TRAVA_MS = 30_000;
export const TETO_SYNC_INICIAL_MS = 600_000;
export const PRAZO_TRANSCRICAO_MS = 50_000;
export const ENVIOS_POR_HORA = 30;

type Ambiente = Record<string, string | undefined>;

/** Campo opcional não preenchido: vazio, ou o marcador `${user_config.x}` que alguns clientes deixam sem substituir. */
function valorDefinido(v: string | undefined): string | undefined {
  const limpo = v?.trim();
  return limpo && !limpo.startsWith('${') ? limpo : undefined;
}

/**
 * Pasta onde ficam dados.db, modelos/, trava e qr.png. MCP_WHATSAPP_PASTA vira caminho absoluto
 * (`~` no começo é a pasta pessoal): cada app inicia o servidor numa pasta de trabalho diferente,
 * e um caminho relativo faria cada um usar um banco.
 */
export function pastaDeDados(
  env: Ambiente = process.env,
  plataforma: string = process.platform,
  home: string = os.homedir(),
): string {
  const pasta = valorDefinido(env.MCP_WHATSAPP_PASTA);
  if (pasta) {
    const p = plataforma === 'win32' ? path.win32 : path.posix;
    const resto = /^~(?:[/\\](.*))?$/.exec(pasta);
    return resto ? p.resolve(home, resto[1] ?? '') : p.resolve(pasta);
  }
  if (plataforma === 'win32') {
    const base = env.APPDATA || path.win32.join(home, 'AppData', 'Roaming');
    return path.win32.join(base, NOME);
  }
  if (plataforma === 'darwin') return path.posix.join(home, 'Library', 'Application Support', NOME);
  return path.posix.join(env.XDG_DATA_HOME || path.posix.join(home, '.local', 'share'), NOME);
}

/**
 * Cria a pasta (com as pais) e deixa só o dono acessar. Uma pasta que já existia (por exemplo,
 * escolhida pela pessoa em MCP_WHATSAPP_PASTA) fica com as permissões que tinha; os arquivos
 * dentro dela são criados só para o dono. No Windows as permissões são ignoradas.
 */
export function garantirPasta(p: string): void {
  const criada = mkdirSync(p, { recursive: true, mode: 0o700 });
  if (criada !== undefined && process.platform !== 'win32') chmodSync(p, 0o700);
}

export function modeloWhisper(env: Ambiente = process.env): 'small' | 'base' {
  return valorDefinido(env.MCP_WHATSAPP_MODELO) === 'small' ? 'small' : 'base';
}
