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

/** Pasta onde ficam dados.db, modelos/, trava e qr.png. */
export function pastaDeDados(
  env: Ambiente = process.env,
  plataforma: string = process.platform,
  home: string = os.homedir(),
): string {
  const pasta = valorDefinido(env.MCP_WHATSAPP_PASTA);
  if (pasta) return pasta;
  if (plataforma === 'win32') {
    const base = env.APPDATA || path.win32.join(home, 'AppData', 'Roaming');
    return path.win32.join(base, NOME);
  }
  if (plataforma === 'darwin') return path.posix.join(home, 'Library', 'Application Support', NOME);
  return path.posix.join(env.XDG_DATA_HOME || path.posix.join(home, '.local', 'share'), NOME);
}

/** Cria a pasta (com as pais) e deixa só o dono acessar. No Windows as permissões são ignoradas. */
export function garantirPasta(p: string): void {
  mkdirSync(p, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') chmodSync(p, 0o700);
}

export function modeloWhisper(env: Ambiente = process.env): 'small' | 'base' {
  return valorDefinido(env.MCP_WHATSAPP_MODELO) === 'small' ? 'small' : 'base';
}
